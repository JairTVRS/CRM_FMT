/**
 * _lib/classificar-empresa.js — o MOTOR da classificação Segmento / Ramo /
 * Categoria (Fale com a Formatar, 2.47.0).
 *
 * Os DADOS (a tabela de cada subclasse do CNAE, as listas e a natureza
 * jurídica) vêm de _lib/classificacao-cnae.js, que é GERADO a partir da
 * planilha dev/cnae/Tabela-CNAE-Formatar.xlsx — a fonte única (decisão de
 * 26/11/2026). Aqui fica só a lógica, que não muda com a revisão do comercial:
 *
 *   1. Natureza jurídica de ONG (aba "Natureza jurídica"): ONG → ONG/ONG/ONG,
 *      confiança alta se a atividade for social (divisões 94, 87, 88, 85),
 *      senão média; "ONG provável" → média.
 *   2. Senão, a linha da subclasse na tabela.
 *   3. A natureza corrige a atividade: atividade de ONG com natureza do grupo
 *      3 fora das listas de ONG (cartório, condomínio, partido...) → Serviços,
 *      sem ramo e categoria, revisão manual; com natureza de empresa ou de
 *      órgão público → revisão manual; órgão público → no máximo média.
 *   4. confirmado_auto só com os três campos E confiança alta.
 */

import {
  SEGMENTOS, RAMOS, CATEGORIAS, TABELA, NATUREZA_ONG, NATUREZA_ONG_PROVAVEL, NATUREZA_NAO_ONG, NATUREZA_NOMES
} from './classificacao-cnae.js';

export { SEGMENTOS, RAMOS, CATEGORIAS, TABELA, NATUREZA_ONG, NATUREZA_ONG_PROVAVEL, NATUREZA_NAO_ONG, NATUREZA_NOMES };

const nidDe = (lista, nome) => (lista.find((x) => x[1] === nome) || [null])[0];
export const nidSegmento = (nome) => nidDe(SEGMENTOS, nome);
export const nidRamo = (nome) => nidDe(RAMOS, nome);
export const nidCategoria = (nome) => nidDe(CATEGORIAS, nome);

export const STATUS = {
  confirmado_auto: 'Confirmado automaticamente',
  sugerido: 'Sugerido: revisar',
  sugerido_ia: 'Sugerido pela IA',
  nao_classificado: 'Não classificado',
  confirmado: 'Confirmado pelo CX'
};

export const CONFIANCA = { A: 'alta', M: 'media', B: 'baixa' };

/** Divisões do CNAE de atividade social (confirmam a ONG pela natureza). */
const DIVISOES_SOCIAIS = ['94', '87', '88', '85'];

/** Reconhecimento da natureza pelo NOME (quando a fonte não traz o código). */
const NATUREZA_POR_TEXTO = [
  [/associa[cç][aã]o privada/i, '3999'], [/funda[cç][aã]o privada/i, '3069'],
  [/organiza[cç][aã]o social/i, '3301'], [/organiza[cç][aã]o religiosa/i, '3220'],
  [/servi[cç]o social aut[oô]nomo/i, '3077'], [/sindical/i, '3131'],
  [/servi[cç]o notarial|cart[oó]rio/i, '3034'], [/condom[ií]nio/i, '3085'],
  [/partido pol[ií]tico/i, '3255'], [/media[cç][aã]o e arbitragem/i, '3115'], [/fundo privado/i, '3247']
];

/** O código de 4 dígitos da natureza: do código, do texto "206-2 - ..." ou do nome. */
export function codigoNatureza(codigo, texto) {
  const c = String(codigo || '').replace(/\D/g, '');
  if (c.length === 4) return c;
  const m = String(texto || '').match(/^\s*(\d{3})-?(\d)\b/);
  if (m) return m[1] + m[2];
  const t = NATUREZA_POR_TEXTO.find(([re]) => re.test(String(texto || '')));
  return t ? t[1] : null;
}

/** "1091-1/02", "1091102" ou 1091102 → "1091102". */
export function codigoCnae(valor) {
  return String(valor ?? '').replace(/\D/g, '').slice(0, 7);
}

/** "1091102" → "1091-1/02". */
export function formatarCnae(valor) {
  const c = codigoCnae(valor);
  return c.length === 7 ? `${c.slice(0, 4)}-${c[4]}/${c.slice(5)}` : c;
}

function resultado({ segmento, ramo, categoria, conf, origem, notas = [] }) {
  const preenchidos = [segmento, ramo, categoria].filter(Boolean).length;
  const status = preenchidos === 3 && conf === 'A' ? 'confirmado_auto' : preenchidos ? 'sugerido' : 'nao_classificado';
  return {
    segmento: segmento || null, ramo: ramo || null, categoria: categoria || null,
    status, confianca: preenchidos && conf ? CONFIANCA[conf] : null,
    revisaoManual: preenchidos ? conf === 'B' || !segmento : true,
    origem: origem || '',
    regras: { fonte: 'planilha', origem: origem || '' },
    notas: [origem, ...notas].filter(Boolean)
  };
}

/**
 * @param {object} p  { cnae, naturezaCodigo, naturezaTexto }
 * @returns {{ segmento, ramo, categoria, status, confianca, revisaoManual, origem, regras, notas }}
 */
export function classificarCnae({ cnae, naturezaCodigo, naturezaTexto } = {}) {
  const codigo = codigoCnae(cnae);
  const nat = codigoNatureza(naturezaCodigo, naturezaTexto);

  if (nat && (NATUREZA_ONG.includes(nat) || NATUREZA_ONG_PROVAVEL.includes(nat))) {
    const forte = NATUREZA_ONG.includes(nat);
    const social = !codigo || DIVISOES_SOCIAIS.includes(codigo.slice(0, 2));
    const nome = NATUREZA_NOMES[nat] || nat;
    return resultado({
      segmento: 'ONG', ramo: 'ONG', categoria: 'ONG', conf: forte && social ? 'A' : 'M',
      origem: `Natureza jurídica ${nat} (${nome})`,
      notas: [forte ? (social ? 'Entidade sem fins lucrativos com atividade social' : 'Entidade sem fins lucrativos; a atividade não é tipicamente social: confirmar')
        : 'Natureza provavelmente de ONG: confirmar']
    });
  }

  const linha = codigo ? TABELA[codigo] : null;
  if (!linha) {
    return resultado({ conf: '', origem: codigo ? `CNAE ${formatarCnae(codigo)} fora da tabela (versão nova do CNAE?)` : '' });
  }

  let [segmento, ramo, categoria, conf, origem] = linha;
  const notas = [];
  if (segmento === 'ONG' && nat) {
    if (nat.startsWith('3')) {
      segmento = 'SERVIÇOS'; ramo = ''; categoria = ''; conf = 'B';
      notas.push(`Natureza ${nat} é sem fins lucrativos, mas não é ONG: revisar`);
    } else {
      conf = 'B';
      notas.push(`Atividade associativa com natureza ${nat} (empresa ou órgão público): revisar`);
    }
  } else if (nat && nat.startsWith('1') && conf === 'A') {
    conf = 'M';
    notas.push(`Natureza ${nat}: órgão da administração pública`);
  }
  return resultado({ segmento, ramo, categoria, conf, origem, notas });
}
