-- ==========================================================
-- CRM Formatar — Migração 032
-- Fale com a Formatar (2.47.0): a tela de primeiro contato que
-- substitui o questionário da BIO (especificação v1.0, 26/11/2026).
--
-- Nada de estrutura paralela: o contato continua virando LEAD, e cada
-- envio continua em `bio_respostas` (031), agora com `formulario`
-- dizendo de qual tela veio.
--
-- 1. leads ganha o que a tela traz e o CX revisa:
--    categoria       — terceiro nível, ao lado de ramo e segmento (texto,
--                      como eles; o NID fica no mapa do código).
--    classif_status  — de onde veio Segmento/Ramo/Categoria:
--                      confirmado_auto | sugerido | sugerido_ia |
--                      nao_classificado | confirmado.
--                      NÃO é a `classificacao` da 005 (complexidade 1 a 6).
--    contato_cargo   — o cargo de quem preencheu (chave da lista; vira o
--                      NID quando o CSV dos cargos chegar).
--    pais, dominio   — empresa fora do Brasil: o domínio do site é a chave
--                      do cadastro (como o CNPJ aqui dentro).
--    nota, faixa     — a nota interna (0 a 100) e a faixa A/B/C do último
--                      envio. O cliente nunca vê.
--    qualificacao    — JSON da Etapa 2 (desafio, motivo do contato, roteiro
--                      e a pista do botão da BIO).
-- 2. bio_respostas ganha formulario ('bio-v1' | 'fale-v1'), nota, faixa,
--    a hora do aceite da LGPD e o hash do token de "Corrigir número".
-- 3. lead_socios: os sócios informados (ou vindos da Receita), com quem o
--    cliente desmarcou guardado como ativo = 0.
-- 4. publico_limites: limite de consultas de CNPJ por aparelho (hash do IP,
--    nunca o IP).
--
-- Aplicar ANTES do deploy da 2.47.0. No remoto, uma instrução por
-- --command (o --file falha com "Authentication error 10000").
--
-- Conferir DEPOIS de aplicar:
--   npx wrangler d1 execute crm-formatar --remote --command="SELECT name FROM pragma_table_info('leads') WHERE name IN ('categoria','classif_status','contato_cargo','pais','dominio','nota','faixa','qualificacao')"
--   npx wrangler d1 execute crm-formatar --remote --command="SELECT name FROM sqlite_master WHERE name IN ('lead_socios','publico_limites','idx_leads_dominio_unico')"
--
-- Seguro rodar duas vezes? NÃO — os ALTER TABLE devolvem "duplicate column
-- name" na segunda vez (inofensivo: já estava aplicada). Os CREATE são
-- IF NOT EXISTS.
-- ==========================================================

-- 1. leads
ALTER TABLE leads ADD COLUMN categoria TEXT;
ALTER TABLE leads ADD COLUMN classif_status TEXT;
ALTER TABLE leads ADD COLUMN contato_cargo TEXT;
ALTER TABLE leads ADD COLUMN pais TEXT;
ALTER TABLE leads ADD COLUMN dominio TEXT;
ALTER TABLE leads ADD COLUMN nota INTEGER;
ALTER TABLE leads ADD COLUMN faixa TEXT;
ALTER TABLE leads ADD COLUMN qualificacao TEXT;

CREATE INDEX IF NOT EXISTS idx_leads_faixa ON leads (ativo, faixa);

-- O domínio faz para a empresa de fora o que o documento faz aqui: dois
-- leads ativos com o mesmo domínio é cadastro repetido.
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_dominio_unico
  ON leads (dominio)
  WHERE ativo = 1 AND dominio IS NOT NULL AND dominio <> '';

-- 2. bio_respostas
ALTER TABLE bio_respostas ADD COLUMN formulario TEXT NOT NULL DEFAULT 'bio-v1';
ALTER TABLE bio_respostas ADD COLUMN nota INTEGER;
ALTER TABLE bio_respostas ADD COLUMN faixa TEXT;
ALTER TABLE bio_respostas ADD COLUMN lgpd_aceite TEXT;
ALTER TABLE bio_respostas ADD COLUMN token_hash TEXT;

-- 3. lead_socios
CREATE TABLE IF NOT EXISTS lead_socios (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id      INTEGER NOT NULL,
  resposta_id  INTEGER,                    -- bio_respostas.id que trouxe a pessoa
  nome         TEXT    NOT NULL,
  telefone     TEXT,
  origem       TEXT    NOT NULL,           -- receita | cliente | voce
  voce         INTEGER NOT NULL DEFAULT 0, -- 1 = quem preencheu
  ativo        INTEGER NOT NULL DEFAULT 1, -- 0 = o cliente desmarcou (o CX vê)
  criado_em    TEXT    NOT NULL,
  atualizado_por TEXT,
  atualizado_em  TEXT
);

CREATE INDEX IF NOT EXISTS idx_lead_socios_lead ON lead_socios (lead_id);

-- 4. publico_limites
CREATE TABLE IF NOT EXISTS publico_limites (
  ip_hash    TEXT NOT NULL,
  rota       TEXT NOT NULL,
  criado_em  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publico_limites ON publico_limites (rota, ip_hash, criado_em);
