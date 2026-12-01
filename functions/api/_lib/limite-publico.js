/**
 * _lib/limite-publico.js — limite de uso das rotas públicas por aparelho
 * (2.47.0, migração 032: tabela `publico_limites`).
 *
 * Guarda só o HASH do IP com sal (como o questionário da BIO), nunca o IP.
 * Linhas com mais de um dia são apagadas na passagem.
 */

import { sha256 } from './fale-formatar.js';

export async function hashDoIp(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'sem-ip';
  return sha256(`${env.SESSAO_SECRET || 'crm-fmt-publico'}|${ip}`);
}

/**
 * Conta e registra um uso. Devolve { ok: true } ou { ok: false, motivo }.
 * Sem a migração 032, deixa passar (o limite é proteção, não trava o serviço)
 * e avisa no log.
 */
export async function usarLimite(db, { rota, ipHash, porHora, agora = new Date() }) {
  if (!db) return { ok: true };
  const umaHora = new Date(agora.getTime() - 3600 * 1000).toISOString();
  const umDia = new Date(agora.getTime() - 24 * 3600 * 1000).toISOString();
  try {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM publico_limites WHERE rota = ? AND ip_hash = ? AND criado_em > ?')
      .bind(rota, ipHash, umaHora).first();
    if ((n?.n || 0) >= porHora) return { ok: false, motivo: 'LIMITE' };
    await db.prepare('INSERT INTO publico_limites (ip_hash, rota, criado_em) VALUES (?, ?, ?)')
      .bind(ipHash, rota, agora.toISOString()).run();
    await db.prepare('DELETE FROM publico_limites WHERE criado_em < ?').bind(umDia).run();
    return { ok: true };
  } catch (e) {
    console.error(`[limite-publico] ${rota}: ${e.message}`);
    return { ok: true };
  }
}
