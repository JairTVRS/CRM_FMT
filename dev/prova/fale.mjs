/**
 * Prova do Fale com a Formatar (2.47.0).
 *
 * O que importa:
 *   - CNPJ alfanumérico aceito (exemplo oficial 12.ABC.345/01DE-35), sem
 *     quebrar CPF e CNPJ numérico;
 *   - a tabela CNAE dá Segmento/Ramo/Categoria dos casos da especificação,
 *     e toda regra aponta para um nome que existe nas listas (com NID);
 *   - a nota interna segue a seção 9.3 e a faixa A/B/C;
 *   - o envio vira lead em "Novo Lead", canal "Fale com a Formatar", com a
 *     empresa da Receita, os sócios (Você, removidos) e a classificação;
 *   - NÃO duplica pela chave (CNPJ, CPF, domínio): anexa. Telefone igual
 *     não anexa: vira "possível duplicado";
 *   - o servidor não confia na tela: sócio "da Receita" fora do quadro
 *     vira "cliente"; a consulta é refeita (do cache);
 *   - empresa de fora: domínio é a chave, WhatsApp com DDI, PTAX gravada;
 *   - consulta fora do ar: pede o nome da empresa e segue;
 *   - "Corrigir número" só com o token, no prazo;
 *   - robôs, outro site, limite por aparelho; sem a migração 032, 503;
 *   - a consulta pública de CNPJ devolve só o mínimo e tem limite.
 * Nada aqui sai para a rede: BrasilAPI, OpenCNPJ e Banco Central são dublês.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as rotaFale from '../../functions/publico/fale.js';
import * as rotaCnpj from '../../functions/publico/cnpj.js';
import {
  limparDocumento, cnpjValido, tipoDocumento, documentoValido, formatarDocumento
} from '../../functions/api/_lib/documento.js';
import {
  classificarCnae, SEGMENTOS, RAMOS, CATEGORIAS, TABELA, nidCategoria, nidRamo, nidSegmento
} from '../../functions/api/_lib/classificar-empresa.js';
import {
  calcularNota, validarFale, montarSocios, dominioDe, mesmoNome, CARGOS, CANAL_FALE, AUTOR_FALE, LIMITE_POR_HORA,
  LIMITE_CNPJ_POR_HORA, MINUTOS_CORRECAO
} from '../../functions/api/_lib/fale-formatar.js';
import { urlPtax } from '../../functions/api/_lib/ptax.js';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\/]$/, '');
let falhas = 0;
function ok(condicao, titulo, detalhe) {
  console.log(`${condicao ? '  OK  ' : ' FALHA'}  ${titulo}${detalhe ? ` — ${detalhe}` : ''}`);
  if (!condicao) falhas++;
}

/** CNPJ válido a partir dos 12 primeiros caracteres (numérico ou alfanumérico). */
function cnpjCom(base) {
  const dv = (b, p) => { let s = 0; for (let i = 0; i < p.length; i++) s += (b.charCodeAt(i) - 48) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return base + d1 + dv(base + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}

// ---- Dublês da rede -------------------------------------------------------
const PADARIA = '11222333000181';
const ONG = cnpjCom('223334440001');
const CONSTRUTORA = cnpjCom('556667770001');
const FORA_DO_AR = cnpjCom('889990000001');
const RECEITA = {
  [PADARIA]: {
    cnpj: PADARIA, razao_social: 'PADARIA PAO DOURADO LTDA', nome_fantasia: 'PAO DOURADO',
    cnae_fiscal: 1091102, cnae_fiscal_descricao: 'Fabricação de produtos de padaria e confeitaria com predominância de produção própria',
    natureza_juridica: 'Sociedade Empresária Limitada', codigo_natureza_juridica: 2062,
    municipio: 'DIVINOPOLIS', uf: 'MG', descricao_situacao_cadastral: 'ATIVA',
    qsa: [{ nome_socio: 'MARINA SOUZA' }, { nome_socio: 'ROBERTO SOUZA' }, { nome_socio: 'ANTONIO SOUZA' }]
  },
  [ONG]: {
    cnpj: ONG, razao_social: 'ASSOCIACAO AMIGOS DO BAIRRO', cnae_fiscal: 9430800, cnae_fiscal_descricao: 'Atividades de associações de defesa de direitos sociais',
    natureza_juridica: 'Associação Privada', codigo_natureza_juridica: 3999, municipio: 'DIVINOPOLIS', uf: 'MG',
    descricao_situacao_cadastral: 'ATIVA', qsa: []
  },
  [CONSTRUTORA]: {
    cnpj: CONSTRUTORA, razao_social: 'CONSTRUTORA HORIZONTE S.A.', cnae_fiscal: 4120400, cnae_fiscal_descricao: 'Construção de edifícios',
    natureza_juridica: 'Sociedade Anônima Fechada', codigo_natureza_juridica: 2054, municipio: 'BELO HORIZONTE', uf: 'MG',
    descricao_situacao_cadastral: 'ATIVA', qsa: [{ nome_socio: 'ANTONIO LIMA' }]
  }
};
// A BrasilAPI limita (429) e a consulta cai na OpenCNPJ, que tem outro formato:
// "QSA" em maiúsculas, "cnae_principal" em texto e a descrição em "cnaes[]".
const SO_OPEN = cnpjCom('445556660001');
const OPEN = {
  [SO_OPEN]: {
    cnpj: SO_OPEN, razao_social: 'TRANSPORTES RAPIDO LTDA', nome_fantasia: '', situacao_cadastral: 'Ativa',
    cnae_principal: '4930202', cnaes_secundarios: ['5211799'],
    cnaes: [{ codigo: '4930202', descricao: 'Transporte rodoviário de carga, intermunicipal', is_principal: true },
      { codigo: '5211799', descricao: 'Depósitos de mercadorias para terceiros', is_principal: false }],
    codigo_natureza_juridica: '2062', natureza_juridica: 'Sociedade Empresária Limitada',
    municipio: 'DIVINOPOLIS', uf: 'MG', telefones: [{ ddd: '37', numero: '32210000' }],
    QSA: [{ nome_socio: 'JOSE RAPIDO' }, { nome_socio: 'MARIA RAPIDO' }]
  }
};
const chamadas = { brasil: 0, bc: 0 };
globalThis.fetch = async (url) => {
  const u = String(url);
  const m = u.match(/brasilapi\.com\.br\/api\/cnpj\/v1\/([0-9A-Z]+)/);
  if (m) {
    chamadas.brasil++;
    if (OPEN[m[1]]) return new Response('{}', { status: 429 });
    return RECEITA[m[1]] ? new Response(JSON.stringify(RECEITA[m[1]]), { status: 200 }) : new Response('{}', { status: 503 });
  }
  const o = u.match(/api\.opencnpj\.org\/([0-9A-Z]+)/);
  if (o && OPEN[o[1]]) return new Response(JSON.stringify(OPEN[o[1]]), { status: 200 });
  if (/olinda\.bcb\.gov\.br/.test(u)) {
    chamadas.bc++;
    return new Response(JSON.stringify({ value: [
      { cotacaoVenda: 5.3512, dataHoraCotacao: '2026-11-26 13:04:12.345' },
      { cotacaoVenda: 5.31, dataHoraCotacao: '2026-11-25 13:05:00.000' }
    ] }), { status: 200 });
  }
  return new Response('', { status: 503 });   // OpenCNPJ e o resto: fora do ar
};

// ---- Banco em memória -----------------------------------------------------
function d1(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      const api = {
        bind(...a) { args = a; return api; },
        async first() { return stmt.get(...args) ?? null; },
        async run() { return stmt.run(...args); },
        async all() { return { results: stmt.all(...args) }; }
      };
      return api;
    }
  };
}

function bancoNovo({ com032 = true } = {}) {
  const bd = new DatabaseSync(':memory:');
  bd.exec(`
    CREATE TABLE etapas (id INTEGER PRIMARY KEY, nome TEXT, pipeline TEXT, ordem INTEGER, ativo INTEGER);
    INSERT INTO etapas VALUES (2, 'Qualificação', 'comercial', 2, 1), (1, 'Novo Lead', 'comercial', 1, 1), (9, 'Onboarding', 'cx', 0, 1);
    CREATE TABLE leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, documento TEXT, telefone TEXT, email TEXT,
      contato_nome TEXT, canal TEXT, etapa_id INTEGER, posicao INTEGER, tags TEXT, observacoes TEXT, cidade TEXT, site TEXT,
      ramo TEXT, segmento TEXT, data_cadastro TEXT, responsavel TEXT, criado_por TEXT, criado_em TEXT, ativo INTEGER DEFAULT 1);
    CREATE UNIQUE INDEX idx_leads_documento_unico ON leads (documento)
      WHERE ativo = 1 AND documento IS NOT NULL AND documento <> '';
    CREATE TABLE lead_eventos (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, evento TEXT, detalhe TEXT, por TEXT, em TEXT);
    CREATE TABLE cache_cnpj (cnpj TEXT PRIMARY KEY, payload_json TEXT NOT NULL, fonte TEXT NOT NULL, buscado_em TEXT NOT NULL, expira_em TEXT NOT NULL);
  `);
  bd.exec(readFileSync(`${RAIZ}/db/migracao-031-questionario-bio.sql`, 'utf8'));
  if (com032) bd.exec(readFileSync(`${RAIZ}/db/migracao-032-fale-com-a-formatar.sql`, 'utf8'));
  return bd;
}

const AGORA = new Date('2026-11-26T17:32:00Z');
let bd = bancoNovo();
const conta = (sql, banco = bd) => banco.prepare(sql).get().n;

async function chamar(metodo, corpo, { ip = '200.1.2.3', origem = 'https://crm-fmt.pages.dev', banco = bd, bruto, agora = AGORA } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (origem) headers.Origin = origem;
  const fn = metodo === 'PATCH' ? rotaFale.onRequestPatch : rotaFale.onRequestPost;
  const r = await fn({
    request: new Request('https://crm-fmt.pages.dev/publico/fale', { method: metodo, headers, body: bruto ?? JSON.stringify(corpo) }),
    env: { DB: d1(banco), SESSAO_SECRET: 'sal-de-teste' },
    agora
  });
  return { status: r.status, corpo: await r.json() };
}
const enviar = (corpo, op) => chamar('POST', corpo, op);

const BASE = {
  pessoas: '11-20', faturamento: '300-500k', momento: 'decidido', decisao: ['socios'],
  nome: '  Marina   Souza ', cargo: 'socio', whatsapp: '(37) 99988-7766', email: 'marina@paodourado.com.br',
  exterior: false, documento: '11.222.333/0001-81', empresa: '', corrigiu_razao: false,
  socios: [
    { nome: 'Marina Souza', origem: 'receita', ativo: true },
    { nome: 'Roberto Souza', telefone: '(37) 98877-6655', origem: 'receita', ativo: true },
    { nome: 'Antonio Souza', origem: 'receita', ativo: false }
  ],
  lgpd: true, origem: { utm_source: 'bio', pagina: 'bio', desafio_bio: 'Gestão e resultados' }, fax: '', t: 15000
};
const envio = (extra = {}) => ({ ...BASE, ...extra });

/* ========================================================================== */
console.log('\n=== 1. Documento: CNPJ alfanumérico ===');
ok(cnpjValido('12.ABC.345/01DE-35'), 'o exemplo oficial 12.ABC.345/01DE-35 é válido');
ok(!cnpjValido('12.ABC.345/01DE-36'), 'com o dígito errado, não');
ok(limparDocumento('12.abc.345/01de-35') === '12ABC34501DE35', 'gravado em maiúsculas, sem máscara');
ok(tipoDocumento('11.222.333/0001-81') === 'PJ' && tipoDocumento('529.982.247-25') === 'PF', 'CNPJ numérico e CPF continuam valendo');
ok(limparDocumento('CNPJ: 11.222.333/0001-81') === '11222333000181', 'texto com letras ao redor do número cai para só dígitos');
ok(!documentoValido('11111111111111') && !documentoValido('123'), 'repetido e curto: inválidos');
ok(formatarDocumento('12ABC34501DE35') === '12.ABC.345/01DE-35', 'formatado com as letras');
const leadsFront = readFileSync(`${RAIZ}/public/js/leads.js`, 'utf8');
ok(/function limparDocumento\(v\)/.test(leadsFront) && leadsFront.includes('const cnpj = limparDocumento(lead.documento);'),
  'a lista de leads mostra o CNPJ alfanumérico com as letras');
const leadsApi = readFileSync(`${RAIZ}/functions/api/leads.js`, 'utf8');
ok(leadsApi.includes('semDocumentoPermitido: !anterior.documento') && leadsApi.includes('if (lead.documento && !documentoValido(lead.documento))'),
  'a ficha salva o lead que já está sem documento (exterior, BIO); quem tem documento não pode apagá-lo');

console.log('\n=== 2. Tabela CNAE → Segmento / Ramo / Categoria ===');
const pad = classificarCnae({ cnae: '1091-1/02' });
ok(pad.segmento === 'INDÚSTRIA' && pad.ramo === 'ALIMENTOS' && pad.categoria === 'PANIFICAÇÃO' && pad.status === 'confirmado_auto',
  '1091-1/02 padaria: Indústria / Alimentos / Panificação, confirmado_auto', JSON.stringify(pad));
const con = classificarCnae({ cnae: '4120400' });
ok(con.segmento === 'SERVIÇOS' && con.ramo === 'CONSTRUÇÃO CIVIL' && con.categoria === 'CONSTRUTORA' && con.status === 'confirmado_auto',
  '4120-4/00: Serviços / Construção civil / Construtora');
ok(classificarCnae({ cnae: '4520001' }).segmento === 'SERVIÇOS' && classificarCnae({ cnae: '4511101' }).segmento === 'VAREJO',
  '45.2 (oficina) é Serviços; o resto da 45 é Varejo');
ok(classificarCnae({ cnae: '4755503' }).status === 'sugerido', '4755-5/03 cama, mesa e banho: ambíguo, sempre "sugerido"');
const agro = classificarCnae({ cnae: '0111301' });
ok(agro.segmento === 'INDÚSTRIA' && agro.ramo === 'AGRONEGÓCIO' && agro.categoria === null && agro.status === 'sugerido'
  && agro.confianca === 'media',
  'agropecuária: Indústria com confiança MÉDIA (decisão 26/11), Ramo Agronegócio, sem categoria compatível');
ok(classificarCnae({ cnae: '0161001' }).segmento === 'SERVIÇOS' && classificarCnae({ cnae: '0990401' }).segmento === 'SERVIÇOS',
  'apoio à agricultura e à extração é Serviços');
ok(classificarCnae({ cnae: '3314710' }).segmento === 'SERVIÇOS' && classificarCnae({ cnae: '4543900' }).segmento === 'SERVIÇOS',
  'manutenção de máquinas (33) e de motos (45.4) é Serviços (antes: Indústria e Varejo)');
ok(classificarCnae({ cnae: '5821200' }).ramo === null, 'edição integrada à impressão de livros não é Tecnologia (prefixo 582 corrigido)');
ok(classificarCnae({ cnae: '6202300' }).categoria === null, 'software customizável não vira ERP sem segurança');
ok(classificarCnae({ cnae: '6810202' }).categoria === null && classificarCnae({ cnae: '6821801' }).categoria === 'IMOBILIÁRIA',
  'aluguel de imóveis próprios (holding) não é imobiliária; corretagem é');
ok(classificarCnae({ cnae: '2391501' }).categoria === null && classificarCnae({ cnae: '2391503' }).categoria === 'MARMORARIA',
  'britamento não é marmoraria; mármore e granito é');
ok(classificarCnae({ cnae: '4643502' }).categoria === 'ACESSÓRIOS' && classificarCnae({ cnae: '4782202' }).categoria === 'ACESSÓRIOS',
  'bolsas, malas e artigos de viagem são Acessórios (antes: Calçados)');
ok(classificarCnae({ cnae: '3211603' }).categoria === null, 'cunhagem de moedas não é Acessórios');
const usado = classificarCnae({ cnae: '4511102' });
ok(usado.segmento && usado.ramo && usado.categoria && usado.confianca === 'media' && usado.status === 'sugerido',
  'três campos preenchidos com confiança média NÃO confirmam sozinhos');

console.log('\n--- natureza jurídica ---');
const ongSocial = classificarCnae({ cnae: '9430800', naturezaCodigo: '3999' });
ok(ongSocial.segmento === 'ONG' && ongSocial.status === 'confirmado_auto' && ongSocial.confianca === 'alta',
  'associação privada com atividade social: ONG confirmada');
const ongOutra = classificarCnae({ cnae: '4120400', naturezaCodigo: '3999' });
ok(ongOutra.segmento === 'ONG' && ongOutra.confianca === 'media' && ongOutra.status === 'sugerido',
  'associação privada com atividade não social: ONG, mas o CX confirma');
ok(classificarCnae({ cnae: '9491000', naturezaCodigo: '3220' }).confianca === 'media', 'organização religiosa: ONG provável (média)');
const cartorio = classificarCnae({ cnae: '6912500', naturezaCodigo: '3034' });
ok(cartorio.segmento === 'SERVIÇOS' && cartorio.ramo === null, 'cartório (natureza 3034) NÃO é ONG');
ok(classificarCnae({ cnae: '8112500', naturezaTexto: 'Condomínio Edilício' }).segmento === 'SERVIÇOS', 'condomínio (pelo texto da natureza) NÃO é ONG');
const partido = classificarCnae({ cnae: '9492800', naturezaCodigo: '3255' });
ok(partido.segmento === 'SERVIÇOS' && !partido.ramo && !partido.categoria && !partido.revisaoManual,
  'partido político: não é ONG, sem enquadramento (decisão 26/11)');
ok(['9412001', '9900800'].every((c) => { const x = classificarCnae({ cnae: c }); return x.segmento === 'SERVIÇOS' && !x.ramo && !x.categoria; }),
  'conselho de fiscalização e organismo internacional: sem enquadramento');
ok(classificarCnae({ cnae: '9430800', naturezaTexto: '399-9 - Associação Privada' }).status === 'confirmado_auto',
  'código da natureza lido do texto "399-9 - ..." (formato da OpenCNPJ)');
ok(classificarCnae({ cnae: '9499500', naturezaCodigo: '2062' }).confianca === 'baixa', 'atividade associativa numa empresa (2062): revisão manual');
ok(classificarCnae({ cnae: '8610101', naturezaCodigo: '1104' }).confianca === 'media', 'órgão público: no máximo confiança média');
ok(classificarCnae({}).status === 'nao_classificado', 'sem CNAE: não classificado');
ok(SEGMENTOS.length === 4 && RAMOS.length === 17 && CATEGORIAS.length === 62, '4 segmentos, 17 ramos, 62 categorias');
ok(!CATEGORIAS.some(([n]) => n === 35 || n === 33) && nidCategoria('TRANSPORTES') === 63 && nidCategoria('REVENDA MULTIMARCAS') === 1,
  'padronizado: TRANSPORTE 35 → TRANSPORTES 63; REVENDA 33 → REVENDA MULTIMARCAS 1');
const linhasTabela = Object.entries(TABELA);
const nomesRuins = linhasTabela.filter(([, [s, r, c]]) => (s && !nidSegmento(s)) || (r && !nidRamo(r)) || (c && !nidCategoria(c)))
  .map(([k]) => k);
ok(nomesRuins.length === 0, 'toda linha da tabela usa nomes das listas (com NID)', nomesRuins.slice(0, 5).join(', '));
ok(nidSegmento('INDÚSTRIA') === 7 && nidRamo('ALIMENTOS') === 8 && nidCategoria('PANIFICAÇÃO') === 22, 'NIDs dos CSVs');
ok(linhasTabela.every(([, l]) => ['A', 'M', 'B', ''].includes(l[3])), 'confiança de toda linha é A, M, B ou vazia');
const oficiais = JSON.parse(readFileSync(`${RAIZ}/dev/cnae/cnae-subclasses.json`, 'utf8')).map((s) => s.id);
ok(oficiais.length === 1332 && new Set(oficiais).size === 1332, '1332 subclasses oficiais do IBGE, sem código repetido');
ok(linhasTabela.length === 1332 && oficiais.every((c) => TABELA[c]), 'a tabela tem exatamente uma linha por subclasse oficial');
ok(classificarCnae({ cnae: '9999999' }).status === 'nao_classificado', 'CNAE fora da tabela: não classificado (não inventa)');

console.log('\n=== 3. Nota interna (seção 9.3) ===');
const quente = calcularNota({ pessoas: '100+', faturamento: '3-10m', momento: 'urgente', decisao: ['eu'], email: 'x@y.com',
  socios: [{ ativo: true, telefone: '1' }] });
ok(quente.total === 100 && quente.faixa === 'A', 'tudo no máximo: 100, faixa A (Quente)', JSON.stringify(quente.partes));
const morno = calcularNota({ pessoas: '11-20', faturamento: '300-500k', momento: 'decidido', decisao: ['socios'], email: null,
  socios: [{ ativo: true, telefone: '1' }, { ativo: true, telefone: null }] });
ok(morno.total === 59 && morno.faixa === 'B', '11-20 + 300-500k + decidido + sócios, sem e-mail: 59, faixa B', String(morno.total));
const frio = calcularNota({ pessoas: '1', faturamento: '0', momento: 'pesquisando', decisao: ['financeiro', 'socios'], socios: [] });
ok(frio.total === 14 && frio.faixa === 'C', 'envolve o financeiro: decisão 10; total 14, faixa C');
ok(calcularNota({ pessoas: '1', faturamento: 'nd', momento: 'pesquisando', decisao: ['diretoria'], socios: [] }).partes.porte[0] === 8,
  '"Prefiro não informar" vale 8 no porte');

console.log('\n=== 4. Validação do envio ===');
const v = validarFale(envio());
ok(!v.erro && v.dados.nome === 'Marina Souza' && v.dados.whatsapp === '(37) 99988-7766' && v.dados.tipo === 'PJ', 'envio completo passa', v.erro);
const recusa = (extra, campo, titulo) => { const r = validarFale(envio(extra)); ok(r.erro && r.campo === campo, titulo, r.erro); };
recusa({ pessoas: '7' }, 'pessoas', 'pessoas fora da lista');
recusa({ decisao: ['eu', 'socios'] }, 'decisao', '"Somente eu" com outra opção');
recusa({ decisao: [] }, 'decisao', 'decisão vazia');
recusa({ cargo: 'presidente' }, 'cargo', 'cargo fora dos 17');
recusa({ whatsapp: '9999-1234' }, 'whatsapp', 'WhatsApp sem DDD');
recusa({ email: 'marina@' }, 'email', 'e-mail quebrado (é opcional, mas tem de valer)');
recusa({ documento: '11.222.333/0001-80' }, 'documento', 'CNPJ com dígito errado');
recusa({ documento: '' }, 'documento', 'no Brasil, CNPJ ou CPF é obrigatório');
recusa({ lgpd: 'sim' }, 'lgpd', 'sem a autorização (true de verdade)');
recusa({ exterior: true, pais: 'ZZ' }, 'pais', 'exterior: país fora da lista');
recusa({ exterior: true, pais: 'US', whatsapp: '+1 508 555 0142', site: 'sem ponto' }, 'site', 'exterior: site sem domínio');
recusa({ exterior: true, pais: 'US', whatsapp: '+1 508 555 0142', site: 'acme.com', empresa: '' }, 'empresa', 'exterior: nome da empresa');
ok(CARGOS.length === 17 && CARGOS.some(([k, t]) => k === 'coord_rh' && t === 'Coordenador(a) RH'), '17 cargos, "Coordenador(a) RH" padronizado');
ok(dominioDe('https://www.NorthEastKandB.com/contato?x=1') === 'northeastkandb.com', 'domínio sem http, www e caminho');
ok(mesmoNome('Marina Souza', 'MARINA DE SOUZA') && !mesmoNome('Marina Lima', 'Marina Souza'), '"Você" no QSA: primeiro nome + último sobrenome');
ok(validarFale(envio({ origem: { desafio_bio: 'Inventado' } })).dados.origem.desafio_bio === null, 'desafio da BIO fora da lista é ignorado');

const forjado = montarSocios(validarFale(envio({ socios: [{ nome: 'Fulano Inventado', origem: 'receita', ativo: true }] })).dados,
  ['MARINA SOUZA']);
ok(forjado.find((s) => s.nome === 'Fulano Inventado')?.origem === 'cliente', 'sócio "da Receita" que não está no quadro vira "cliente"');
ok(forjado.find((s) => s.nome === 'Marina Souza')?.voce === true && !forjado.some((s) => s.origem === 'voce'),
  'cargo Sócio e nome no QSA: a linha do QSA vira "Você" (sem linha repetida)');
const semQsa = montarSocios(validarFale(envio({ documento: '529.982.247-25', socios: [] })).dados, []);
ok(semQsa.length === 1 && semQsa[0].origem === 'voce' && semQsa[0].telefone === '(37) 99988-7766', 'sem QSA: "Você" entra com o WhatsApp já informado');

console.log('\n=== 5. CNPJ: vira lead no Funil ===');
const e1 = await enviar(envio());
ok(e1.status === 200 && e1.corpo.ok && /^[0-9a-f]{48}$/.test(e1.corpo.token) && e1.corpo.primeiroNome === 'Marina',
  'responde ok, com o primeiro nome e o token do "Corrigir número"', JSON.stringify(e1.corpo));
const lead = bd.prepare('SELECT * FROM leads').get();
ok(lead.nome === 'PADARIA PAO DOURADO LTDA' && lead.documento === PADARIA, 'o lead é a empresa da Receita, com o CNPJ');
ok(lead.etapa_id === 1 && lead.canal === CANAL_FALE && lead.responsavel === null && lead.criado_por === AUTOR_FALE,
  'em "Novo Lead", canal "Fale com a Formatar", sem responsável');
ok(lead.contato_nome === 'Marina Souza' && lead.contato_cargo === 'socio' && lead.telefone === '(37) 99988-7766' && lead.email === 'marina@paodourado.com.br',
  'quem preencheu: nome, cargo (chave), WhatsApp e e-mail');
ok(lead.cidade === 'Divinopolis / MG', 'cidade da Receita, no formato da ficha', lead.cidade);
ok(lead.segmento === 'INDÚSTRIA' && lead.ramo === 'ALIMENTOS' && lead.categoria === 'PANIFICAÇÃO' && lead.classif_status === 'confirmado_auto',
  'Segmento/Ramo/Categoria pelo CNAE, confirmado_auto');
ok(lead.nota === 69 && lead.faixa === 'B', 'nota interna e faixa no lead (69, como o exemplo da especificação)', `${lead.nota} ${lead.faixa}`);
ok(JSON.parse(lead.qualificacao).pista_bio === 'Gestão e resultados', 'o desafio do botão da BIO vira pista para a Etapa 2');
ok(lead.observacoes.startsWith('Fale com a Formatar (26/11/2026 14:32)') && lead.observacoes.includes('Removidos pelo cliente: Antonio Souza'),
  'observações com data de Brasília e quem o cliente removeu');
const socios = bd.prepare('SELECT * FROM lead_socios WHERE lead_id = ? ORDER BY id').all(lead.id);
ok(socios.length === 3 && socios.every((s) => s.origem === 'receita'), 'os 3 sócios do QSA gravados');
ok(socios.find((s) => s.nome === 'Marina Souza').voce === 1 && socios.find((s) => s.nome === 'Marina Souza').telefone === '(37) 99988-7766',
  'Marina é "Você", com o WhatsApp');
ok(socios.find((s) => s.nome === 'Antonio Souza').ativo === 0, 'Antonio, desmarcado pelo cliente, fica gravado como ativo = 0');
ok(socios.find((s) => s.nome === 'Roberto Souza').telefone === '(37) 98877-6655', 'o telefone do sócio, formatado');
const resp = bd.prepare('SELECT * FROM bio_respostas').get();
const reg = JSON.parse(resp.respostas);
ok(resp.formulario === 'fale-v1' && resp.situacao === 'criado' && resp.lead_id === lead.id && resp.lgpd_aceite === AGORA.toISOString(),
  'o envio em bio_respostas: formulário fale-v1, ligado ao lead, com a hora do aceite');
ok(reg.receita.cnae === '1091-1/02' && reg.receita.natureza_codigo === '2062' && reg.chave_cadastro === PADARIA,
  'o registro guarda CNAE, natureza e a chave do cadastro');
ok(reg.classificacao.confianca === 'alta' && reg.classificacao.revisao_manual === false,
  'o registro guarda a confiança da classificação (sem mudar o banco)');
ok(resp.token_hash && resp.token_hash.length === 64 && !JSON.stringify(resp).includes(e1.corpo.token), 'o token não é guardado, só o hash');
ok(!JSON.stringify(resp).includes('200.1.2.3'), 'o IP não é guardado');
const ev = JSON.parse(bd.prepare("SELECT detalhe FROM lead_eventos WHERE evento = 'fale_formatar'").get().detalhe);
ok(ev.novo === true && ev.nota === 69 && ev.linhas.some((l) => l.startsWith('Sócios: Marina Souza (quem preencheu), Roberto Souza')),
  'o relógio da ficha registra o cadastro');
const chamadasAntes = chamadas.brasil;
ok(bd.prepare('SELECT COUNT(*) n FROM cache_cnpj').get().n === 1, 'a consulta ficou no cache (o mesmo do Dossiê)');

console.log('\n=== 6. Não duplica pela chave; telefone igual vira aviso ===');
const e2 = await enviar(envio({ momento: 'urgente', email: '', nome: 'Marina S.' }), { ip: '200.9.9.1' });
ok(e2.status === 200 && conta('SELECT COUNT(*) n FROM leads') === 1, 'mesmo CNPJ: não cria outro lead');
ok(chamadas.brasil === chamadasAntes, 'a segunda consulta veio do cache (nenhuma ida à BrasilAPI)');
const anexo = bd.prepare("SELECT * FROM bio_respostas WHERE situacao = 'anexado'").get();
ok(anexo?.lead_id === lead.id, 'o envio é anexado ao lead');
ok(bd.prepare('SELECT nota FROM leads WHERE id = ?').get(lead.id).nota === anexo.nota, 'a nota do lead passa a ser a do envio mais novo');
ok(conta('SELECT COUNT(*) n FROM lead_socios') === 3, 'os sócios não se repetem');
ok(bd.prepare('SELECT email FROM leads WHERE id = ?').get(lead.id).email === 'marina@paodourado.com.br', 'o que já estava preenchido não é apagado');

const e3 = await enviar(envio({ documento: CONSTRUTORA, nome: 'Paulo Teixeira', cargo: 'dir_com', socios: [] }), { ip: '200.9.9.2' });
ok(e3.status === 200 && conta('SELECT COUNT(*) n FROM leads') === 2, 'CNPJ diferente com o MESMO WhatsApp: lead novo (não anexa)');
const ev3 = JSON.parse(bd.prepare("SELECT detalhe FROM lead_eventos WHERE evento = 'fale_formatar' ORDER BY id DESC").get().detalhe);
ok(ev3.duplicados.length === 1 && ev3.duplicados[0].id === lead.id, 'e o relógio avisa: possível duplicado, mesmo WhatsApp de outro lead');
const construtora = bd.prepare('SELECT * FROM leads WHERE documento = ?').get(CONSTRUTORA);
ok(construtora.segmento === 'SERVIÇOS' && construtora.categoria === 'CONSTRUTORA', 'classificação da construtora');
ok(bd.prepare('SELECT origem, voce FROM lead_socios WHERE lead_id = ?').all(construtora.id).every((s) => s.origem === 'receita' && s.voce === 0),
  'cargo diferente de Sócio: ninguém vira "Você"');

console.log('\n=== 7. CPF, ONG e consulta fora do ar ===');
const cpf = await enviar(envio({ documento: '529.982.247-25', empresa: 'Studio Bella Forma', whatsapp: '(31) 97766-5544',
  nome: 'Carla Mendes', socios: [{ nome: 'Júlia Ramos', origem: 'cliente', ativo: true }] }), { ip: '200.9.9.3' });
const lcpf = bd.prepare("SELECT * FROM leads WHERE documento = '52998224725'").get();
ok(cpf.status === 200 && lcpf?.nome === 'Studio Bella Forma' && lcpf.classif_status === 'nao_classificado',
  'CPF: o nome do negócio vira o nome do lead; sem CNAE, não classificado (a IA vem na 2.49.0)');
const scpf = bd.prepare('SELECT nome, origem, voce FROM lead_socios WHERE lead_id = ? ORDER BY id').all(lcpf.id);
ok(scpf.length === 2 && scpf[0].origem === 'voce' && scpf[1].nome === 'Júlia Ramos' && scpf[1].origem === 'cliente', 'CPF: "Você" + sócia informada');

await enviar(envio({ documento: ONG, nome: 'Ana Paula', cargo: 'outros', whatsapp: '(37) 91111-2222', socios: [{ nome: 'Ana Paula', origem: 'cliente', ativo: true }] }), { ip: '200.9.9.4' });
const long = bd.prepare('SELECT * FROM leads WHERE documento = ?').get(ONG);
ok(long?.segmento === 'ONG' && long.ramo === 'ONG' && long.categoria === 'ONG', 'associação (natureza 3999): ONG / ONG / ONG');

const fora = await enviar(envio({ documento: FORA_DO_AR, whatsapp: '(37) 93333-4444', socios: [] }), { ip: '200.9.9.5' });
ok(fora.status === 400 && fora.corpo.campo === 'empresa', 'consulta fora do ar e sem nome: pede o nome da empresa', fora.corpo.error);
const fora2 = await enviar(envio({ documento: FORA_DO_AR, whatsapp: '(37) 93333-4444', empresa: 'Fábrica X', socios: [] }), { ip: '200.9.9.5' });
const lfora = bd.prepare('SELECT * FROM leads WHERE documento = ?').get(FORA_DO_AR);
ok(fora2.status === 200 && lfora?.nome === 'Fábrica X' && lfora.classif_status === 'nao_classificado', 'com o nome: entra, sem classificação (nunca trava)');

const corrigida = await enviar(envio({ documento: cnpjCom('123123120001'), whatsapp: '(37) 95555-6666' }), { ip: '200.9.9.6' });
ok(corrigida.status === 400, 'CNPJ sem dados na Receita e sem nome: recusa');

console.log('\n=== 8. Empresa fora do Brasil ===');
const EX = { exterior: true, documento: '', pais: 'US', whatsapp: '+1 508 555 0142', site: 'https://www.northeastkandb.com/about',
  empresa: 'Northeast Kitchen & Bath', faturamento: '1-3m', nome: 'John Smith', cargo: 'ceo', email: '',
  socios: [{ nome: 'John Smith', telefone: '+1 508 555 0142', origem: 'cliente', ativo: true }] };
const ex1 = await enviar(envio(EX), { ip: '200.9.9.7' });
const lex = bd.prepare("SELECT * FROM leads WHERE dominio = 'northeastkandb.com'").get();
ok(ex1.status === 200 && lex?.nome === 'Northeast Kitchen & Bath' && lex.documento === null && lex.pais === 'Estados Unidos',
  'exterior: sem documento, com país e domínio como chave');
ok(lex.site === 'https://northeastkandb.com' && lex.telefone === '+1 5085550142', 'site e WhatsApp com o código do país', lex.telefone);
const rex = JSON.parse(bd.prepare('SELECT respostas FROM bio_respostas WHERE lead_id = ?').get(lex.id).respostas);
ok(rex.moeda_faturamento === 'USD' && rex.cotacao?.valor === 5.3512 && rex.cotacao.data === '26/11/2026',
  'faturamento em US$, com a PTAX mais recente do período', JSON.stringify(rex.cotacao));
await enviar(envio({ ...EX, site: 'northeastkandb.com', whatsapp: '+1 508 555 9999' }), { ip: '200.9.9.8' });
ok(conta("SELECT COUNT(*) n FROM leads WHERE dominio = 'northeastkandb.com'") === 1, 'mesmo domínio: anexa');
ok(urlPtax(AGORA).includes("@dataInicial='11-16-2026'") && urlPtax(AGORA).includes("@dataFinalCotacao='11-26-2026'"),
  'a PTAX pede os últimos 10 dias (fim de semana e feriado não têm cotação)');

console.log('\n=== 9. Corrigir número ===');
const corr = await chamar('PATCH', { token: e3.corpo.token, whatsapp: '(37) 98888-1111' });
ok(corr.status === 200 && corr.corpo.whatsapp === '(37) 98888-1111', 'com o token, corrige', JSON.stringify(corr.corpo));
ok(bd.prepare('SELECT telefone FROM leads WHERE id = ?').get(construtora.id).telefone === '(37) 98888-1111', 'no lead que o envio criou, o telefone muda');
const anexoCorr = await chamar('PATCH', { token: e2.corpo.token, whatsapp: '(37) 97777-0000' });
ok(anexoCorr.status === 200 && bd.prepare('SELECT telefone FROM leads WHERE id = ?').get(lead.id).telefone === '(37) 99988-7766',
  'no lead que já existia, só fica o registro (o número do CX vale)');
ok(bd.prepare("SELECT COUNT(*) n FROM lead_eventos WHERE evento = 'fale_numero'").get().n === 2, 'as duas correções no relógio');
const tarde = await chamar('PATCH', { token: e1.corpo.token, whatsapp: '(37) 96666-0000' },
  { agora: new Date(AGORA.getTime() + (MINUTOS_CORRECAO + 1) * 60000) });
ok(tarde.status === 410, `depois de ${MINUTOS_CORRECAO} minutos: 410`);
ok((await chamar('PATCH', { token: 'f'.repeat(48), whatsapp: '(37) 96666-0000' })).status === 410, 'token que não existe: recusa');
ok((await chamar('PATCH', { token: e3.corpo.token, whatsapp: '123' })).status === 400, 'número inválido: 400');

console.log('\n=== 10. Robôs e abusos ===');
const n0 = conta('SELECT COUNT(*) n FROM bio_respostas');
ok((await enviar(envio({ fax: 'x' }), { ip: '10.0.0.1' })).corpo.ok && conta('SELECT COUNT(*) n FROM bio_respostas') === n0, 'campo-isca: ok e nada gravado');
ok((await enviar(envio({ t: 900 }), { ip: '10.0.0.1' })).corpo.ok && conta('SELECT COUNT(*) n FROM bio_respostas') === n0, 'rápido demais: ok e nada gravado');
ok((await enviar(envio(), { ip: '10.0.0.1', origem: 'https://golpe.example' })).status === 403, 'outro site: 403');
ok((await enviar(null, { ip: '10.0.0.1', bruto: JSON.stringify(envio({ nome: 'x'.repeat(17000) })) })).status === 413, 'corpo grande: 413');
for (let i = 0; i < LIMITE_POR_HORA; i++) {
  await enviar(envio({ documento: cnpjCom(`7000000${i}0001`), empresa: `Empresa ${i}`, whatsapp: `(21) 9000${i}-0000`, socios: [] }), { ip: '10.0.0.2' });
}
const sexto = await enviar(envio({ documento: cnpjCom('700000090001'), empresa: 'Empresa 9', whatsapp: '(21) 90009-0000', socios: [] }), { ip: '10.0.0.2' });
ok(sexto.status === 429, `o ${LIMITE_POR_HORA + 1}º envio do mesmo aparelho na hora: 429`);
const sem032 = await enviar(envio(), { banco: bancoNovo({ com032: false }) });
ok(sem032.status === 503 && sem032.corpo.code === 'SEM_MIGRACAO', 'sem a migração 032: 503, nada gravado');
let segunda = null;
try { bancoNovo().exec(readFileSync(`${RAIZ}/db/migracao-032-fale-com-a-formatar.sql`, 'utf8')); } catch (e) { segunda = e.message; }
ok(/duplicate column/.test(segunda || ''), 'a 032 rodada duas vezes avisa "duplicate column" (inofensivo)');

console.log('\n=== 11. Consulta pública de CNPJ e listas ===');
const consultaCnpj = async (c, { ip = '10.1.1.1', site = 'same-origin' } = {}) => {
  const headers = { 'CF-Connecting-IP': ip };
  if (site) headers['Sec-Fetch-Site'] = site;
  const r = await rotaCnpj.onRequestGet({
    request: new Request(`https://crm-fmt.pages.dev/publico/cnpj?c=${encodeURIComponent(c)}`, { headers }),
    env: { DB: d1(bd), SESSAO_SECRET: 'sal-de-teste' }, agora: AGORA
  });
  return { status: r.status, corpo: await r.json() };
};
const q1 = await consultaCnpj('11.222.333/0001-81');
ok(q1.status === 200 && q1.corpo.razao === 'PADARIA PAO DOURADO LTDA' && q1.corpo.socios.length === 3 && q1.corpo.uf === 'MG',
  'devolve razão social, cidade e os nomes do quadro de sócios');
ok(!('cnae' in q1.corpo) && !JSON.stringify(q1.corpo).includes('1091'), 'e nada além disso (CNAE e natureza ficam no servidor)');
ok((await consultaCnpj(FORA_DO_AR)).corpo.ok === false, 'fora do ar: { ok: false } (a tela abre o campo manual)');
const qOpen = await consultaCnpj(SO_OPEN);
ok(qOpen.corpo.ok && qOpen.corpo.socios.join() === 'JOSE RAPIDO,MARIA RAPIDO',
  'BrasilAPI limitou (429): a OpenCNPJ responde e os sócios vêm do "QSA" dela', JSON.stringify(qOpen.corpo));
const eOpen = await enviar(envio({ documento: SO_OPEN, whatsapp: '(37) 94444-1212', nome: 'Jose Rapido', socios: [] }), { ip: '10.7.7.7' });
const lOpen = bd.prepare('SELECT segmento, ramo, categoria FROM leads WHERE documento = ?').get(SO_OPEN);
ok(eOpen.status === 200 && lOpen?.ramo === 'LOGÍSTICA' && lOpen.categoria === 'TRANSPORTES',
  'pela OpenCNPJ o CNAE principal ("cnae_principal") chega e classifica', JSON.stringify(lOpen));
ok((await consultaCnpj('123')).status === 400, 'CNPJ inválido: 400');
ok((await consultaCnpj(PADARIA, { site: 'cross-site' })).status === 403, 'chamada de outro site: 403');
let limite = null;
for (let i = 0; i <= LIMITE_CNPJ_POR_HORA; i++) limite = await consultaCnpj(PADARIA, { ip: '10.1.1.9' });
ok(limite.status === 429, `${LIMITE_CNPJ_POR_HORA + 1}ª consulta do mesmo aparelho na hora: 429`);
ok(!bd.prepare('SELECT ip_hash FROM publico_limites').all().some((r) => r.ip_hash.includes('10.1.1')), 'o limite guarda só o hash do IP');
ok(Object.keys(rotaCnpj).join() === 'onRequestGet', 'a consulta só aceita GET');
const listas = await (await rotaFale.onRequestGet({})).json();
ok(listas.opcoes.cargos.length === 17 && listas.opcoes.faturamento[1].join('|') === 'ate30k|Até R$ 30 mil|Até US$ 6 mil'
  && listas.opcoes.decisaoExclusiva === 'eu', 'GET /publico/fale entrega as listas (com as faixas em R$ e US$)');
ok(!JSON.stringify(listas).includes('"pontos"') && !/,\s*(2|5|9|12)\]/.test(JSON.stringify(listas.opcoes.faturamento)),
  'sem os pontos da nota (o cliente não vê a nota)');

console.log('\n=== 12. As páginas ===');
const fale = readFileSync(`${RAIZ}/public/fale.html`, 'utf8');
ok(!/innerHTML\s*=/.test(fale), 'a /fale não usa innerHTML (texto do cliente sempre por textContent)');
ok(fale.includes("fetch('/publico/cnpj?c='") && fale.includes("fetch('/publico/fale', { method: 'POST'")
  && fale.includes("method: 'PATCH'"), 'a /fale consulta o CNPJ pelo servidor, envia e corrige o número');
ok(!/brasilapi/i.test(fale.replace(/<!--[\s\S]*?-->/g, '')), 'o navegador do cliente não fala com a BrasilAPI');
ok(fale.includes('id="fax"') && !/id="site"[^>]*tabindex="-1"/.test(fale), 'campo-isca "fax" (o "site" agora é campo de verdade)');
ok(/if \(previa\) \{ avisar\('Prévia/.test(fale), 'na prévia do CRM o envio fica desligado');
ok(fale.includes('Aviso de privacidade') && fale.includes('Dados de sócios informados por você') && fale.includes('Consultar o CNPJ informado'),
  'o aviso de privacidade (provisório) cobre os sócios informados por terceiro');
const bio = readFileSync(`${RAIZ}/public/bio.html`, 'utf8');
ok(bio.includes("fale: '/fale'") && bio.includes("botaoConversa(BIO.botaoPrincipal, null)") && bio.includes("botaoConversa('Falar com um especialista', o.texto)"),
  'os dois botões da BIO levam ao Fale com a Formatar');
ok(bio.includes("location.hash === '#conversar'") && bio.includes("location.replace(BIO.fale + '?origem=bio')"), '/bio#conversar leva direto a /fale');
const hist = readFileSync(`${RAIZ}/public/js/lead-historico.js`, 'utf8');
ok(hist.includes("case 'fale_formatar'") && hist.includes("case 'fale_numero'") && hist.includes('Possível duplicado'),
  'o relógio da ficha mostra o cadastro, o aviso de duplicado e a correção do número');
const eventosApi = readFileSync(`${RAIZ}/functions/api/_lib/lead-eventos.js`, 'utf8');
ok(eventosApi.includes("'fale-com-a-formatar@crm': 'Fale com a Formatar'"), 'o autor aparece como "Fale com a Formatar"');

console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTUDO PASSOU');
process.exit(falhas ? 1 : 0);
