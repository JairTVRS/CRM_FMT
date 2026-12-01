/**
 * _lib/fale-formatar.js — Fale com a Formatar (2.47.0).
 *
 * Especificação: docs/Especificacao-Fale-com-a-Formatar-v1.0.md (26/11/2026),
 * que SUBSTITUI o questionário da BIO (2.46.0). Decidido com o Jair em 26/11:
 *   - página própria /fale; os botões da BIO apontam para ela;
 *   - não duplica pela CHAVE do cadastro (CNPJ, CPF ou domínio do site):
 *     mesma chave de lead ativo → o envio é anexado a ele. Telefone igual
 *     NÃO anexa: vira aviso "possível duplicado" para o CX;
 *   - canal "Fale com a Formatar" (os antigos seguem "BIO (questionário)");
 *   - cargo guardado pela chave (vira NID quando o CSV chegar);
 *   - o desafio do botão da BIO vira pista para a Etapa 2.
 *
 * Tudo o que a página mostra como opção vive SÓ aqui: a página recebe as
 * listas de GET /publico/fale, e o POST confere cada resposta contra elas.
 *
 * A nota interna (seção 9.3) é calculada AQUI, no servidor, e o cliente
 * nunca a vê. Os pesos são ponto de partida: recalibrar com o comercial
 * depois de ~30 contatos — mexer só em PONTOS_* e FAIXAS.
 */

import { limparDocumento, tipoDocumento, soDigitos } from './documento.js';

export const CANAL_FALE = 'Fale com a Formatar';
export const AUTOR_FALE = 'fale-com-a-formatar@crm';
export const FORMULARIO = 'fale-v1';

/** Abaixo disso, quem preencheu foi um robô (ms entre abrir e enviar). */
export const TEMPO_MINIMO_MS = 4000;
/** Envios por aparelho (IP) numa hora. */
export const LIMITE_POR_HORA = 5;
/** Consultas de CNPJ por aparelho numa hora (a tela consulta ao digitar). */
export const LIMITE_CNPJ_POR_HORA = 20;
/** Por quanto tempo o "Corrigir número" da tela final vale. */
export const MINUTOS_CORRECAO = 30;

/* ==========================================================================
   LISTAS — [chave, rótulo, pontos]
   ========================================================================== */

export const PESSOAS = [
  ['1', 'Apenas eu', 0], ['2-5', '2 a 5 pessoas', 3], ['6-10', '6 a 10 pessoas', 6],
  ['11-20', '11 a 20 pessoas', 10], ['21-50', '21 a 50 pessoas', 14],
  ['51-100', '51 a 100 pessoas', 18], ['100+', 'Mais de 100 pessoas', 20]
];

/**
 * [chave, rótulo em R$, pontos, rótulo em US$, mínimo US$, máximo US$].
 * As faixas em US$ foram arredondadas a ~R$ 5/US$: validar com o comercial.
 */
export const FATURAMENTO = [
  ['0', 'Ainda não faturamos', 0, 'Ainda não faturamos', 0, 0],
  ['ate30k', 'Até R$ 30 mil', 2, 'Até US$ 6 mil', 0, 6e3],
  ['30-100k', 'De R$ 30 a 100 mil', 5, 'De US$ 6 a 20 mil', 6e3, 2e4],
  ['100-300k', 'De R$ 100 a 300 mil', 9, 'De US$ 20 a 60 mil', 2e4, 6e4],
  ['300-500k', 'De R$ 300 a 500 mil', 12, 'De US$ 60 a 100 mil', 6e4, 1e5],
  ['500k-1m', 'De R$ 500 mil a 1 milhão', 15, 'De US$ 100 a 200 mil', 1e5, 2e5],
  ['1-3m', 'De R$ 1 a 3 milhões', 18, 'De US$ 200 a 600 mil', 2e5, 6e5],
  ['3-10m', 'De R$ 3 a 10 milhões', 20, 'De US$ 600 mil a 2 milhões', 6e5, 2e6],
  ['10m+', 'Acima de R$ 10 milhões', 20, 'Acima de US$ 2 milhões', 2e6, null],
  ['nd', 'Prefiro não informar', 8, 'Prefiro não informar', null, null]
];

export const MOMENTO = [
  ['pesquisando', 'Estou apenas pesquisando', 4],
  ['alternativas', 'Quero entender as alternativas', 12],
  ['decidido', 'Já decidi resolver', 22],
  ['urgente', 'Preciso agir com urgência', 30]
];

/** `eu` é exclusiva: marcar desmarca as outras. */
export const DECISAO = [
  ['eu', 'Somente eu'], ['socios', 'Outros sócios'], ['diretoria', 'Diretoria'], ['conselho', 'Conselho'],
  ['financeiro', 'Departamento financeiro'], ['consultor', 'Consultor ou contador externo'],
  ['outra', 'Outra pessoa ou área']
];
export const DECISAO_EXCLUSIVA = 'eu';

/** Os 17 cargos do sistema. A chave vira o NID quando o CSV dos cargos chegar. */
export const CARGOS = [
  ['socio', 'Sócio'], ['ger_fin', 'Gerente Financeiro'], ['aux_com', 'Auxiliar Comercial'],
  ['comprador', 'Comprador'], ['ger_com', 'Gerente Comercial'], ['aux_rh', 'Auxiliar RH'],
  ['ger_corp', 'Gerente Corporativo'], ['aux_adm', 'Auxiliar Administrativo'],
  ['ger_prod', 'Gerente de Produção'], ['coord_prod', 'Coordenador de Produção'],
  ['coord_rh', 'Coordenador(a) RH'], ['ger_admfin', 'Gerente Adm/Financeiro'],
  ['ger_op', 'Gerente Operações'], ['ceo', 'CEO'], ['dir_admfin', 'Diretor Adm/Financeiro'],
  ['dir_com', 'Diretor Comercial'], ['outros', 'Outros']
];
export const CARGO_SOCIO = 'socio';

/** [código, país, DDI]. "Outro país" deixa o DDI para o cliente. */
export const PAISES = [
  ['US', 'Estados Unidos', '+1'], ['CA', 'Canadá', '+1'], ['PT', 'Portugal', '+351'],
  ['ES', 'Espanha', '+34'], ['AR', 'Argentina', '+54'], ['PY', 'Paraguai', '+595'],
  ['UY', 'Uruguai', '+598'], ['CL', 'Chile', '+56'], ['MX', 'México', '+52'],
  ['AO', 'Angola', '+244'], ['MZ', 'Moçambique', '+258'], ['GB', 'Reino Unido', '+44'],
  ['DE', 'Alemanha', '+49'], ['IT', 'Itália', '+39'], ['FR', 'França', '+33'],
  ['XX', 'Outro país', '+']
];

/** Os desafios da página BIO (BIO.desafio em public/bio.html): viram pista na Etapa 2. */
export const DESAFIOS_BIO = {
  'Gestão e resultados': 'Consultoria e Assessoria',
  'Família, sócios e sucessão': 'Famílias, sociedade e governança',
  'Avaliar ou expandir': 'Serviços técnicos e especializados',
  'Ainda não sei': 'Uma conversa com o nosso time'
};

export const FAIXAS = [['A', 70, 'Quente'], ['B', 45, 'Morno'], ['C', 0, 'Frio']];

export const TEXTO_LGPD = 'Autorizo a Formatar a usar estes dados para entrar em contato comigo sobre seus serviços, '
  + 'a consultar o documento informado e a registrar os contatos dos sócios.';

const rotulo = (lista, chave, i = 1) => (lista.find((x) => x[0] === chave) || [])[i] ?? null;
export const rotuloDe = { pessoas: (k) => rotulo(PESSOAS, k), momento: (k) => rotulo(MOMENTO, k),
  decisao: (k) => rotulo(DECISAO, k), cargo: (k) => rotulo(CARGOS, k), pais: (k) => rotulo(PAISES, k),
  faturamento: (k, usd) => rotulo(FATURAMENTO, k, usd ? 3 : 1) };

/* ==========================================================================
   UTILIDADES
   ========================================================================== */

const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Sem acento e em minúsculas, para comparar nomes. */
export const normal = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** "MARIA DE SOUZA" → "Maria de Souza". */
export function nomeProprio(s) {
  return String(s || '').toLowerCase()
    .replace(/(^|[\s/(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(E|De|Da|Do|Dos|Das)\b/g, (w) => w.toLowerCase())
    .replace(/\b(Ltda|Me|Epp|S\/a|Eireli)\b/gi, (w) => w.toUpperCase());
}

/**
 * Mesma pessoa? Mesmo primeiro nome e o último sobrenome de quem preencheu
 * presente no nome do sócio (especificação, seção 5).
 */
export function mesmoNome(quemPreencheu, socio) {
  const a = normal(quemPreencheu).split(/\s+/).filter(Boolean);
  const b = normal(socio).split(/\s+/).filter(Boolean);
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  return a.length === 1 || b.includes(a[a.length - 1]);
}

/** O domínio do site, sem http, www e caminho: a chave do cadastro de fora. */
export function dominioDe(site) {
  const d = String(site || '').trim().toLowerCase()
    .replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#:\s]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && d.length <= 100 ? d : null;
}

/** "(37) 99956-4071" a partir de 10 ou 11 dígitos (sem o 55). */
export function formatarTelefoneBr(d) {
  return d.length === 11
    ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
    : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
}

/** BR: 10 ou 11 dígitos (aceita +55). Devolve o texto formatado ou null. */
export function telefoneBr(valor) {
  let d = soDigitos(valor);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? formatarTelefoneBr(d) : null;
}

/** Fora do Brasil: "+DDI número", de 8 a 15 dígitos. "+1 5085550142". */
export function telefoneIntl(valor, ddi) {
  const d = soDigitos(valor);
  if (d.length < 8 || d.length > 15) return null;
  const cod = soDigitos(ddi);
  if (cod && d.startsWith(cod) && d.length > cod.length + 5) return `+${cod} ${d.slice(cod.length)}`;
  return `+${d}`;
}

/** Os dígitos do telefone como o lead costuma gravar (sem o 55 do Brasil). */
export function digitosDoTelefone(t) {
  const s = String(t || '');
  const d = soDigitos(s);
  if (s.trim().startsWith('+')) return d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  return d.length > 11 && d.startsWith('55') ? d.slice(2) : d;
}

/* ==========================================================================
   NOTA INTERNA (seção 9.3)
   ========================================================================== */

const pontos = (lista, chave) => (lista.find((x) => x[0] === chave) || [])[2] || 0;

export function calcularNota({ pessoas, faturamento, momento, decisao = [], email, socios = [] }) {
  const porte = pontos(PESSOAS, pessoas) + pontos(FATURAMENTO, faturamento);
  const mom = pontos(MOMENTO, momento);
  const dec = decisao.includes('eu') ? 20
    : decisao.some((x) => ['financeiro', 'consultor', 'outra'].includes(x)) ? 10 : 15;
  const ativos = socios.filter((s) => s.ativo);
  const eng = (email ? 5 : 0) + (ativos.length && ativos.every((s) => s.telefone) ? 5 : 0);
  const total = porte + mom + dec + eng;
  const [faixa, , nomeFaixa] = FAIXAS.find(([, min]) => total >= min);
  return {
    total, faixa, nomeFaixa,
    partes: { porte: [porte, 40], momento: [mom, 30], decisao: [dec, 20], engajamento: [eng, 10] }
  };
}

/* ==========================================================================
   VALIDAÇÃO — confere o envio, sem gravar e sem consultar nada.
   A consulta do CNPJ e os sócios da Receita entram depois (montarCadastro).
   ========================================================================== */

/**
 * @returns { erro, campo } ou { dados }
 *   dados = { pessoas, faturamento, momento, decisao[], nome, cargo, whatsapp,
 *             whatsappIntl, email, exterior, tipo ('PJ'|'PF'|'EX'), documento,
 *             pais, paisNome, dominio, empresaInformada, corrigiuRazao,
 *             sociosInformados[], origem{} }
 */
export function validarFale(corpo) {
  const c = corpo && typeof corpo === 'object' ? corpo : {};

  if (!PESSOAS.some((x) => x[0] === c.pessoas)) return { erro: 'Escolha quantas pessoas trabalham na empresa.', campo: 'pessoas' };
  if (!FATURAMENTO.some((x) => x[0] === c.faturamento)) return { erro: 'Escolha o faturamento médio mensal.', campo: 'faturamento' };
  if (!MOMENTO.some((x) => x[0] === c.momento)) return { erro: 'Escolha o seu momento.', campo: 'momento' };

  const marcadas = Array.isArray(c.decisao) ? [...new Set(c.decisao)] : [];
  if (!marcadas.length || marcadas.some((v) => !DECISAO.some((x) => x[0] === v))) {
    return { erro: 'Marque quem participa da decisão.', campo: 'decisao' };
  }
  if (marcadas.includes(DECISAO_EXCLUSIVA) && marcadas.length > 1) {
    return { erro: '"Somente eu" não combina com as outras opções.', campo: 'decisao' };
  }
  const decisao = DECISAO.map((x) => x[0]).filter((k) => marcadas.includes(k));

  const nome = texto(c.nome, 80);
  if (nome.length < 2) return { erro: 'Informe o seu nome.', campo: 'nome' };
  if (!CARGOS.some((x) => x[0] === c.cargo)) return { erro: 'Selecione o seu cargo.', campo: 'cargo' };

  const exterior = c.exterior === true;
  let pais = 'BR', paisNome = 'Brasil', ddi = '+55';
  if (exterior) {
    const p = PAISES.find((x) => x[0] === c.pais);
    if (!p) return { erro: 'Selecione o país.', campo: 'pais' };
    [pais, paisNome, ddi] = p;
  }

  const whatsapp = exterior ? telefoneIntl(c.whatsapp, ddi) : telefoneBr(c.whatsapp);
  if (!whatsapp) {
    return exterior
      ? { erro: 'Informe o WhatsApp com o código do país.', campo: 'whatsapp' }
      : { erro: 'Informe um WhatsApp com DDD, por exemplo (37) 99999-9999.', campo: 'whatsapp' };
  }

  const email = texto(c.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { erro: 'Confira o e-mail, ou deixe em branco.', campo: 'email' };

  let tipo, documento = null, dominio = null;
  const empresaInformada = texto(c.empresa, 120);
  if (exterior) {
    tipo = 'EX';
    dominio = dominioDe(c.site);
    if (!dominio) return { erro: 'Informe o site da empresa, por exemplo www.suaempresa.com.', campo: 'site' };
    if (empresaInformada.length < 2) return { erro: 'Informe o nome da empresa.', campo: 'empresa' };
  } else {
    documento = limparDocumento(c.documento);
    tipo = tipoDocumento(documento);
    if (!tipo) return { erro: 'Informe um CNPJ ou CPF válido.', campo: 'documento' };
  }

  const sociosInformados = (Array.isArray(c.socios) ? c.socios : []).slice(0, 30).map((s) => ({
    nome: texto(s?.nome, 120),
    telefone: texto(s?.telefone, 25),
    origem: s?.origem === 'receita' ? 'receita' : 'cliente',
    ativo: s?.ativo !== false
  })).filter((s) => s.nome.length >= 2);

  if (c.lgpd !== true) return { erro: 'É preciso autorizar para enviar.', campo: 'lgpd' };

  const o = c.origem && typeof c.origem === 'object' ? c.origem : {};
  const origem = {
    utm_source: texto(o.utm_source, 60) || null,
    utm_medium: texto(o.utm_medium, 60) || null,
    utm_campaign: texto(o.utm_campaign, 80) || null,
    pagina: texto(o.pagina, 20) || null,
    desafio_bio: Object.prototype.hasOwnProperty.call(DESAFIOS_BIO, o.desafio_bio) ? o.desafio_bio : null
  };

  return {
    dados: {
      pessoas: c.pessoas, faturamento: c.faturamento, momento: c.momento, decisao,
      nome, cargo: c.cargo, whatsapp, whatsappIntl: exterior, email: email || null,
      exterior, tipo, documento, pais, paisNome, ddi, dominio,
      empresaInformada: empresaInformada || null,
      corrigiuRazao: c.corrigiu_razao === true,
      sociosInformados, origem
    }
  };
}

/* ==========================================================================
   SÓCIOS (seção 5)
   ========================================================================== */

/**
 * A lista final. Os sócios "da Receita" só valem se estiverem no quadro
 * (QSA) consultado PELO SERVIDOR; o resto é "cliente". Quem preencheu entra
 * como "Você" se o cargo for Sócio: marcando a linha do QSA com o mesmo
 * nome, ou numa linha própria, com o WhatsApp já informado.
 */
export function montarSocios(d, qsa = []) {
  const telefoneDoSocio = (t) => (t ? (d.exterior ? telefoneIntl(t, '') : telefoneBr(t)) : null);
  const informados = d.sociosInformados;
  const lista = [];

  for (const nomeQsa of qsa) {
    const igual = informados.find((s) => s.origem === 'receita' && normal(s.nome) === normal(nomeProprio(nomeQsa)));
    lista.push({
      nome: nomeProprio(nomeQsa),
      telefone: telefoneDoSocio(igual?.telefone),
      origem: 'receita',
      ativo: igual ? igual.ativo : true,
      voce: false
    });
  }
  for (const s of informados) {
    if (s.origem === 'receita' && lista.some((x) => x.origem === 'receita' && normal(x.nome) === normal(s.nome))) continue;
    if (normal(s.nome) === normal(d.nome) && d.cargo === CARGO_SOCIO) continue;   // é o "Você", entra abaixo
    lista.push({ nome: s.nome, telefone: telefoneDoSocio(s.telefone), origem: 'cliente', ativo: s.ativo, voce: false });
  }

  if (d.cargo === CARGO_SOCIO) {
    const doQsa = lista.find((x) => x.origem === 'receita' && mesmoNome(d.nome, x.nome));
    if (doQsa) {
      Object.assign(doQsa, { voce: true, ativo: true, telefone: d.whatsapp });
    } else {
      lista.unshift({ nome: d.nome, telefone: d.whatsapp, origem: 'voce', ativo: true, voce: true });
    }
  }
  return lista;
}

/* ==========================================================================
   TEXTOS PARA O CRM (observações e relógio da ficha)
   ========================================================================== */

export function linhasDoCadastro(c) {
  const fat = rotuloDe.faturamento(c.faturamento, c.exterior);
  const linhas = [
    `Quem preencheu: ${c.nome} (${rotuloDe.cargo(c.cargo)})`,
    `WhatsApp: ${c.whatsapp}${c.email ? ` · E-mail: ${c.email}` : ''}`,
    c.tipo === 'EX' ? `Empresa fora do Brasil: ${c.paisNome} · site ${c.dominio}` : null,
    `Pessoas na empresa: ${rotuloDe.pessoas(c.pessoas)}`,
    `Faturamento médio mensal: ${fat}${c.exterior ? ' (em dólar)' : ''}`,
    `Momento: ${rotuloDe.momento(c.momento)}`,
    `Quem participa da decisão: ${c.decisao.map(rotuloDe.decisao).join(', ')}`,
    `Sócios: ${c.socios.filter((s) => s.ativo).map((s) => s.nome + (s.voce ? ' (quem preencheu)' : '')).join(', ') || '—'}`,
    c.socios.some((s) => !s.ativo) ? `Removidos pelo cliente: ${c.socios.filter((s) => !s.ativo).map((s) => s.nome).join(', ')}` : null,
    `Nota interna: ${c.nota.total} (${c.nota.faixa} · ${c.nota.nomeFaixa})`,
    c.origem?.desafio_bio ? `Desafio escolhido na BIO: ${c.origem.desafio_bio} (${DESAFIOS_BIO[c.origem.desafio_bio]})` : null
  ];
  return linhas.filter(Boolean);
}

export function observacoesDoLead(c, quando) {
  return [`Fale com a Formatar (${quando})`, ...linhasDoCadastro(c)].join('\n');
}

/** As listas como a página precisa. */
export function opcoesParaPagina() {
  return {
    pessoas: PESSOAS.map(([v, t]) => [v, t]),
    faturamento: FATURAMENTO.map(([v, br, , us]) => [v, br, us]),
    momento: MOMENTO.map(([v, t]) => [v, t]),
    decisao: DECISAO.map(([v, t]) => [v, t]),
    decisaoExclusiva: DECISAO_EXCLUSIVA,
    cargos: CARGOS,
    cargoSocio: CARGO_SOCIO,
    paises: PAISES,
    desafiosBio: Object.keys(DESAFIOS_BIO),
    lgpd: TEXTO_LGPD
  };
}

/** SHA-256 em hexadecimal (IP com sal, token de correção). */
export async function sha256(textoEntrada) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(textoEntrada)));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function tokenAleatorio() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
