/**
 * Planilha de revisão da tabela CNAE → Segmento / Ramo / Categoria (2.47.0).
 *
 *   node dev/cnae/planilha.mjs              gera dev/cnae/Tabela-CNAE-Formatar.xlsx
 *   node dev/cnae/planilha.mjs --baixar     antes, baixa a lista oficial do IBGE
 *   node dev/cnae/planilha.mjs --congelar [arquivo]  guarda o resultado de HOJE
 *   node dev/cnae/planilha.mjs --listar 01-09   uma linha por subclasse, para revisão
 *
 * A planilha é a FONTE ÚNICA da classificação: as correções voltam por
 * `node dev/cnae/gerar-regras.mjs`, que gera functions/api/_lib/classificacao-cnae.js
 * e depois chama esta rotina para devolver a planilha limpa.
 *
 * A lista oficial (CNAE 2.3, subclasses, API de serviços do IBGE) fica em
 * dev/cnae/cnae-subclasses.json, já enxuta: a geração não depende da rede.
 * O "antes" da aba Alterações fica em dev/cnae/classificacao-anterior.json.
 *
 * Estrutura da planilha (as quatro primeiras abas são as originais, com as
 * mesmas colunas): Tabela CNAE · Como revisar · Resumo · Listas ·
 * Natureza jurídica · Alterações · Revisão manual · Sem enquadramento.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gravarXlsx } from './xlsx.mjs';
import { VAZIO, TRATAMENTOS } from './regras.mjs';
import {
  classificarCnae, formatarCnae, SEGMENTOS, RAMOS, CATEGORIAS, STATUS, TABELA,
  NATUREZA_ONG, NATUREZA_ONG_PROVAVEL, NATUREZA_NAO_ONG, NATUREZA_NOMES
} from '../../functions/api/_lib/classificar-empresa.js';

const AQUI = fileURLToPath(new URL('.', import.meta.url));
const LISTA = `${AQUI}cnae-subclasses.json`;
const ANTERIOR = `${AQUI}classificacao-anterior.json`;
const SAIDA = `${AQUI}Tabela-CNAE-Formatar.xlsx`;
const URL_IBGE = 'https://servicodados.ibge.gov.br/api/v2/cnae/subclasses';

if (process.argv.includes('--baixar')) {
  const r = await fetch(URL_IBGE, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`IBGE respondeu ${r.status}`);
  const bruto = await r.json();
  if (!Array.isArray(bruto)) throw new Error('Resposta do IBGE fora do formato esperado.');
  const enxuta = bruto
    .filter((s) => /^\d{7}$/.test(String(s?.id || '')))
    .map((s) => ({
      id: String(s.id),
      descricao: String(s.descricao || ''),
      classe: String(s.classe?.descricao || ''),
      grupo: String(s.classe?.grupo?.descricao || ''),
      divisao: String(s.classe?.grupo?.divisao?.descricao || ''),
      secao: String(s.classe?.grupo?.divisao?.secao?.id || ''),
      secaoDescricao: String(s.classe?.grupo?.divisao?.secao?.descricao || '')
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(LISTA, JSON.stringify(enxuta, null, 0));
  console.log(`Baixadas ${enxuta.length} subclasses do IBGE.`);
}

if (!existsSync(LISTA)) {
  console.log('Falta a lista oficial. Rode: node dev/cnae/planilha.mjs --baixar');
  process.exit(1);
}

const subclasses = JSON.parse(readFileSync(LISTA, 'utf8'));

if (process.argv.includes('--congelar')) {
  const foto = {};
  for (const s of subclasses) {
    const c = classificarCnae({ cnae: s.id });
    foto[s.id] = { segmento: c.segmento, ramo: c.ramo, categoria: c.categoria, status: c.status, confianca: c.confianca || null };
  }
  const destino = process.argv[process.argv.indexOf('--congelar') + 1] || ANTERIOR;
  writeFileSync(destino, JSON.stringify(foto));
  console.log(`Congeladas ${Object.keys(foto).length} classificações em ${destino}`);
  process.exit(0);
}

if (process.argv.includes('--listar')) {
  const faixa = process.argv[process.argv.indexOf('--listar') + 1] || '01-99';
  const [de, ate] = faixa.split('-').map(Number);
  let divisao = null;
  for (const s of subclasses) {
    const d = Number(s.id.slice(0, 2));
    if (d < de || d > (ate || de)) continue;
    if (s.id.slice(0, 2) !== divisao) { divisao = s.id.slice(0, 2); console.log(`## ${divisao} ${s.divisao}`); }
    const c = classificarCnae({ cnae: s.id });
    const conf = c.confianca ? ` ${c.confianca[0].toUpperCase()}` : '';
    console.log(`${s.id} ${s.descricao.slice(0, 72)} | ${c.segmento || '-'} / ${c.ramo || '-'} / ${c.categoria || '-'}${conf}`);
  }
  process.exit(0);
}

/* ==========================================================================
   GERAÇÃO
   ========================================================================== */

const antes = existsSync(ANTERIOR) ? JSON.parse(readFileSync(ANTERIOR, 'utf8')) : {};
// Quantos leads reais têm cada CNAE (dev/cnae/leads-distribuicao.mjs): só a contagem.
const PRIORIDADE = `${AQUI}prioridade-leads.json`;
const prioridade = existsSync(PRIORIDADE) ? JSON.parse(readFileSync(PRIORIDADE, 'utf8')) : null;
const capital = (s) => String(s || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(E|De|Da|Do|Dos|Das|Para|Com|Em|Ou|A|O|Os|As|No|Na|Nos|Nas)\b/g, (w) => w.toLowerCase());

function situacao(c) {
  if (c.status === 'confirmado_auto') return { v: 'Confirmado automaticamente (confiança alta)', s: 2 };
  if (c.status === 'nao_classificado') return { v: STATUS.nao_classificado, s: 4 };
  if (c.confianca === 'baixa') return { v: 'Revisão manual (confiança baixa)', s: 7 };
  if (c.confianca === 'media') return { v: 'Sugerido (confiança média): validar no CX', s: 3 };
  return { v: 'Sugerido (confiança alta): completar no CX', s: 3 };
}
const situacaoAntes = (a) => (a ? STATUS[a.status] || a.status : '—');
const deOndeVeio = (c) => c.notas.join(' · ');

const linhas = [];
const alteracoes = [];
const revisao = [];
const semEnquadramento = [];
const cont = {
  antes: { confirmado_auto: 0, sugerido: 0, nao_classificado: 0, segmento: 0, ramo: 0, categoria: 0, tres: 0 },
  depois: { confirmado_auto: 0, sugerido: 0, nao_classificado: 0, segmento: 0, ramo: 0, categoria: 0, tres: 0,
    alta: 0, media: 0, baixa: 0, revisao: 0 }
};
const porSegmento = { antes: new Map(), depois: new Map() };
const porRamo = { antes: new Map(), depois: new Map() };
const porCategoria = { antes: new Map(), depois: new Map() };
const somar = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
const ids = new Set();
const duplicados = [];

for (const s of subclasses) {
  if (ids.has(s.id)) duplicados.push(s.id);
  ids.add(s.id);
  const c = classificarCnae({ cnae: s.id });
  const a = antes[s.id] || null;

  const d = cont.depois;
  d[c.status]++;
  if (c.segmento) d.segmento++;
  if (c.ramo) d.ramo++;
  if (c.categoria) d.categoria++;
  if (c.segmento && c.ramo && c.categoria) d.tres++;
  if (c.confianca) d[c.confianca]++;
  if (c.revisaoManual) d.revisao++;
  somar(porSegmento.depois, c.segmento); somar(porRamo.depois, c.ramo); somar(porCategoria.depois, c.categoria);
  if (a) {
    const b = cont.antes;
    b[a.status]++;
    if (a.segmento) b.segmento++;
    if (a.ramo) b.ramo++;
    if (a.categoria) b.categoria++;
    if (a.segmento && a.ramo && a.categoria) b.tres++;
    somar(porSegmento.antes, a.segmento); somar(porRamo.antes, a.ramo); somar(porCategoria.antes, a.categoria);
  }

  const sit = situacao(c);
  const s5 = { v: '', s: 5 };
  linhas.push([
    s.secao, s.id.slice(0, 2), capital(s.divisao), formatarCnae(s.id), capital(s.descricao),
    c.segmento || '', c.ramo || '', c.categoria || '', sit, deOndeVeio(c), s5, s5, s5, s5
  ]);

  const mudou = a && (a.segmento !== c.segmento || a.ramo !== c.ramo || a.categoria !== c.categoria || a.status !== c.status);
  if (mudou) {
    const campos = [];
    if (a.segmento !== c.segmento) campos.push('Segmento');
    if (a.ramo !== c.ramo) campos.push('Ramo');
    if (a.categoria !== c.categoria) campos.push('Categoria');
    if (!campos.length) campos.push('Situação');
    alteracoes.push([
      formatarCnae(s.id), { v: capital(s.descricao), s: 6 }, campos.join(', '),
      a.segmento || '', a.ramo || '', a.categoria || '', situacaoAntes(a),
      c.segmento || '', c.ramo || '', c.categoria || '', sit,
      { v: c.notas.join(' · ') || justificativaPadrao(a, c), s: 6 }
    ]);
  }
  if (c.revisaoManual) {
    revisao.push([formatarCnae(s.id), { v: capital(s.descricao), s: 6 }, c.segmento || '', c.ramo || '', c.categoria || '',
      { v: c.notas.join(' · ') || (c.segmento ? 'Classificação ambígua' : 'Sem segmento'), s: 6 }]);
  }
  if (!c.ramo || !c.categoria) {
    const falta = !c.ramo && !c.categoria ? 'Ramo e Categoria' : !c.ramo ? 'Ramo' : 'Categoria';
    semEnquadramento.push([formatarCnae(s.id), { v: capital(s.descricao), s: 6 }, c.segmento || '', c.ramo || '', c.categoria || '',
      falta, { v: c.notas.join(' · '), s: 6 }]);
  }
}

/** Quando a mudança não tem nota própria, a razão vem do motor revisado. */
function justificativaPadrao(a, c) {
  if (a.status === 'confirmado_auto' && c.status !== 'confirmado_auto') return 'Confirmação automática agora exige confiança alta (não basta ter os três campos)';
  if (!a.segmento && c.segmento === 'INDÚSTRIA') return 'Produção agropecuária passa a ser Indústria (diretriz da revisão)';
  if (a.categoria && !c.categoria) return 'Categoria retirada: não há correspondência segura no cadastro';
  if (a.ramo && !c.ramo) return 'Ramo retirado: não há correspondência segura no cadastro';
  if (!a.categoria && c.categoria) return 'Categoria acrescentada: correspondência segura no cadastro';
  if (!a.ramo && c.ramo) return 'Ramo acrescentado: correspondência segura no cadastro';
  return 'Revisão da regra';
}

const total = subclasses.length;
const pct = (n) => `${Math.round((n / total) * 1000) / 10}%`;
const A = cont.antes, D = cont.depois;
const temAntes = Object.keys(antes).length > 0;
const linhaInd = (rotulo, a, d) => [rotulo, temAntes ? a : '—', d, temAntes && typeof a === 'number' ? d - a : '—',
  temAntes && typeof a === 'number' ? pct(a) : '—', pct(d)];

const resumo = [
  linhaInd('Subclasses (total)', total, total),
  linhaInd('Confirmadas automaticamente', A.confirmado_auto, D.confirmado_auto),
  linhaInd('Sugeridas (o CX valida)', A.sugerido, D.sugerido),
  linhaInd('Não classificadas', A.nao_classificado, D.nao_classificado),
  linhaInd('Conferência: confirmadas + sugeridas + não classificadas', A.confirmado_auto + A.sugerido + A.nao_classificado,
    D.confirmado_auto + D.sugerido + D.nao_classificado),
  linhaInd('Com Segmento', A.segmento, D.segmento),
  linhaInd('Com Ramo', A.ramo, D.ramo),
  linhaInd('Com Categoria', A.categoria, D.categoria),
  linhaInd('Com os três campos', A.tres, D.tres),
  ['Confiança alta', '—', D.alta, '—', '—', pct(D.alta)],
  ['Confiança média', '—', D.media, '—', '—', pct(D.media)],
  ['Confiança baixa', '—', D.baixa, '—', '—', pct(D.baixa)],
  ['Revisão manual obrigatória (baixa ou sem segmento)', '—', D.revisao, '—', '—', pct(D.revisao)],
  ['Classificações alteradas nesta revisão', '—', alteracoes.length, '—', '—', pct(alteracoes.length)],
  ['Códigos duplicados na lista oficial', '—', duplicados.length, '—', '—', '—'],
  ['', '', '', '', '', ''],
  ...SEGMENTOS.map(([, n]) => linhaInd(`Segmento ${n}`, porSegmento.antes.get(n) || 0, porSegmento.depois.get(n) || 0)),
  linhaInd('Sem segmento', total - A.segmento, total - D.segmento),
  ['', '', '', '', '', ''],
  ...[...RAMOS].sort((x, y) => x[1].localeCompare(y[1], 'pt')).map(([, n]) => linhaInd(`Ramo ${n}`, porRamo.antes.get(n) || 0, porRamo.depois.get(n) || 0)),
  ['', '', '', '', '', ''],
  ...[...CATEGORIAS].sort((x, y) => x[1].localeCompare(y[1], 'pt')).map(([, n]) => linhaInd(`Categoria ${n}`, porCategoria.antes.get(n) || 0, porCategoria.depois.get(n) || 0))
];

// Cada lista termina com "(deixar vazio)": é como o comercial apaga um campo
// pelas colunas de correção. Ela não tem NID e não entra no cadastro.
const listas = [];
const ordenar = (l) => [...l].sort((a, b) => a[1].localeCompare(b[1], 'pt'));
const comVazio = (l) => [...ordenar(l), ['', VAZIO]];
const seg = comVazio(SEGMENTOS), ram = comVazio(RAMOS), cat = comVazio(CATEGORIAS);
const maior = Math.max(seg.length, ram.length, cat.length);
for (let i = 0; i < maior; i++) {
  listas.push([
    seg[i] ? seg[i][1] : '', seg[i] ? seg[i][0] : '', '',
    ram[i] ? ram[i][1] : '', ram[i] ? ram[i][0] : '', '',
    cat[i] ? cat[i][1] : '', cat[i] ? cat[i][0] : ''
  ]);
}

const comoRevisar = [
  ['O que é', 'Para cada atividade do CNAE (subclasse oficial do IBGE, CNAE 2.3), o Segmento, o Ramo e a Categoria que o CRM sugere quando o cliente informa o CNPJ no Fale com a Formatar. Só aparecem nomes dos cadastros da Formatar (aba Listas); nada foi criado, renomeado ou excluído.'],
  ['Revisão de 26/11/2026', 'Todas as subclasses foram revistas, inclusive as que já eram confirmadas automaticamente. O antes e o depois de cada mudança, com a justificativa, estão na aba Alterações. A planilha anterior foi guardada como Tabela-CNAE-Formatar-original-2026-11-26.xlsx.'],
  ['Segmento', 'Produção agropecuária, extração mineral, fabricação e transformação: INDÚSTRIA. Comércio atacadista e varejista: VAREJO (representantes comerciais incluídos, com confiança média). Prestação de serviço: SERVIÇOS — inclusive manutenção e instalação de máquinas, apoio à agropecuária e à extração, manutenção de veículos e motos. ONG: pela atividade associativa e confirmada pela natureza jurídica.'],
  ['ONG e natureza jurídica', 'Associação privada (3999), fundação privada (3069) e organização social (3301) viram ONG; com atividade social, a confiança é alta. Religiosa, sindical, Sistema S, fundação estrangeira e comunidade indígena: ONG com confiança média. Cartório, condomínio, partido político, mediação/arbitragem e fundo privado NÃO são tratados como ONG. Esta planilha mostra só a atividade; a natureza entra no cadastro real.'],
  ['Confiança', 'Cada regra tem confiança ALTA (inequívoca), MÉDIA (provável: o CX valida) ou BAIXA (ambígua: revisão manual). A confiança da linha é a menor entre os campos preenchidos.'],
  ['Situação (cores)', `Verde "Confirmado automaticamente": os três campos com confiança alta — o CX não precisa revisar. Amarelo "Sugerido": confiança média, ou alta com algum campo vazio — o CX valida ou completa na Etapa 2. Vermelho "Revisão manual": confiança baixa. Cinza "${STATUS.nao_classificado}".`],
  ['Campos vazios', 'Quando não existe Ramo ou Categoria compatível no cadastro, o campo fica em branco de propósito (aba Sem enquadramento). Não se força preenchimento para aumentar o percentual automático. Ex.: software sob encomenda não é necessariamente ERP; aluguel de imóveis próprios (holding patrimonial) não é imobiliária.'],
  ['Categoria genérica', '"PRESTAÇÃO DE SERVIÇOS" (categoria genérica do cadastro) só é sugerida para prestadores claros sem categoria própria (manutenção, consultoria em gestão, limpeza, apoio administrativo, vigilância), sempre com confiança média.'],
  ['O que pedir ao comercial', 'Conferir primeiro as atividades da aba "Prioridade (leads)" (os CNAEs dos leads reais, do mais frequente para o menos), depois as linhas VERDES (entram sem revisão). Onde discordar, preencher as colunas laranja (lista suspensa) e, se quiser, a observação. Linha certa fica em branco.'],
  ['Como corrigir', `Coluna laranja preenchida vale no lugar da coluna original. Para APAGAR um campo, escolha "${VAZIO}". Para CONFIRMAR uma linha como está (ex.: um "Sugerido" que está certo), repita os mesmos valores nas colunas laranja. Toda linha corrigida pelo comercial passa a ter confiança alta. Não mexa nas outras colunas nem na aba Listas (o cadastro é fixo).`],
  ['A planilha é a fonte única', 'As regras do CRM (functions/api/_lib/classificacao-cnae.js) são GERADAS a partir desta planilha pelo comando "node dev/cnae/gerar-regras.mjs <planilha>". Ninguém edita as regras à mão. O comando confere a planilha (nomes, códigos, listas), arquiva a versão recebida em dev/cnae/revisoes/, grava as regras e devolve esta planilha limpa, com as correções incorporadas.'],
  ['Natureza jurídica', `A aba "Natureza jurídica" diz como cada natureza é tratada (${TRATAMENTOS.join(' / ')}). Também vale como fonte: mudar o tratamento lá e rodar o comando muda o CRM.`],
  ['Ramos sem pista no CNAE', 'Ecommerce e Importadora não têm atividade própria no CNAE (a loja virtual e a importadora são classificadas pelo produto); só aparecem pela escolha do CX ou pela IA. Categorias sem atividade correspondente segura: ECOMMERCE e ERP.'],
  ['Totais', `${total} subclasses · ${D.confirmado_auto} confirmadas automaticamente (${pct(D.confirmado_auto)}) · ${D.sugerido} sugeridas (${pct(D.sugerido)}) · ${D.nao_classificado} não classificadas · ${D.revisao} em revisão manual · ${alteracoes.length} alteradas nesta revisão.`],
  ['Regras', `${Object.keys(TABELA).length} linhas na tabela do CRM (uma por subclasse) e ${NATUREZA_ONG.length + NATUREZA_ONG_PROVAVEL.length + NATUREZA_NAO_ONG.length} naturezas jurídicas, geradas desta planilha.`],
  ['Fonte', `${URL_IBGE} (lista oficial do IBGE/CONCLA, CNAE 2.3).`]
];

gravarXlsx(SAIDA, [
  {
    nome: 'Tabela CNAE', filtro: true,
    colunas: [
      { titulo: 'Seção', largura: 7 }, { titulo: 'Divisão', largura: 8 }, { titulo: 'Descrição da divisão', largura: 34 },
      { titulo: 'Subclasse', largura: 11 }, { titulo: 'Descrição da atividade', largura: 60 },
      { titulo: 'Segmento', largura: 12 }, { titulo: 'Ramo', largura: 22 }, { titulo: 'Categoria', largura: 26 },
      { titulo: 'Situação', largura: 34 }, { titulo: 'De onde veio', largura: 60 },
      { titulo: 'Segmento correto', largura: 14 }, { titulo: 'Ramo correto', largura: 22 },
      { titulo: 'Categoria correta', largura: 26 }, { titulo: 'Observação do comercial', largura: 40 }
    ],
    linhas,
    validacoes: [
      { coluna: 'K', origem: `Listas!$A$2:$A$${seg.length + 1}` },
      { coluna: 'L', origem: `Listas!$D$2:$D$${ram.length + 1}` },
      { coluna: 'M', origem: `Listas!$G$2:$G$${cat.length + 1}` }
    ]
  },
  {
    nome: 'Como revisar',
    colunas: [{ titulo: 'Tema', largura: 26 }, { titulo: 'Explicação', largura: 120 }],
    linhas: comoRevisar.map(([a, b]) => [a, { v: b, s: 6 }])
  },
  {
    nome: 'Resumo',
    colunas: [{ titulo: 'Indicador', largura: 52 }, { titulo: 'Antes', largura: 10 }, { titulo: 'Depois', largura: 10 },
      { titulo: 'Diferença', largura: 11 }, { titulo: '% antes', largura: 10 }, { titulo: '% depois', largura: 10 }],
    linhas: resumo
  },
  {
    nome: 'Listas',
    colunas: [{ titulo: 'Segmento', largura: 14 }, { titulo: 'NID', largura: 6 }, { titulo: '', largura: 3 },
      { titulo: 'Ramo', largura: 24 }, { titulo: 'NID', largura: 6 }, { titulo: '', largura: 3 },
      { titulo: 'Categoria', largura: 38 }, { titulo: 'NID', largura: 6 }],
    linhas: listas
  },
  ...(prioridade ? [{
    nome: 'Prioridade (leads)', filtro: true,
    colunas: [{ titulo: 'Leads', largura: 8 }, { titulo: 'Subclasse', largura: 11 }, { titulo: 'Descrição da atividade', largura: 60 },
      { titulo: 'Segmento', largura: 12 }, { titulo: 'Ramo', largura: 22 }, { titulo: 'Categoria', largura: 26 },
      { titulo: 'Situação', largura: 34 }],
    linhas: Object.entries(prioridade.cnaes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([cod, n]) => {
      const c = classificarCnae({ cnae: cod });
      const s = subclasses.find((x) => x.id === cod);
      return [n, formatarCnae(cod), { v: capital(s?.descricao || ''), s: 6 }, c.segmento || '', c.ramo || '', c.categoria || '', situacao(c)];
    })
  }] : []),
  {
    nome: 'Natureza jurídica', filtro: true,
    colunas: [{ titulo: 'Código', largura: 9 }, { titulo: 'Natureza jurídica', largura: 60 },
      { titulo: 'Tratamento', largura: 16 }, { titulo: 'O que acontece', largura: 80 }],
    linhas: [
      ...NATUREZA_ONG.map((c) => [c, NATUREZA_NOMES[c] || '', { v: 'ONG', s: 5 },
        { v: 'ONG / ONG / ONG. Confiança alta se a atividade for social (divisões 94, 87, 88, 85); senão média.', s: 6 }]),
      ...NATUREZA_ONG_PROVAVEL.map((c) => [c, NATUREZA_NOMES[c] || '', { v: 'ONG provável', s: 5 },
        { v: 'ONG / ONG / ONG com confiança média: o CX confirma.', s: 6 }]),
      ...NATUREZA_NAO_ONG.map((c) => [c, NATUREZA_NOMES[c] || '', { v: 'Não é ONG', s: 5 },
        { v: 'Vale a atividade. Se a atividade for de ONG, vira Serviços sem ramo e categoria, em revisão manual.', s: 6 }])
    ],
    validacoes: [{ coluna: 'C', origem: `"${TRATAMENTOS.join(',')}"` }]
  },
  {
    nome: 'Alterações', filtro: true,
    colunas: [{ titulo: 'Subclasse', largura: 11 }, { titulo: 'Descrição da atividade', largura: 50 }, { titulo: 'O que mudou', largura: 18 },
      { titulo: 'Segmento antes', largura: 12 }, { titulo: 'Ramo antes', largura: 20 }, { titulo: 'Categoria antes', largura: 24 },
      { titulo: 'Situação antes', largura: 24 },
      { titulo: 'Segmento depois', largura: 12 }, { titulo: 'Ramo depois', largura: 20 }, { titulo: 'Categoria depois', largura: 24 },
      { titulo: 'Situação depois', largura: 32 }, { titulo: 'Justificativa', largura: 60 }],
    linhas: alteracoes
  },
  {
    nome: 'Revisão manual', filtro: true,
    colunas: [{ titulo: 'Subclasse', largura: 11 }, { titulo: 'Descrição da atividade', largura: 55 }, { titulo: 'Segmento', largura: 12 },
      { titulo: 'Ramo', largura: 20 }, { titulo: 'Categoria', largura: 24 }, { titulo: 'Motivo', largura: 60 }],
    linhas: revisao
  },
  {
    nome: 'Sem enquadramento', filtro: true,
    colunas: [{ titulo: 'Subclasse', largura: 11 }, { titulo: 'Descrição da atividade', largura: 55 }, { titulo: 'Segmento', largura: 12 },
      { titulo: 'Ramo', largura: 20 }, { titulo: 'Categoria', largura: 24 }, { titulo: 'Falta', largura: 18 }, { titulo: 'Observação', largura: 50 }],
    linhas: semEnquadramento
  }
]);

console.log(`Planilha gerada: ${SAIDA}`);
console.log(`${total} subclasses (${duplicados.length} duplicadas): ${D.confirmado_auto} confirmadas, ${D.sugerido} sugeridas, ${D.nao_classificado} sem classificação.`);
console.log(`Confiança: ${D.alta} alta, ${D.media} média, ${D.baixa} baixa · revisão manual ${D.revisao} · alteradas ${alteracoes.length}.`);
if (temAntes) console.log(`Antes: ${A.confirmado_auto} confirmadas, ${A.sugerido} sugeridas · com ramo ${A.ramo} → ${D.ramo} · com categoria ${A.categoria} → ${D.categoria}.`);
const semUso = CATEGORIAS.filter(([, n]) => !porCategoria.depois.get(n)).map(([, n]) => n);
if (semUso.length) console.log(`Categorias que nenhuma atividade recebe: ${semUso.join(', ')}`);
const semUsoRamo = RAMOS.filter(([, n]) => !porRamo.depois.get(n)).map(([, n]) => n);
if (semUsoRamo.length) console.log(`Ramos que nenhuma atividade recebe: ${semUsoRamo.join(', ')}`);
