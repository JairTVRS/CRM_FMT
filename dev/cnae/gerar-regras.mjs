/**
 * Gera functions/api/_lib/classificacao-cnae.js a partir da planilha (2.47.0).
 * A PLANILHA É A FONTE ÚNICA (decisão de 26/11/2026): ninguém edita o
 * arquivo de regras à mão.
 *
 *   node dev/cnae/gerar-regras.mjs                       usa dev/cnae/Tabela-CNAE-Formatar.xlsx
 *   node dev/cnae/gerar-regras.mjs <planilha.xlsx>       a planilha que o comercial devolveu
 *   node dev/cnae/gerar-regras.mjs <planilha> --simular  só mostra o que mudaria
 *   node dev/cnae/gerar-regras.mjs <planilha> --aceitar-listas
 *       aceita mudança na aba Listas (só se o cadastro da Formatar mudou de verdade)
 *
 * Com correções do comercial, antes de gravar:
 *   - a planilha recebida é arquivada em dev/cnae/revisoes/;
 *   - a classificação de antes vira o "antes" da aba Alterações
 *     (dev/cnae/classificacao-anterior.json).
 * Depois de gravar, a planilha é gerada de novo, limpa (correções já
 * incorporadas, colunas laranja vazias).
 */
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { lerPlanilhaCnae, montarTabela, gerarModulo } from './regras.mjs';

const AQUI = fileURLToPath(new URL('.', import.meta.url));
const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const MODULO = `${RAIZ}functions/api/_lib/classificacao-cnae.js`;
const PADRAO = `${AQUI}Tabela-CNAE-Formatar.xlsx`;

const args = process.argv.slice(2);
const caminho = args.find((a) => !a.startsWith('--')) || PADRAO;
const simular = args.includes('--simular');
const aceitarListas = args.includes('--aceitar-listas');

/** Os nomes da natureza, para quando a planilha ainda não tem a aba (primeira geração). */
const NATUREZA_NOMES_PADRAO = {
  3999: 'Associação Privada', 3069: 'Fundação Privada', 3301: 'Organização Social (OS)',
  3220: 'Organização Religiosa', 3077: 'Serviço Social Autônomo', 3131: 'Entidade Sindical',
  3204: 'Estabelecimento, no Brasil, de Fundação ou Associação Estrangeiras',
  3212: 'Fundação ou Associação Domiciliada no Exterior', 3239: 'Comunidade Indígena',
  3034: 'Serviço Notarial e Registral (Cartório)', 3085: 'Condomínio Edilício',
  3107: 'Comissão de Conciliação Prévia', 3115: 'Entidade de Mediação e Arbitragem', 3247: 'Fundo Privado',
  3255: 'Órgão de Direção Nacional de Partido Político', 3263: 'Órgão de Direção Regional de Partido Político',
  3271: 'Órgão de Direção Local de Partido Político', 3280: 'Comitê Financeiro de Partido Político',
  3298: 'Frente Plebiscitária ou Referendária'
};

const oficiais = new Set(JSON.parse(readFileSync(`${AQUI}cnae-subclasses.json`, 'utf8')).map((s) => s.id));
const atual = await import(pathToFileURL(MODULO).href);

// A classificação de hoje, linha a linha (do módulo gerado, ou — na primeira
// geração — do motor antigo de regras por prefixo).
const LETRA = { alta: 'A', media: 'M', baixa: 'B' };
const tabelaAtual = atual.TABELA || Object.fromEntries([...oficiais].map((cod) => {
  const c = atual.classificarCnae({ cnae: cod });
  return [cod, [c.segmento || '', c.ramo || '', c.categoria || '', LETRA[c.confianca] || '', '']];
}));

const dados = lerPlanilhaCnae(caminho);
const { tabela, erros, corrigidas, natureza } = montarTabela(dados, {
  oficiais,
  listasAtuais: { segmentos: atual.SEGMENTOS, ramos: atual.RAMOS, categorias: atual.CATEGORIAS },
  aceitarListas
});

if (erros.length) {
  console.log(`A planilha tem ${erros.length} problema(s); nada foi gravado:`);
  for (const e of erros.slice(0, 40)) console.log(`  - ${e}`);
  if (erros.length > 40) console.log(`  ... e mais ${erros.length - 40}.`);
  process.exit(1);
}

const naturezaFinal = natureza || {
  ONG: atual.NATUREZA_ONG, 'ONG provável': atual.NATUREZA_ONG_PROVAVEL, 'Não é ONG': atual.NATUREZA_NAO_ONG,
  nomes: atual.NATUREZA_NOMES || Object.fromEntries(
    [...atual.NATUREZA_ONG, ...atual.NATUREZA_ONG_PROVAVEL, ...atual.NATUREZA_NAO_ONG].map((c) => [c, NATUREZA_NOMES_PADRAO[c] || c]))
};

const mudancas = Object.keys(tabela).filter((k) => {
  const a = tabelaAtual[k] || [];
  const b = tabela[k];
  return a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2] || a[3] !== b[3];
});

console.log(`Planilha: ${caminho}`);
console.log(`${Object.keys(tabela).length} subclasses · ${corrigidas.length} corrigidas pelo comercial · ${mudancas.length} mudam a classificação de hoje.`);
for (const k of mudancas.slice(0, 15)) {
  const a = tabelaAtual[k] || [];
  const b = tabela[k];
  console.log(`  ${k}: ${a.slice(0, 4).join(' / ') || '—'}  →  ${b.slice(0, 4).join(' / ')}`);
}
if (mudancas.length > 15) console.log(`  ... e mais ${mudancas.length - 15}.`);
if (simular) { console.log('Simulação: nada foi gravado.'); process.exit(0); }

if (corrigidas.length) {
  const data = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  mkdirSync(`${AQUI}revisoes`, { recursive: true });
  copyFileSync(caminho, `${AQUI}revisoes/Tabela-CNAE-${data}.xlsx`);
  // O "antes" da aba Alterações passa a ser a classificação de hoje.
  const status = (l) => ([l[0], l[1], l[2]].every(Boolean) && l[3] === 'A' ? 'confirmado_auto' : [l[0], l[1], l[2]].some(Boolean) ? 'sugerido' : 'nao_classificado');
  const foto = Object.fromEntries(Object.entries(tabelaAtual).map(([k, l]) => [k, {
    segmento: l[0] || null, ramo: l[1] || null, categoria: l[2] || null, status: status(l),
    confianca: { A: 'alta', M: 'media', B: 'baixa' }[l[3]] || null
  }]));
  writeFileSync(`${AQUI}classificacao-anterior.json`, JSON.stringify(foto));
  console.log(`Planilha recebida arquivada em dev/cnae/revisoes/Tabela-CNAE-${data}.xlsx`);
}

writeFileSync(MODULO, gerarModulo({ tabela, listas: dados.listas, natureza: naturezaFinal }));
console.log('Gravado: functions/api/_lib/classificacao-cnae.js');

const r = spawnSync(process.execPath, ['--no-warnings', `${AQUI}planilha.mjs`], { encoding: 'utf8' });
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
if (r.status !== 0) process.exit(r.status);
if (!existsSync(PADRAO)) process.exit(1);
