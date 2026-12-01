-- Authentication hardening follow-up.
--
-- Legacy OIDC transactions created before browser binding do not contain a
-- browser_hash. They are removed instead of being accepted without the
-- binding check, and the column is made mandatory so an older replica cannot
-- create another unbound transaction during a rolling deployment.
DELETE FROM oauth_transactions
  WHERE browser_hash IS NULL;

ALTER TABLE oauth_transactions
  ALTER COLUMN browser_hash SET NOT NULL;

-- A user can have only one outstanding password-reset token. A monotonic
-- generation makes "latest" deterministic even when two issuances happen in
-- the same clock tick.
CREATE SEQUENCE IF NOT EXISTS auth_token_reset_version_seq;

ALTER TABLE auth_tokens
  ADD COLUMN IF NOT EXISTS reset_version bigint;

-- Backfill reset links that predate the version column. The rank is stable for
-- existing rows and prevents a NULL legacy value from sorting ahead of a new
-- token when PostgreSQL orders DESC values.
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY user_id
           ORDER BY created_at DESC, id DESC
         )::bigint AS version
    FROM auth_tokens
   WHERE purpose = 'password_reset'
)
UPDATE auth_tokens AS token
   SET reset_version = ranked.version
  FROM ranked
 WHERE token.id = ranked.id
   AND token.reset_version IS NULL;

SELECT setval(
  'auth_token_reset_version_seq',
  COALESCE((SELECT MAX(reset_version) FROM auth_tokens), 0) + 1,
  false
);

-- The default also protects rolling deployments: an older application replica
-- that does not know about this column still creates a versioned token.
ALTER TABLE auth_tokens
  ALTER COLUMN reset_version SET DEFAULT nextval('auth_token_reset_version_seq');

CREATE INDEX IF NOT EXISTS auth_tokens_user_latest_reset_idx
  ON auth_tokens (user_id, reset_version DESC)
  WHERE purpose = 'password_reset' AND consumed_at IS NULL;
