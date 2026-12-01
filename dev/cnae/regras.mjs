/**
 * Planilha → regras (2.47.0). A PLANILHA É A FONTE ÚNICA da classificação
 * Segmento / Ramo / Categoria (decisão de 26/11/2026). Ninguém edita
 * functions/api/_lib/classificacao-cnae.js à mão: ele sai daqui.
 *
 *   lerPlanilhaCnae(caminho)  → { linhas, listas, natureza }
 *   montarTabela(dados)       → { tabela, erros, corrigidas }
 *   gerarModulo(...)          → o texto do classificacao-cnae.js
 *
 * Regras da leitura (aba "Tabela CNAE"):
 *   - valem as colunas "Segmento/Ramo/Categoria correto(a)" quando preenchidas;
 *     senão, as colunas Segmento/Ramo/Categoria;
 *   - "(deixar vazio)" numa coluna de correção apaga o campo;
 *   - linha corrigida pelo comercial = revisada por gente → confiança ALTA
 *     (para confirmar uma linha como está, repita os valores nas colunas de
 *     correção);
 *   - linha não corrigida: a confiança vem da coluna Situação
 *     ("confiança alta/média/baixa"); "Não classificado" = sem confiança;
 *   - todo nome tem de existir na aba Listas; as Listas não podem mudar
 *     (estrutura imutável) sem `aceitarListas`.
 * Aba "Natureza jurídica": código, nome e tratamento (ONG / ONG provável /
 * Não é ONG). Sem a aba, vale o que o módulo atual já tem.
 */
import { lerXlsx } from './xlsx.mjs';

export const VAZIO = '(deixar vazio)';
export const TRATAMENTOS = ['ONG', 'ONG provável', 'Não é ONG'];

const limpo = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const codigoDaSubclasse = (v) => limpo(v).replace(/\D/g, '');

function porCabecalho(linhas, nomes) {
  const cab = (linhas[0] || []).map(limpo);
  const idx = {};
  for (const [chave, titulo] of Object.entries(nomes)) {
    const i = cab.findIndex((c) => c.toLowerCase() === titulo.toLowerCase());
    if (i < 0) throw new Error(`Coluna "${titulo}" não encontrada (aba alterada?).`);
    idx[chave] = i;
  }
  return idx;
}

export function lerPlanilhaCnae(caminho) {
  const abas = lerXlsx(caminho);
  const tab = abas['Tabela CNAE'];
  if (!tab) throw new Error('A planilha não tem a aba "Tabela CNAE".');
  const c = porCabecalho(tab, {
    subclasse: 'Subclasse', descricao: 'Descrição da atividade', segmento: 'Segmento', ramo: 'Ramo', categoria: 'Categoria',
    situacao: 'Situação', origem: 'De onde veio', segmentoCorreto: 'Segmento correto', ramoCorreto: 'Ramo correto',
    categoriaCorreta: 'Categoria correta', observacao: 'Observação do comercial'
  });
  const linhas = tab.slice(1).map((l, i) => ({
    linha: i + 2,
    codigo: codigoDaSubclasse(l[c.subclasse]),
    descricao: limpo(l[c.descricao]),
    segmento: limpo(l[c.segmento]), ramo: limpo(l[c.ramo]), categoria: limpo(l[c.categoria]),
    situacao: limpo(l[c.situacao]), origem: limpo(l[c.origem]),
    segmentoCorreto: limpo(l[c.segmentoCorreto]), ramoCorreto: limpo(l[c.ramoCorreto]),
    categoriaCorreta: limpo(l[c.categoriaCorreta]), observacao: limpo(l[c.observacao])
  })).filter((l) => l.codigo);

  const lst = abas.Listas;
  if (!lst) throw new Error('A planilha não tem a aba "Listas".');
  const coluna = (iNome, iNid) => lst.slice(1)
    .map((l) => [Number(limpo(l[iNid])), limpo(l[iNome])])
    .filter(([nid, nome]) => nome && nome !== VAZIO && Number.isFinite(nid) && nid > 0);
  const listas = { segmentos: coluna(0, 1), ramos: coluna(3, 4), categorias: coluna(6, 7) };

  let natureza = null;
  const nat = abas['Natureza jurídica'];
  if (nat) {
    const n = porCabecalho(nat, { codigo: 'Código', nome: 'Natureza jurídica', tratamento: 'Tratamento' });
    natureza = nat.slice(1).map((l, i) => ({
      linha: i + 2, codigo: limpo(l[n.codigo]).replace(/\D/g, ''), nome: limpo(l[n.nome]), tratamento: limpo(l[n.tratamento])
    })).filter((x) => x.codigo);
  }
  return { linhas, listas, natureza };
}

/** Confiança da coluna Situação (o texto que a planilha gera). */
export function confiancaDaSituacao(situacao) {
  const s = situacao.toLowerCase();
  if (/n[aã]o classificad/.test(s)) return '';
  if (/baixa/.test(s)) return 'B';
  if (/m[eé]dia/.test(s)) return 'M';
  if (/alta/.test(s)) return 'A';
  return 'M';
}

const mesmaLista = (a, b) => a.length === b.length && a.every(([nid, nome], i) => b[i] && b[i][0] === nid && b[i][1] === nome);
const ordenada = (l) => [...l].sort((x, y) => x[0] - y[0]);

/**
 * @param dados        o que lerPlanilhaCnae devolveu
 * @param oficiais     os códigos oficiais (1332) — todos têm de estar, uma vez
 * @param listasAtuais { segmentos, ramos, categorias } do módulo atual
 * @param opcoes       { aceitarListas, exigirTodos }
 */
export function montarTabela(dados, { oficiais = null, listasAtuais = null, aceitarListas = false, exigirTodos = true } = {}) {
  const erros = [];
  const { linhas, listas } = dados;

  if (listasAtuais && !aceitarListas) {
    for (const k of ['segmentos', 'ramos', 'categorias']) {
      if (!mesmaLista(ordenada(listas[k]), ordenada(listasAtuais[k]))) {
        erros.push(`A aba Listas mudou em ${k} (nome ou NID). A estrutura é imutável: desfaça a mudança, ou combine com o Jair e rode com --aceitar-listas.`);
      }
    }
  }
  const nomes = {
    segmento: new Set(listas.segmentos.map((x) => x[1])),
    ramo: new Set(listas.ramos.map((x) => x[1])),
    categoria: new Set(listas.categorias.map((x) => x[1]))
  };

  const tabela = {};
  const corrigidas = [];
  for (const l of linhas) {
    if (tabela[l.codigo]) { erros.push(`Linha ${l.linha}: subclasse ${l.codigo} repetida.`); continue; }
    if (oficiais && !oficiais.has(l.codigo)) { erros.push(`Linha ${l.linha}: ${l.codigo} não é uma subclasse oficial do CNAE.`); continue; }
    const corrigida = !!(l.segmentoCorreto || l.ramoCorreto || l.categoriaCorreta);
    const valor = (correto, atual) => (correto ? (correto === VAZIO ? '' : correto) : atual);
    const segmento = valor(l.segmentoCorreto, l.segmento);
    const ramo = valor(l.ramoCorreto, l.ramo);
    const categoria = valor(l.categoriaCorreta, l.categoria);
    for (const [campo, v] of [['segmento', segmento], ['ramo', ramo], ['categoria', categoria]]) {
      if (v && !nomes[campo].has(v)) erros.push(`Linha ${l.linha} (${l.codigo}): ${campo} "${v}" não existe na aba Listas.`);
    }
    let conf;
    let origem;
    if (corrigida) {
      conf = segmento || ramo || categoria ? 'A' : '';
      origem = `Revisado pelo comercial${l.observacao ? `: ${l.observacao}` : ''}`;
      corrigidas.push(l.codigo);
    } else {
      conf = segmento || ramo || categoria ? confiancaDaSituacao(l.situacao) : '';
      origem = l.origem;
    }
    tabela[l.codigo] = [segmento, ramo, categoria, conf, origem];
  }
  if (exigirTodos && oficiais) {
    const faltam = [...oficiais].filter((c) => !tabela[c]);
    if (faltam.length) erros.push(`Faltam ${faltam.length} subclasses oficiais na planilha (ex.: ${faltam.slice(0, 5).join(', ')}).`);
  }

  let natureza = null;
  if (dados.natureza) {
    natureza = { ONG: [], 'ONG provável': [], 'Não é ONG': [], nomes: {} };
    for (const n of dados.natureza) {
      if (!/^\d{4}$/.test(n.codigo)) { erros.push(`Natureza jurídica, linha ${n.linha}: código "${n.codigo}" inválido.`); continue; }
      if (!TRATAMENTOS.includes(n.tratamento)) { erros.push(`Natureza jurídica, linha ${n.linha}: tratamento "${n.tratamento}" (use ${TRATAMENTOS.join(' / ')}).`); continue; }
      natureza[n.tratamento].push(n.codigo);
      natureza.nomes[n.codigo] = n.nome;
    }
  }
  return { tabela, erros, corrigidas, natureza };
}

const js = (v) => JSON.stringify(v);

/** O texto do módulo gerado. Determinístico: a mesma planilha dá o mesmo arquivo. */
export function gerarModulo({ tabela, listas, natureza }) {
  const linhasTabela = Object.keys(tabela).sort().map((k) => `  ${js(k)}: ${js(tabela[k])}`).join(',\n');
  const lista = (l) => `[\n${l.map(([nid, nome]) => `  [${nid}, ${js(nome)}]`).join(',\n')}\n]`;
  const nomesNat = Object.keys(natureza.nomes).sort().map((k) => `  ${js(k)}: ${js(natureza.nomes[k])}`).join(',\n');
  return `/**
 * _lib/classificacao-cnae.js — GERADO. NÃO EDITAR À MÃO.
 *
 * Gerado por dev/cnae/gerar-regras.mjs a partir de dev/cnae/Tabela-CNAE-Formatar.xlsx.
 * A planilha é a fonte única da classificação Segmento / Ramo / Categoria
 * (decisão de 26/11/2026). Para mudar qualquer coisa: corrigir a planilha
 * (colunas laranja da aba Tabela CNAE, ou a aba Natureza jurídica) e rodar
 *   node dev/cnae/gerar-regras.mjs
 * A prova dev/prova/cnae-planilha.mjs falha se este arquivo não for
 * exatamente o que a planilha gera.
 *
 * O motor que usa estes dados é _lib/classificar-empresa.js.
 */

export const SEGMENTOS = ${lista(listas.segmentos)};

export const RAMOS = ${lista(listas.ramos)};

export const CATEGORIAS = ${lista(listas.categorias)};

/** Natureza jurídica (código de 4 dígitos da Receita). */
export const NATUREZA_ONG = ${js([...natureza.ONG].sort())};
export const NATUREZA_ONG_PROVAVEL = ${js([...natureza['ONG provável']].sort())};
export const NATUREZA_NAO_ONG = ${js([...natureza['Não é ONG']].sort())};
export const NATUREZA_NOMES = {
${nomesNat}
};

/**
 * Subclasse do CNAE (7 dígitos) → [segmento, ramo, categoria, confiança, de onde veio].
 * Confiança: 'A' alta, 'M' média, 'B' baixa, '' não classificado. Campo '' = vazio.
 */
export const TABELA = {
${linhasTabela}
};
`;
}
