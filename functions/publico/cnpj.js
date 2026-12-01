/**
 * GET /publico/cnpj?c=<CNPJ> — a consulta da tela Fale com a Formatar (2.47.0).
 *
 * SEM LOGIN, pelo servidor (a especificação pede: nada de o navegador do
 * cliente falar direto com a BrasilAPI). Usa a MESMA consulta e o MESMO
 * cache do Dossiê (_lib/cnpj.js, tabela cache_cnpj, 30 dias): um CNPJ
 * consultado aqui não é consultado de novo lá.
 *
 * Devolve só o que a tela mostra: razão social, nome fantasia, cidade/UF e
 * os nomes do quadro de sócios. CNAE e natureza jurídica ficam no servidor
 * e entram no cadastro na hora do envio.
 *
 * Contra abuso (virar consulta de CNPJ grátis para robô): só do próprio
 * site (Sec-Fetch-Site), LIMITE_CNPJ_POR_HORA por aparelho (hash do IP).
 * Falhou por qualquer motivo? { ok: false } — a tela abre o campo manual.
 */

import { consultarCnpj } from '../api/_lib/cnpj.js';
import { cnpjValido, limparDocumento } from '../api/_lib/documento.js';
import { LIMITE_CNPJ_POR_HORA } from '../api/_lib/fale-formatar.js';
import { hashDoIp, usarLimite } from '../api/_lib/limite-publico.js';

function resposta(corpo, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const db = env.DB;

  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin') return resposta({ ok: false, motivo: 'ORIGEM' }, 403);

  const cnpj = limparDocumento(new URL(request.url).searchParams.get('c'));
  if (!cnpjValido(cnpj)) return resposta({ ok: false, motivo: 'INVALIDO' }, 400);

  const limite = await usarLimite(db, {
    rota: 'cnpj', ipHash: await hashDoIp(request, env), porHora: LIMITE_CNPJ_POR_HORA, agora: context.agora
  });
  if (!limite.ok) return resposta({ ok: false, motivo: 'LIMITE' }, 429);

  const r = await consultarCnpj(cnpj, { db });
  if (!r.ok || !r.dados?.razaoSocial) {
    console.warn(`[publico/cnpj] sem dados: ${r.erro || r.fonte}`);
    return resposta({ ok: false, motivo: /não encontrado/i.test(r.erro || '') ? 'NAO_ENCONTRADO' : 'INDISPONIVEL' });
  }

  const d = r.dados;
  return resposta({
    ok: true,
    razao: d.razaoSocial,
    fantasia: d.nomeFantasia || null,
    municipio: d.endereco?.municipio || null,
    uf: d.endereco?.uf || null,
    socios: (d.socios || []).map((s) => s.nome).filter(Boolean).slice(0, 30)
  });
}
