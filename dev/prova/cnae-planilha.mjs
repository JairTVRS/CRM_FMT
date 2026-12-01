/**
 * Prova da planilha como FONTE ÚNICA da classificação (2.47.0, decisão de
 * 26/11/2026).
 *
 * O que importa:
 *   - functions/api/_lib/classificacao-cnae.js é EXATAMENTE o que a planilha
 *     dev/cnae/Tabela-CNAE-Formatar.xlsx gera (ninguém editou à mão; ninguém
 *     mexeu na planilha sem rodar o gerador);
 *   - o leitor entende o arquivo como o Excel grava (ZIP com deflate, textos
 *     em sharedStrings, células vazias omitidas);
 *   - coluna de correção vale no lugar da original; "(deixar vazio)" apaga;
 *     linha corrigida vira confiança alta; sem correção, a confiança vem da
 *     Situação;
 *   - nome fora das Listas, código repetido ou fora do CNAE, Listas mudadas
 *     e tratamento de natureza inválido são recusados.
 * Nada aqui sai para a rede.
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zip } from '../cnae/xlsx.mjs';
import { lerPlanilhaCnae, montarTabela, gerarModulo, confiancaDaSituacao, VAZIO } from '../cnae/regras.mjs';
import * as modulo from '../../functions/api/_lib/classificacao-cnae.js';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\/]$/, '');
let falhas = 0;
function ok(condicao, titulo, detalhe) {
  console.log(`${condicao ? '  OK  ' : ' FALHA'}  ${titulo}${detalhe ? ` — ${detalhe}` : ''}`);
  if (!condicao) falhas++;
}

console.log('\n=== 1. O arquivo de regras é o que a planilha gera ===');
const oficiais = new Set(JSON.parse(readFileSync(`${RAIZ}/dev/cnae/cnae-subclasses.json`, 'utf8')).map((s) => s.id));
const dados = lerPlanilhaCnae(`${RAIZ}/dev/cnae/Tabela-CNAE-Formatar.xlsx`);
ok(dados.linhas.length === 1332 && dados.natureza?.length > 0, 'a planilha tem as 1332 subclasses e a aba Natureza jurídica',
  `${dados.linhas.length} linhas, ${dados.natureza?.length} naturezas`);
const listasAtuais = { segmentos: modulo.SEGMENTOS, ramos: modulo.RAMOS, categorias: modulo.CATEGORIAS };
const m = montarTabela(dados, { oficiais, listasAtuais });
ok(m.erros.length === 0, 'a planilha passa em todas as conferências', m.erros.slice(0, 3).join(' | '));
ok(m.corrigidas.length === 0, 'a planilha guardada está limpa (as correções já foram incorporadas)');
const esperado = gerarModulo({ tabela: m.tabela, listas: dados.listas, natureza: m.natureza });
const noDisco = readFileSync(`${RAIZ}/functions/api/_lib/classificacao-cnae.js`, 'utf8');
ok(esperado === noDisco, 'classificacao-cnae.js é exatamente o que a planilha gera (ninguém editou à mão)',
  esperado === noDisco ? '' : 'rode: node dev/cnae/gerar-regras.mjs');
ok(noDisco.includes('GERADO. NÃO EDITAR À MÃO.'), 'o arquivo avisa que é gerado');
ok(gerarModulo({ tabela: m.tabela, listas: dados.listas, natureza: m.natureza }) === esperado, 'gerar duas vezes dá o mesmo arquivo');
const fale = readFileSync(`${RAIZ}/functions/publico/fale.js`, 'utf8');
ok(fale.includes("from '../api/_lib/classificar-empresa.js'") && !/REGRAS_/.test(noDisco),
  'o Fale com a Formatar usa o motor; o arquivo de regras é só dado (sem regra escrita à mão)');

console.log('\n=== 2. Lendo um arquivo como o Excel grava ===');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function planilhaExcel(abas) {
  const textos = [];
  const idx = (t) => { const i = textos.indexOf(t); return i >= 0 ? i : textos.push(t) - 1; };
  const col = (i) => String.fromCharCode(65 + i);
  const folhas = abas.map((a) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + a.linhas.map((l, r) => `<row r="${r + 1}">${l.map((v, c) => (v === '' || v == null)
      ? `<c r="${col(c)}${r + 1}" s="5"/>`                              // célula vazia formatada
      : typeof v === 'number' ? `<c r="${col(c)}${r + 1}"><v>${v}</v></c>`
        : `<c r="${col(c)}${r + 1}" t="s"><v>${idx(v)}</v></c>`).join('')}</row>`).join('')
    + '</sheetData></worksheet>');
  const sst = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + textos.map((t, i) => (i % 2 ? `<si><r><t>${esc(t.slice(0, 2))}</t></r><r><t xml:space="preserve">${esc(t.slice(2))}</t></r></si>` : `<si><t>${esc(t)}</t></si>`)).join('')
    + '</sst>';
  return zip([
    { nome: '[Content_Types].xml', dados: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { nome: 'xl/workbook.xml', dados: '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
      + abas.map((a, i) => `<sheet name="${esc(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
    { nome: 'xl/_rels/workbook.xml.rels', dados: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + abas.map((a, i) => `<Relationship Id="rId${i + 1}" Target="/xl/worksheets/sheet${i + 1}.xml" Type="x"/>`).join('') + '</Relationships>' },
    { nome: 'xl/sharedStrings.xml', dados: sst },
    ...folhas.map((f, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: f }))
  ], { comprimir: true });
}

const CAB = ['Seção', 'Divisão', 'Descrição da divisão', 'Subclasse', 'Descrição da atividade', 'Segmento', 'Ramo', 'Categoria',
  'Situação', 'De onde veio', 'Segmento correto', 'Ramo correto', 'Categoria correta', 'Observação do comercial'];
const linha = (cod, seg, ramo, cat, sit, origem, correcao = ['', '', '', '']) =>
  ['C', cod.slice(0, 2), 'x', `${cod.slice(0, 4)}-${cod[4]}/${cod.slice(5)}`, 'Atividade & teste', seg, ramo, cat, sit, origem, ...correcao];
const listasLinhas = (extra = []) => [['Segmento', 'NID', '', 'Ramo', 'NID', '', 'Categoria', 'NID'],
  ['INDÚSTRIA', 7, '', 'METALÚRGICA', 4, '', 'USINADOS', 13],
  ['SERVIÇOS', 2, '', 'LOGÍSTICA', 9, '', 'TRANSPORTES', 63],
  [VAZIO, '', '', VAZIO, '', '', VAZIO, ''], ...extra];
const listasTeste = {
  segmentos: [[7, 'INDÚSTRIA'], [2, 'SERVIÇOS']], ramos: [[4, 'METALÚRGICA'], [9, 'LOGÍSTICA']], categorias: [[13, 'USINADOS'], [63, 'TRANSPORTES']]
};
const NAT = [['Código', 'Natureza jurídica', 'Tratamento', 'O que acontece'], ['3999', 'Associação Privada', 'ONG', ''], ['3034', 'Cartório', 'Não é ONG', '']];

const pasta = mkdtempSync(join(tmpdir(), 'cnae-prova-'));
const gravar = (nome, abas) => { const p = join(pasta, nome); writeFileSync(p, planilhaExcel(abas)); return p; };
const arq = gravar('excel.xlsx', [
  { nome: 'Tabela CNAE', linhas: [CAB,
    linha('2539001', 'INDÚSTRIA', 'METALÚRGICA', 'USINADOS', 'Confirmado automaticamente (confiança alta)', 'regra 2539001'),
    linha('2539002', 'INDÚSTRIA', 'METALÚRGICA', '', 'Sugerido (confiança média): validar no CX', 'regra 25'),
    linha('4930201', 'SERVIÇOS', 'LOGÍSTICA', 'TRANSPORTES', 'Sugerido (confiança média): validar no CX', 'regra 49',
      ['', '', 'TRANSPORTES', 'Transportadora: confirmado']),
    linha('3314710', 'SERVIÇOS', 'METALÚRGICA', 'USINADOS', 'Sugerido (confiança média): validar no CX', 'regra 33',
      ['', VAZIO, VAZIO, 'Manutenção não é metalurgia']),
    linha('0111301', '', '', '', 'Não classificado', '')
  ] },
  { nome: 'Listas', linhas: listasLinhas() },
  { nome: 'Natureza jurídica', linhas: NAT }
]);
const lido = lerPlanilhaCnae(arq);
ok(lido.linhas.length === 5 && lido.linhas[0].codigo === '2539001' && lido.linhas[0].descricao === 'Atividade & teste',
  'lê textos compartilhados (inclusive com formatação em partes) e entidades XML');
ok(lido.linhas[2].observacao === 'Transportadora: confirmado' && lido.linhas[1].segmentoCorreto === '',
  'células vazias (omitidas ou formatadas) viram texto vazio');
ok(lido.listas.ramos.length === 2 && !lido.listas.ramos.some(([, n]) => n === VAZIO), '"(deixar vazio)" não entra como item das listas');
const t = montarTabela(lido, { oficiais: new Set(['2539001', '2539002', '4930201', '3314710', '0111301']), listasAtuais: listasTeste });
ok(t.erros.length === 0, 'planilha de teste aceita', t.erros.join(' | '));
ok(JSON.stringify(t.tabela['2539001']) === JSON.stringify(['INDÚSTRIA', 'METALÚRGICA', 'USINADOS', 'A', 'regra 2539001']),
  'sem correção: valem as colunas originais, confiança da Situação (alta)');
ok(t.tabela['2539002'][3] === 'M' && t.tabela['2539002'][2] === '', 'sem correção, "média" vira M; campo vazio continua vazio');
ok(JSON.stringify(t.tabela['4930201']) === JSON.stringify(['SERVIÇOS', 'LOGÍSTICA', 'TRANSPORTES', 'A', 'Revisado pelo comercial: Transportadora: confirmado']),
  'repetir os valores nas colunas laranja CONFIRMA a linha (confiança alta)');
ok(JSON.stringify(t.tabela['3314710']) === JSON.stringify(['SERVIÇOS', '', '', 'A', 'Revisado pelo comercial: Manutenção não é metalurgia']),
  '"(deixar vazio)" apaga ramo e categoria; o segmento original fica');
ok(t.tabela['0111301'][3] === '', '"Não classificado" fica sem confiança');
ok(JSON.stringify(t.corrigidas) === '["4930201","3314710"]', 'sabe quais linhas o comercial corrigiu');
ok(JSON.stringify(t.natureza.ONG) === '["3999"]' && JSON.stringify(t.natureza['Não é ONG']) === '["3034"]', 'lê a aba Natureza jurídica');
ok(confiancaDaSituacao('Revisão manual (confiança baixa)') === 'B' && confiancaDaSituacao('Sugerido (confiança alta): completar no CX') === 'A',
  'confiança tirada do texto da Situação');

console.log('\n=== 3. O que é recusado ===');
const recusa = (nome, abas, titulo, padrao, opcoes = {}) => {
  const r = montarTabela(lerPlanilhaCnae(gravar(nome, abas)), {
    oficiais: new Set(['2539001', '2539002']), listasAtuais: listasTeste, exigirTodos: false, ...opcoes
  });
  ok(r.erros.some((e) => padrao.test(e)), titulo, r.erros.join(' | '));
  return r;
};
const base = (linhas, extra = {}) => [{ nome: 'Tabela CNAE', linhas: [CAB, ...linhas] }, { nome: 'Listas', linhas: extra.listas || listasLinhas() },
  { nome: 'Natureza jurídica', linhas: extra.nat || NAT }];
recusa('nome.xlsx', base([linha('2539001', 'INDÚSTRIA', 'METALURGICA', '', 'Sugerido', '')]), 'nome fora das Listas (sem acento) é recusado', /não existe na aba Listas/);
recusa('corr.xlsx', base([linha('2539001', 'INDÚSTRIA', '', '', 'Sugerido', '', ['', 'SIDERURGIA', '', ''])]), 'correção com nome inventado é recusada', /SIDERURGIA/);
recusa('rep.xlsx', base([linha('2539001', 'INDÚSTRIA', '', '', 'Sugerido', ''), linha('2539001', 'INDÚSTRIA', '', '', 'Sugerido', '')]), 'subclasse repetida é recusada', /repetida/);
recusa('fora.xlsx', base([linha('2539009', 'INDÚSTRIA', '', '', 'Sugerido', '')]), 'código fora do CNAE oficial é recusado', /não é uma subclasse oficial/);
recusa('falta.xlsx', base([linha('2539001', 'INDÚSTRIA', '', '', 'Sugerido', '')]), 'faltando subclasse oficial: recusa', /Faltam 1 subclasses/, { exigirTodos: true });
const mudouLista = listasLinhas();
mudouLista[1][3] = 'METALURGIA';
recusa('listas.xlsx', base([linha('2539001', 'INDÚSTRIA', '', '', 'Sugerido', '')], { listas: mudouLista }), 'renomear item da aba Listas é recusado (estrutura imutável)', /aba Listas mudou/);
const aceita = montarTabela(lerPlanilhaCnae(join(pasta, 'listas.xlsx')), { oficiais: new Set(['2539001']), listasAtuais: listasTeste, exigirTodos: false, aceitarListas: true });
ok(!aceita.erros.some((e) => /aba Listas mudou/.test(e)), 'com --aceitar-listas (cadastro mudou de verdade), passa');
recusa('nat.xlsx', base([linha('2539001', 'INDÚSTRIA', '', '', 'Sugerido', '')], { nat: [NAT[0], ['3999', 'Associação', 'Talvez', '']] }),
  'tratamento de natureza fora da lista é recusado', /tratamento "Talvez"/);

console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTUDO PASSOU');
process.exit(falhas ? 1 : 0);
