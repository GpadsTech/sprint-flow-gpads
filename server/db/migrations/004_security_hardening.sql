-- Authentication attempt counters are shared PostgreSQL state, never process memory.
-- Only keyed digests are stored; email addresses, reset tokens and MFA challenge
-- tokens cannot be recovered from these rows.
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  action text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('ip', 'identity')),
  subject_hash char(64) NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (action, scope, subject_hash)
);

CREATE INDEX IF NOT EXISTS rate_limit_buckets_expiry_idx
  ON rate_limit_buckets (action, expires_at);
