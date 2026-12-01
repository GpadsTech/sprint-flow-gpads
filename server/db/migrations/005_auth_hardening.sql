-- Authentication hardening follow-up.
--
-- OIDC login transactions are bound to the browser that started the flow, so a
-- callback URL that leaks to another browser can no longer be replayed.
ALTER TABLE oauth_transactions
  ADD COLUMN IF NOT EXISTS browser_hash char(64);

-- Trusted devices are bound to a random, revocable cookie token and to the
-- MFA factor that was verified, instead of only to a user-agent digest.
ALTER TABLE trusted_devices
  ADD COLUMN IF NOT EXISTS factor_id text;

ALTER TABLE trusted_devices
  ADD COLUMN IF NOT EXISTS token_hash char(64);

CREATE UNIQUE INDEX IF NOT EXISTS trusted_devices_token_hash_unique
  ON trusted_devices (token_hash)
  WHERE token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS trusted_devices_token_idx
  ON trusted_devices (user_id, token_hash);
