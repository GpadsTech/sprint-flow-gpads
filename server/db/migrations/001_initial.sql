-- Legacy exports contain real orphan owner/creator and test entity IDs.
-- Entity reference columns therefore preserve those IDs verbatim and are not
-- constrained as foreign keys. The importer reports every unresolved value.
-- Operational auth/session/file tables below still use safe user foreign keys.

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text,
  full_name text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  initials text,
  color text DEFAULT '#4A7BC7',
  role_title text,
  cells text[] NOT NULL DEFAULT '{}',
  photo_url text,
  password_hash text,
  email_verified boolean NOT NULL DEFAULT false,
  disabled boolean NOT NULL DEFAULT false,
  disabled_reason text,
  force_password_reset boolean NOT NULL DEFAULT false,
  phone_encrypted text,
  last_login_at timestamptz,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_created_date_idx ON users (created_date DESC);
CREATE INDEX IF NOT EXISTS users_created_by_idx ON users (created_by_id);

CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text,
  color text DEFAULT '#4A7BC7',
  start_date text,
  end_date text,
  members text[] NOT NULL DEFAULT '{}',
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS projects_created_date_idx ON projects (created_date DESC);
CREATE INDEX IF NOT EXISTS projects_created_by_idx ON projects (created_by_id);
CREATE INDEX IF NOT EXISTS projects_members_gin_idx ON projects USING gin (members);

CREATE TABLE IF NOT EXISTS sprints (
  id text PRIMARY KEY,
  name text NOT NULL,
  project_id text,
  start_date text,
  end_date text,
  goal text,
  status text NOT NULL DEFAULT 'planejamento' CHECK (status IN ('planejamento', 'ativa', 'encerrada')),
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS sprints_created_date_idx ON sprints (created_date DESC);
CREATE INDEX IF NOT EXISTS sprints_project_idx ON sprints (project_id);
CREATE INDEX IF NOT EXISTS sprints_created_by_idx ON sprints (created_by_id);

CREATE TABLE IF NOT EXISTS tasks (
  id text PRIMARY KEY,
  sprint_id text,
  title text NOT NULL,
  description text,
  project text,
  cell text CHECK (cell IS NULL OR cell = '' OR cell IN ('gestao', 'ia_ambiental', 'hardware', 'pd', 'aplicacoes_plataforma', 'engenharia_dados')),
  owner_id text,
  owners text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'BACKLOG' CHECK (status IN ('BACKLOG', 'TODO', 'DOING', 'VALIDACAO', 'DONE', 'IMPEDIMENTO')),
  type text NOT NULL DEFAULT 'planejada' CHECK (type IN ('planejada', 'nao_planejada')),
  priority text NOT NULL DEFAULT 'media' CHECK (priority IN ('alta', 'media', 'baixa')),
  complexity numeric(10, 2) NOT NULL DEFAULT 1,
  estimated_hours numeric(12, 2) NOT NULL DEFAULT 0,
  real_hours numeric(12, 2) NOT NULL DEFAULT 0,
  start_date text,
  due_date text,
  original_due_date text,
  completed_date text,
  has_impediment boolean NOT NULL DEFAULT false,
  blocked_hours numeric(12, 2) NOT NULL DEFAULT 0,
  impediment_desc text,
  has_rework boolean NOT NULL DEFAULT false,
  rework_hours numeric(12, 2) NOT NULL DEFAULT 0,
  dod_met boolean NOT NULL DEFAULT false,
  approved boolean NOT NULL DEFAULT false,
  deviation_reason text,
  observations text,
  dependencies text[] NOT NULL DEFAULT '{}',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS tasks_created_date_idx ON tasks (created_date DESC);
CREATE INDEX IF NOT EXISTS tasks_sprint_idx ON tasks (sprint_id);
CREATE INDEX IF NOT EXISTS tasks_owner_idx ON tasks (owner_id);
CREATE INDEX IF NOT EXISTS tasks_created_by_idx ON tasks (created_by_id);
CREATE INDEX IF NOT EXISTS tasks_owners_gin_idx ON tasks USING gin (owners);

CREATE TABLE IF NOT EXISTS notes (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  title text NOT NULL,
  content text,
  author_id text,
  author_name text,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS notes_created_date_idx ON notes (created_date DESC);
CREATE INDEX IF NOT EXISTS notes_project_idx ON notes (project_id);
CREATE INDEX IF NOT EXISTS notes_author_idx ON notes (author_id);

CREATE TABLE IF NOT EXISTS comments (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  author_id text,
  author_name text,
  text text NOT NULL,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS comments_created_date_idx ON comments (created_date DESC);
CREATE INDEX IF NOT EXISTS comments_task_idx ON comments (task_id);
CREATE INDEX IF NOT EXISTS comments_author_idx ON comments (author_id);

CREATE TABLE IF NOT EXISTS backlog_items (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  item_type text NOT NULL DEFAULT 'historia' CHECK (item_type IN ('historia', 'epico')),
  title text NOT NULL,
  user_story text,
  priority text NOT NULL DEFAULT 'media' CHECK (priority IN ('muito_alta', 'alta', 'media', 'baixa')),
  estimate numeric(12, 2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'a_fazer', 'em_analise', 'concluido')),
  parent_id text,
  notes text,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS backlog_created_date_idx ON backlog_items (created_date DESC);
CREATE INDEX IF NOT EXISTS backlog_project_idx ON backlog_items (project_id);
CREATE INDEX IF NOT EXISTS backlog_parent_idx ON backlog_items (parent_id);

CREATE TABLE IF NOT EXISTS meetings (
  id text PRIMARY KEY,
  title text NOT NULL,
  description text,
  start_datetime text NOT NULL,
  end_datetime text,
  type text NOT NULL DEFAULT 'reuniao' CHECK (type IN ('reuniao', 'cerimonia', 'teste', 'entrega', 'campo', 'outro')),
  project_id text,
  location text,
  attendees text[] NOT NULL DEFAULT '{}',
  created_by_name text,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS meetings_created_date_idx ON meetings (created_date DESC);
CREATE INDEX IF NOT EXISTS meetings_project_idx ON meetings (project_id);
CREATE INDEX IF NOT EXISTS meetings_created_by_idx ON meetings (created_by_id);

CREATE TABLE IF NOT EXISTS task_activities (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  task_title text,
  user_id text,
  user_name text,
  action text NOT NULL CHECK (action IN ('moved', 'created', 'updated', 'commented', 'attached', 'dependency_added')),
  from_status text,
  to_status text,
  details text,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS activities_created_date_idx ON task_activities (created_date DESC);
CREATE INDEX IF NOT EXISTS activities_task_idx ON task_activities (task_id);
CREATE INDEX IF NOT EXISTS activities_user_idx ON task_activities (user_id);

CREATE TABLE IF NOT EXISTS time_entries (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  task_title text,
  user_id text,
  user_name text,
  hours numeric(12, 2) NOT NULL DEFAULT 0 CHECK (hours >= 0),
  entry_date text,
  note text,
  is_sample boolean NOT NULL DEFAULT false,
  created_date timestamptz NOT NULL DEFAULT now(),
  updated_date timestamptz NOT NULL DEFAULT now(),
  created_by_id text,
  created_by jsonb
);
CREATE INDEX IF NOT EXISTS time_entries_created_date_idx ON time_entries (created_date DESC);
CREATE INDEX IF NOT EXISTS time_entries_entry_date_idx ON time_entries (entry_date DESC);
CREATE INDEX IF NOT EXISTS time_entries_task_idx ON time_entries (task_id);
CREATE INDEX IF NOT EXISTS time_entries_user_idx ON time_entries (user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  token_hash char(64) NOT NULL UNIQUE,
  csrf_token_hash char(64) NOT NULL,
  user_agent text,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('email_verification', 'password_reset', 'invitation')),
  token_hash char(64) NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_tokens_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auth_tokens_user_purpose_idx ON auth_tokens (user_id, purpose, created_at DESC);

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id text PRIMARY KEY,
  provider text NOT NULL,
  provider_subject text NOT NULL,
  user_id text NOT NULL,
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_accounts_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT oauth_accounts_provider_subject_unique UNIQUE (provider, provider_subject)
);
CREATE INDEX IF NOT EXISTS oauth_accounts_user_idx ON oauth_accounts (user_id);

CREATE TABLE IF NOT EXISTS oauth_transactions (
  id text PRIMARY KEY,
  provider text NOT NULL,
  state_hash char(64) NOT NULL UNIQUE,
  state_encrypted text NOT NULL,
  code_verifier_encrypted text NOT NULL,
  nonce_encrypted text NOT NULL,
  return_to text NOT NULL DEFAULT '/',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oauth_transactions_expires_idx ON oauth_transactions (expires_at);

CREATE TABLE IF NOT EXISTS mfa_factors (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  type text NOT NULL CHECK (type IN ('totp', 'sms')),
  secret_encrypted text,
  phone_encrypted text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'enabled', 'disabled')),
  last_used_counter bigint,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mfa_factors_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS mfa_factors_one_enabled_type_idx ON mfa_factors (user_id, type) WHERE status = 'enabled';
CREATE INDEX IF NOT EXISTS mfa_factors_user_idx ON mfa_factors (user_id, status);

CREATE TABLE IF NOT EXISTS mfa_challenges (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  factor_id text,
  purpose text NOT NULL CHECK (purpose IN ('login', 'setup', 'disable', 'oauth')),
  challenge_token_hash char(64) NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mfa_challenges_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT mfa_challenges_factor_fk FOREIGN KEY (factor_id) REFERENCES mfa_factors(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS mfa_challenges_user_idx ON mfa_challenges (user_id, purpose);

CREATE TABLE IF NOT EXISTS trusted_devices (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  device_hash char(64) NOT NULL UNIQUE,
  user_agent text,
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trusted_devices_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS trusted_devices_user_idx ON trusted_devices (user_id);

CREATE TABLE IF NOT EXISTS files (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  storage_driver text NOT NULL CHECK (storage_driver IN ('local', 's3')),
  storage_key text NOT NULL,
  name text NOT NULL,
  mime_type text NOT NULL,
  size bigint NOT NULL CHECK (size >= 0),
  entity_type text,
  entity_id text,
  created_date timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT files_owner_fk FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS files_owner_idx ON files (owner_id, created_date DESC);

CREATE TABLE IF NOT EXISTS email_outbox (
  id text PRIMARY KEY,
  to_email text NOT NULL,
  subject text NOT NULL,
  html text NOT NULL,
  text_body text,
  template text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_outbox_pending_idx ON email_outbox (status, available_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id text PRIMARY KEY,
  actor_user_id text,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_actor_fk FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events (entity_type, entity_id);
