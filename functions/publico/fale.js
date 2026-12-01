/**
 * /publico/fale — Fale com a Formatar (2.47.0). SEM LOGIN.
 *
 *   GET    as listas da tela (pessoas, faturamento, momento, decisão, cargos,
 *          países) e o texto do aceite. Só vivem em _lib/fale-formatar.js.
 *   POST   o envio: vira lead em "Novo Lead" (canal "Fale com a Formatar",
 *          sem responsável) ou é ANEXADO ao lead ativo com a mesma chave
 *          (CNPJ, CPF ou domínio do site). Devolve um token para o
 *          "Corrigir número" da tela final.
 *   PATCH  "Corrigir número": { token, whatsapp }, até MINUTOS_CORRECAO
 *          depois do envio.
 *
 * Contra robôs (herdado do questionário da BIO, 2.46.0): campo-isca `fax`,
 * tempo mínimo entre abrir e enviar, LIMITE_POR_HORA envios por aparelho
 * (hash do IP com sal), só do próprio site, corpo pequeno. Robô recebe "ok"
 * e nada é gravado.
 *
 * O servidor não confia no que a tela diz da Receita: consulta o CNPJ de
 * novo (do cache, quase sempre) e só aceita como "sócio da Receita" quem
 * está no quadro de sócios que ELE leu.
 */

import {
  validarFale, montarSocios, calcularNota, observacoesDoLead, linhasDoCadastro, opcoesParaPagina,
  digitosDoTelefone, nomeProprio, telefoneBr, telefoneIntl, sha256, tokenAleatorio,
  CANAL_FALE, AUTOR_FALE, FORMULARIO, TEMPO_MINIMO_MS, LIMITE_POR_HORA, MINUTOS_CORRECAO, TEXTO_LGPD
} from '../api/_lib/fale-formatar.js';
import { consultarCnpj } from '../api/_lib/cnpj.js';
import { classificarCnae, formatarCnae } from '../api/_lib/classificar-empresa.js';
import { cotacaoDolar } from '../api/_lib/ptax.js';
import { hashDoIp } from '../api/_lib/limite-publico.js';
import { registrarEventoLead } from '../api/_lib/lead-eventos.js';

const MAX_CORPO = 16 * 1024;

function resposta(corpo, status = 200, extra = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra
    }
  });
}

/** "26/11/2026 14:32", no horário de Brasília. */
const quandoBr = (agora) => agora.toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
}).replace(',', '');

/** AAAA-MM-DD em Brasília (UTC−3). */
const hojeBr = (agora) => new Date(agora.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);

function origemPermitida(request) {
  const origem = request.headers.get('Origin');
  return !origem || origem === new URL(request.url).origin;
}

async function lerCorpo(request) {
  const bruto = await request.text();
  if (bruto.length > MAX_CORPO) return { erro: resposta({ error: 'Envio grande demais.' }, 413) };
  try { return { corpo: JSON.parse(bruto) }; } catch (e) { return { erro: resposta({ error: 'Envio inválido.' }, 400) }; }
}

/* ==========================================================================
   GET — as listas da tela
   ========================================================================== */

export async function onRequestGet() {
  return resposta({ opcoes: opcoesParaPagina(), minutosCorrecao: MINUTOS_CORRECAO }, 200, {
    'Cache-Control': 'public, max-age=300'
  });
}

/* ==========================================================================
   POST — o envio
   ========================================================================== */

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const agora = context.agora || new Date();

  if (!origemPermitida(request)) return resposta({ error: 'Origem não permitida.' }, 403);
  const { corpo, erro } = await lerCorpo(request);
  if (erro) return erro;

  // Robô: responde ok e não grava nada.
  if (corpo?.fax || !(Number(corpo?.t) >= TEMPO_MINIMO_MS)) return resposta({ ok: true });

  const v = validarFale(corpo);
  if (v.erro) return resposta({ error: v.erro, campo: v.campo || null }, 400);
  const d = v.dados;

  if (!db) return resposta({ error: 'Não foi possível receber agora.', code: 'SEM_BANCO' }, 503);

  const ipHash = await hashDoIp(request, env);
  const umaHoraAtras = new Date(agora.getTime() - 3600 * 1000).toISOString();
  try {
    // `formulario` só existe com a migração 032: sem ela, nada é gravado.
    const n = await db.prepare(
      'SELECT COUNT(*) AS n FROM bio_respostas WHERE ip_hash = ? AND criado_em > ? AND formulario IS NOT NULL'
    ).bind(ipHash, umaHoraAtras).first();
    if ((n?.n || 0) >= LIMITE_POR_HORA) {
      return resposta({ error: 'Recebemos vários envios deste aparelho. Tente de novo mais tarde.', code: 'LIMITE' }, 429);
    }
  } catch (e) {
    return resposta({ error: 'O cadastro ainda não está disponível. Tente mais tarde.', code: 'SEM_MIGRACAO' }, 503);
  }

  // ---- Empresa: Receita (CNPJ), nome do negócio (CPF) ou o site (exterior)
  let receita = null;
  let empresa = null;
  let empresaOrigem = null;
  if (d.tipo === 'PJ') {
    const r = await consultarCnpj(d.documento, { db });
    if (r.ok && r.dados?.razaoSocial) receita = { ...r.dados, fonteConsulta: r.fonte };
    if (receita && !(d.corrigiuRazao && d.empresaInformada?.length >= 2)) {
      empresa = receita.razaoSocial; empresaOrigem = 'Receita';
    } else if (receita) {
      empresa = d.empresaInformada; empresaOrigem = 'cliente corrigiu a Receita';
    } else {
      if (!(d.empresaInformada?.length >= 2)) return resposta({ error: 'Informe o nome da empresa.', campo: 'empresa' }, 400);
      empresa = d.empresaInformada; empresaOrigem = 'cliente (consulta indisponível)';
    }
  } else if (d.tipo === 'PF') {
    empresa = d.empresaInformada; empresaOrigem = empresa ? 'cliente' : null;
  } else {
    empresa = d.empresaInformada; empresaOrigem = 'cliente';
  }

  const socios = montarSocios(d, receita ? receita.socios.map((s) => s.nome) : []);
  if (!socios.some((s) => s.ativo && s.nome.length >= 2)) {
    return resposta({ error: 'Informe pelo menos um sócio com nome.', campo: 'socios' }, 400);
  }

  const classificacao = receita
    ? classificarCnae({ cnae: receita.cnaePrincipal?.codigo, naturezaCodigo: receita.naturezaCodigo, naturezaTexto: receita.naturezaJuridica })
    : { segmento: null, ramo: null, categoria: null, status: 'nao_classificado', regras: {} };

  const nota = calcularNota({ ...d, socios });
  const cotacao = d.exterior ? await cotacaoDolar(agora) : null;
  const agoraIso = agora.toISOString();
  const chave = d.tipo === 'EX' ? d.dominio : d.documento;

  const cadastro = { ...d, empresa, socios, nota };
  const registro = {
    formulario: FORMULARIO,
    pessoas: d.pessoas, faturamento: d.faturamento, moeda_faturamento: d.exterior ? 'USD' : 'BRL',
    cotacao, momento: d.momento, decisao: d.decisao,
    nome: d.nome, cargo: d.cargo, whatsapp: d.whatsapp, whatsapp_intl: d.whatsappIntl, email: d.email,
    tipo_documento: d.tipo, documento: d.documento, pais: d.paisNome, pais_codigo: d.pais, ddi: d.ddi, site: d.dominio,
    chave_cadastro: chave,
    empresa, empresa_origem: empresaOrigem,
    receita: receita ? {
      razao: receita.razaoSocial, fantasia: receita.nomeFantasia, cnae: formatarCnae(receita.cnaePrincipal?.codigo),
      cnae_desc: receita.cnaePrincipal?.descricao || null, natureza: receita.naturezaJuridica,
      natureza_codigo: receita.naturezaCodigo, municipio: receita.endereco?.municipio || null,
      uf: receita.endereco?.uf || null, situacao: receita.situacao, fonte: receita.fonteConsulta
    } : null,
    classificacao: { segmento: classificacao.segmento, ramo: classificacao.ramo, categoria: classificacao.categoria,
      status: classificacao.status, confianca: classificacao.confianca || null,
      revisao_manual: !!classificacao.revisaoManual, regras: classificacao.regras, notas: classificacao.notas || [] },
    socios,
    lgpd_aceite: agoraIso, lgpd_texto: TEXTO_LGPD,
    origem: d.origem,
    nota_total: nota.total, faixa: nota.faixa, nota_partes: nota.partes
  };

  // ---- Já é lead? Só pela CHAVE (decisão do Jair, 26/11).
  const buscarPelaChave = () => (d.tipo === 'EX'
    ? db.prepare('SELECT id FROM leads WHERE ativo = 1 AND dominio = ? LIMIT 1').bind(chave).first()
    : db.prepare('SELECT id FROM leads WHERE ativo = 1 AND documento = ? LIMIT 1').bind(chave).first());

  let leadId = (await buscarPelaChave())?.id || null;
  let situacao = leadId ? 'anexado' : 'criado';

  const cidade = receita?.endereco?.municipio
    ? `${nomeProprio(receita.endereco.municipio)}${receita.endereco.uf ? ` / ${receita.endereco.uf}` : ''}` : null;
  const qualificacao = JSON.stringify({
    desafio: null, anotacao: '', roteiro: {},
    pista_bio: d.origem.desafio_bio || null
  });

  if (!leadId) {
    const etapa = await db.prepare(
      "SELECT id FROM etapas WHERE ativo = 1 AND pipeline = 'comercial' ORDER BY ordem LIMIT 1"
    ).first();
    try {
      const novo = await db.prepare(
        `INSERT INTO leads (nome, documento, telefone, email, contato_nome, contato_cargo, canal, etapa_id, posicao, tags,
                            observacoes, data_cadastro, responsavel, cidade, site, pais, dominio,
                            segmento, ramo, categoria, classif_status, nota, faixa, qualificacao,
                            criado_por, criado_em, ativo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1) RETURNING id`
      ).bind(
        empresa || d.nome, d.documento, d.whatsapp, d.email, d.nome, d.cargo, CANAL_FALE, etapa?.id || null,
        observacoesDoLead(cadastro, quandoBr(agora)), hojeBr(agora), cidade,
        d.dominio ? `https://${d.dominio}` : null, d.exterior ? d.paisNome : null, d.dominio,
        classificacao.segmento, classificacao.ramo, classificacao.categoria, classificacao.status,
        nota.total, nota.faixa, qualificacao, AUTOR_FALE, agoraIso
      ).first();
      leadId = novo?.id || null;
    } catch (e) {
      // Outro envio com a mesma chave entrou no meio: anexa a ele.
      leadId = (await buscarPelaChave())?.id || null;
      situacao = 'anexado';
      if (!leadId) {
        console.error(`[fale] lead não criado: ${e.message}`);
        return resposta({ error: 'Não foi possível receber agora. Tente de novo em instantes.' }, 500);
      }
    }
  }

  if (situacao === 'anexado') {
    // Não reescreve o que o CX já cuidou: só preenche o que está vazio. A
    // nota e a faixa passam a ser as do envio mais novo.
    await db.prepare(
      `UPDATE leads SET
         nota = ?, faixa = ?,
         classif_status = CASE WHEN COALESCE(segmento, '') = '' AND COALESCE(ramo, '') = '' AND COALESCE(categoria, '') = ''
                               THEN ? ELSE classif_status END,
         segmento = COALESCE(NULLIF(segmento, ''), ?),
         ramo = COALESCE(NULLIF(ramo, ''), ?),
         categoria = COALESCE(NULLIF(categoria, ''), ?),
         email = COALESCE(NULLIF(email, ''), ?),
         contato_nome = COALESCE(NULLIF(contato_nome, ''), ?),
         contato_cargo = COALESCE(NULLIF(contato_cargo, ''), ?),
         cidade = COALESCE(NULLIF(cidade, ''), ?),
         qualificacao = COALESCE(qualificacao, ?)
       WHERE id = ?`
    ).bind(nota.total, nota.faixa, classificacao.status, classificacao.segmento, classificacao.ramo,
      classificacao.categoria, d.email, d.nome, d.cargo, cidade, qualificacao, leadId).run();
  }

  // ---- Possível duplicado: mesmo WhatsApp em OUTRO lead ativo (não anexa).
  const dig = digitosDoTelefone(d.whatsapp);
  let duplicados = [];
  try {
    const { results } = await db.prepare(
      `SELECT id, nome FROM leads
        WHERE ativo = 1 AND id <> ? AND telefone IS NOT NULL
          AND REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(telefone, '(', ''), ')', ''), ' ', ''), '-', ''), '+', ''), '.', '') IN (?, ?)
        ORDER BY id DESC LIMIT 5`
    ).bind(leadId, dig, `55${dig}`).all();
    duplicados = (results || []).map((r) => ({ id: r.id, nome: r.nome }));
  } catch (e) { duplicados = []; }
  registro.possiveis_duplicados = duplicados;

  const token = tokenAleatorio();
  const respostaGravada = await db.prepare(
    `INSERT INTO bio_respostas (lead_id, situacao, nome, telefone, email, documento, respostas, desafio, ip_hash, criado_em,
                                formulario, nota, faixa, lgpd_aceite, token_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(leadId, situacao, d.nome, d.whatsapp, d.email, d.documento, JSON.stringify(registro),
    d.origem.desafio_bio, ipHash, agoraIso, FORMULARIO, nota.total, nota.faixa, agoraIso, await sha256(token)).first();
  const respostaId = respostaGravada?.id || null;

  // Os sócios vão para a ficha no lead novo, ou no que ainda não tem nenhum.
  // Num lead que já tem, o envio novo fica registrado (relógio e respostas).
  try {
    const jaTem = situacao === 'anexado'
      ? (await db.prepare('SELECT COUNT(*) AS n FROM lead_socios WHERE lead_id = ?').bind(leadId).first())?.n
      : 0;
    if (!jaTem) {
      for (const s of socios) {
        await db.prepare(
          'INSERT INTO lead_socios (lead_id, resposta_id, nome, telefone, origem, voce, ativo, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(leadId, respostaId, s.nome, s.telefone || null, s.origem, s.voce ? 1 : 0, s.ativo ? 1 : 0, agoraIso).run();
      }
    }
  } catch (e) {
    console.error(`[fale] sócios do lead ${leadId}: ${e.message}`);
  }

  await registrarEventoLead(db, {
    leadId, evento: 'fale_formatar', por: AUTOR_FALE, em: agoraIso,
    detalhe: {
      novo: situacao === 'criado', nome: d.nome, empresa, telefone: d.whatsapp,
      nota: nota.total, faixa: nota.faixa, linhas: linhasDoCadastro(cadastro), duplicados
    }
  });

  return resposta({ ok: true, primeiroNome: d.nome.split(' ')[0], whatsapp: d.whatsapp, token });
}

/* ==========================================================================
   PATCH — "Corrigir número" da tela final
   ========================================================================== */

export async function onRequestPatch(context) {
  const { request, env } = context;
  const db = env.DB;
  const agora = context.agora || new Date();

  if (!origemPermitida(request)) return resposta({ error: 'Origem não permitida.' }, 403);
  const { corpo, erro } = await lerCorpo(request);
  if (erro) return erro;

  const token = String(corpo?.token || '');
  if (!/^[0-9a-f]{48}$/.test(token) || !db) return resposta({ error: 'Não foi possível corrigir agora.' }, 400);

  let linha;
  try {
    linha = await db.prepare(
      "SELECT id, lead_id, situacao, telefone, respostas, criado_em FROM bio_respostas WHERE token_hash = ? AND formulario = 'fale-v1'"
    ).bind(await sha256(token)).first();
  } catch (e) { linha = null; }
  if (!linha || agora.getTime() - new Date(linha.criado_em).getTime() > MINUTOS_CORRECAO * 60 * 1000) {
    return resposta({ error: 'O prazo para corrigir pela página acabou. Nosso time confere o número com você.' }, 410);
  }

  let registro = {};
  try { registro = JSON.parse(linha.respostas); } catch (e) { registro = {}; }
  const novo = registro.whatsapp_intl ? telefoneIntl(corpo?.whatsapp, registro.ddi) : telefoneBr(corpo?.whatsapp);
  if (!novo) {
    return resposta({
      error: registro.whatsapp_intl ? 'Informe o WhatsApp com o código do país.' : 'Informe um WhatsApp com DDD.',
      campo: 'whatsapp'
    }, 400);
  }
  const antigo = linha.telefone;
  if (novo === antigo) return resposta({ ok: true, whatsapp: novo });

  registro.whatsapp = novo;
  (registro.socios || []).forEach((s) => { if (s.voce) s.telefone = novo; });
  await db.prepare('UPDATE bio_respostas SET telefone = ?, respostas = ? WHERE id = ?')
    .bind(novo, JSON.stringify(registro), linha.id).run();

  // No lead que este envio CRIOU, o telefone muda (se o CX ainda não mexeu).
  // No lead que já existia, fica só o registro: o número do CX vale.
  if (linha.situacao === 'criado') {
    await db.prepare('UPDATE leads SET telefone = ? WHERE id = ? AND telefone = ?').bind(novo, linha.lead_id, antigo).run();
    try {
      await db.prepare('UPDATE lead_socios SET telefone = ? WHERE lead_id = ? AND resposta_id = ? AND voce = 1')
        .bind(novo, linha.lead_id, linha.id).run();
    } catch (e) { /* sem sócios gravados: nada a corrigir */ }
  }

  await registrarEventoLead(db, {
    leadId: linha.lead_id, evento: 'fale_numero', por: AUTOR_FALE, em: agora.toISOString(),
    detalhe: { de: antigo, para: novo, aplicado: linha.situacao === 'criado' }
  });

  return resposta({ ok: true, whatsapp: novo });
}
