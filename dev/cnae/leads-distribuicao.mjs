/**
 * Distribuição da classificação nos leads atuais — SÓ LEITURA (2.47.0).
 *
 *   node dev/cnae/leads-distribuicao.mjs <documentos.json>
 *
 * <documentos.json> é a saída de
 *   npx wrangler d1 execute crm-formatar --remote --json --command "SELECT documento FROM leads ..."
 * (só a coluna documento). Para cada CNPJ válido, consulta a Receita pela
 * mesma rotina do CRM (BrasilAPI, depois OpenCNPJ; sem gravar cache) e
 * classifica com o motor (CNAE principal + natureza jurídica).
 *
 * Mostra SÓ números agregados e os CNAEs mais frequentes: nenhum CNPJ, nome
 * ou dado de empresa sai na tela. Não grava nada em banco nenhum.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { consultarCnpj } from '../../functions/api/_lib/cnpj.js';
import { cnpjValido } from '../../functions/api/_lib/documento.js';
import { classificarCnae, formatarCnae } from '../../functions/api/_lib/classificar-empresa.js';

const arquivo = process.argv[2];
if (!arquivo) { console.log('Uso: node dev/cnae/leads-distribuicao.mjs <documentos.json>'); process.exit(2); }

const bruto = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^﻿/, ''));
const linhas = (Array.isArray(bruto) ? bruto : [bruto]).flatMap((r) => r.results || []);
const cnpjs = [...new Set(linhas.map((l) => String(l.documento || '')).filter(cnpjValido))];

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const cont = { total: cnpjs.length, semDados: 0, confirmado_auto: 0, sugerido: 0, nao_classificado: 0,
  semEnquadramento: 0, alta: 0, media: 0, baixa: 0, revisao: 0, ong: 0 };
const porCnae = new Map();
const porSegmento = new Map();

for (const [i, cnpj] of cnpjs.entries()) {
  const r = await consultarCnpj(cnpj, { ignorarCache: true });
  if (!r.ok) { cont.semDados++; await espera(400); continue; }
  const d = r.dados;
  const c = classificarCnae({ cnae: d.cnaePrincipal?.codigo, naturezaCodigo: d.naturezaCodigo, naturezaTexto: d.naturezaJuridica });
  cont[c.status]++;
  if (!c.ramo || !c.categoria) cont.semEnquadramento++;
  if (c.confianca) cont[c.confianca]++;
  if (c.revisaoManual) cont.revisao++;
  if (c.segmento === 'ONG') cont.ong++;
  porSegmento.set(c.segmento || '(sem)', (porSegmento.get(c.segmento || '(sem)') || 0) + 1);
  const cod = String(d.cnaePrincipal?.codigo || '').replace(/\D/g, '');
  const atual = porCnae.get(cod) || { n: 0, descricao: d.cnaePrincipal?.descricao || '', c };
  atual.n++;
  porCnae.set(cod, atual);
  if ((i + 1) % 10 === 0) process.stderr.write(`  ${i + 1}/${cnpjs.length}\n`);
  await espera(400);
}

const classificados = cont.total - cont.semDados;
const pct = (n) => (classificados ? `${Math.round((n / classificados) * 100)}%` : '—');
console.log(`\nLeads ativos com CNPJ válido: ${cont.total} · consultados com sucesso: ${classificados} · sem dados na Receita: ${cont.semDados}`);
console.log(`Confirmados automaticamente: ${cont.confirmado_auto} (${pct(cont.confirmado_auto)})`);
console.log(`Sugeridos (o CX valida):     ${cont.sugerido} (${pct(cont.sugerido)})`);
console.log(`Não classificados:           ${cont.nao_classificado} (${pct(cont.nao_classificado)})`);
console.log(`Sem enquadramento (falta Ramo e/ou Categoria): ${cont.semEnquadramento} (${pct(cont.semEnquadramento)})`);
console.log(`Confiança: alta ${cont.alta} · média ${cont.media} · baixa ${cont.baixa} · revisão manual ${cont.revisao} · ONG ${cont.ong}`);
console.log(`Por segmento: ${[...porSegmento].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(' · ')}`);
console.log('\nOs 30 CNAEs principais mais frequentes:');
console.log('Qtd | CNAE | Atividade | Segmento / Ramo / Categoria | Situação');
for (const [cod, x] of [...porCnae].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, 30)) {
  const c = x.c;
  const sit = c.status === 'confirmado_auto' ? 'confirmado' : c.status === 'sugerido' ? `sugerido (${c.confianca})` : 'não classificado';
  console.log(`${x.n} | ${formatarCnae(cod)} | ${x.descricao.slice(0, 70)} | ${c.segmento || '—'} / ${c.ramo || '—'} / ${c.categoria || '—'} | ${sit}`);
}
console.log(`\nCNAEs distintos: ${porCnae.size}`);

// Só a contagem por CNAE (nenhum CNPJ ou nome): vira a aba "Prioridade
// (leads)" da planilha, para o comercial revisar primeiro o que mais aparece.
const contagem = Object.fromEntries([...porCnae].filter(([cod]) => cod).map(([cod, x]) => [cod, x.n]));
writeFileSync(fileURLToPath(new URL('./prioridade-leads.json', import.meta.url)), JSON.stringify({
  geradoEm: new Date().toISOString().slice(0, 10), leads: classificados, cnaes: contagem
}, null, 1));
console.log('Contagem por CNAE gravada em dev/cnae/prioridade-leads.json (sem CNPJ nem nome).');
