# SprintFlow independent API

Fastify 5 ESM API backed by PostgreSQL. It contains no Base44 SDK or Base44 API calls.

## Run

Run from the repository root after configuring `.env`; see the
[local setup guide](../README.md#executar-localmente).

```bash
npm run db:migrate
npm run dev:api
```

Run `npm run dev:web` in another terminal for the frontend, or use `npm run dev`
to start both. Production uses `npm start`; see the
[production guide](../docs/PRODUCTION.md). The email worker is a separate batch
command (`node server/workers/email-worker.js`). Backup import is not an
installation step; follow the [migration runbook](../docs/MIGRATION_RUNBOOK.md).

Apply every migration before starting the API. Migration
`004_security_hardening.sql` creates the PostgreSQL-backed authentication rate
limit buckets.

Set variables from `.env.example`. `APP_ORIGIN` is the frontend origin;
`API_BASE_URL` must be the public API origin when it differs (especially for
OIDC callbacks). In production, `DATABASE_URL`, a 32+ character
`SESSION_SECRET`, a different 32+ character `ENCRYPTION_KEY`,
`COOKIE_SECURE=true`, and an HTTPS `APP_ORIGIN` are mandatory. Startup aborts
when a production encryption key is missing or is the same value as the session
secret.

`ENCRYPTION_KEY` protects persisted TOTP secrets, phone numbers, OAuth
state/PKCE verifier/nonce, and the short-lived OIDC MFA transfer cookie. The
session secret is reserved for opaque sessions and CSRF binding. Development
may use an ephemeral random encryption key when the variable is absent; that
key changes on restart and must not be used for durable production data.

For a later encryption-key rotation, set the new value in `ENCRYPTION_KEY` and
put the old value in `ENCRYPTION_KEY_PREVIOUS` (comma-separated for more than
one old key). Previous keys are read-only fallbacks; new writes always use
`ENCRYPTION_KEY`. Re-encrypt or remove data that depends on an old key before
retiring it from `ENCRYPTION_KEY_PREVIOUS`.

There is intentionally no fallback to `SESSION_SECRET` for decryption. Data
encrypted by the previous implementation (which used the session secret) must
be recreated after this change: re-enroll TOTP/SMS factors and restart OIDC
sign-in flows. Do not change `ENCRYPTION_KEY` after enrollment unless the
rotation procedure above is followed.

## Authentication

The session cookie contains an opaque random token. PostgreSQL stores only its
SHA-256 hash. The readable CSRF cookie and `x-csrf-token` header must match;
for authenticated sessions they are also bound to the session token. Login,
registration, password request/reset, and the OIDC callback are CSRF exempt.
All other state-changing `/api` requests require the double-submit token.

Email messages and meeting notifications are written to `email_outbox`. They
are not reported as sent until the SMTP worker has actually delivered them.
SMS is available only when both an `SMS_WEBHOOK_URL` and a successful webhook
response exist. No direct carrier integration is included.

## Registration and first administrator

For an empty development database, open `/setup` through the local frontend.
The bootstrap API requires `NODE_ENV=development`, a loopback socket address,
and an empty `users` table. It creates an administrator and session without
SMTP. It is unavailable in production and once any user exists. This is a
separate flow from regular registration.

Self-registration is disabled by default. Set `ALLOW_SELF_REGISTRATION=true`
only when open registration is intentional. With it disabled, password
registration requires a valid invitation token, and OIDC cannot provision a
new account (it may still sign in to an existing account). Registration never
grants `admin` automatically.

Promote a specific account explicitly and idempotently after migrations have
run:

```bash
node server/scripts/promote-admin.js --email admin@example.com
# or
node server/scripts/promote-admin.js --id <user-id>
```

The command requires exactly one target, reports whether the role changed, and
does not select the first user. Running it again for an existing administrator
is a no-op. The command promotes an existing account; it does not create one.

## Rate limiting

Authentication attempt counters are stored in PostgreSQL
(`rate_limit_buckets`), not in process memory. Only keyed digests of the
normalized identity and IP are stored. The following operations are limited:
password login, email OTP verification, email OTP resend, password-reset
request/reset, MFA verification/setup verification, and MFA SMS resend.
Successful credential operations release their reservation without clearing
other failed attempts.

Configure the shared window with `RATE_LIMIT_WINDOW_SECONDS` and the
per-operation thresholds with the `RATE_LIMIT_*_MAX_ATTEMPTS` variables listed
in `.env.example`. A blocked request returns HTTP 429, the standard error
envelope, and a `Retry-After` header.

## MFA and OIDC handoff

MFA challenges are verified under a PostgreSQL transaction with `FOR UPDATE` on
both the challenge and factor. A challenge is consumed only after a valid code
is verified. TOTP counters are compared and updated in the same transaction,
so a counter cannot be reused by another challenge. TOTP/SMS setup and SMS
resend remain supported.

After an OIDC callback that requires MFA, the server redirects to `/mfa`
without a challenge in the query string or fragment. The opaque challenge is
held in a short-lived, HttpOnly `MFA_CHALLENGE_COOKIE_NAME` cookie and is
single-use through the database challenge record. `GET /api/auth/mfa/challenge`
returns only non-secret metadata; the MFA verify/exchange endpoints consume
the cookie-backed challenge.

The only frontend adjustment required for this contract is in
`src/lib/authMfaFlow.js` and `src/pages/Mfa.jsx`: provider sign-in now reads
challenge metadata from the HttpOnly cookie instead of a URL fragment, while
the existing password-login flow continues to use `sessionStorage`. The
backend never puts an OIDC MFA challenge in `sessionStorage` or a URL.

## Main endpoints

- `GET /api/auth/first-admin/status`, `POST /api/auth/first-admin` (local development bootstrap)
- `GET /api/auth/session`, `GET /api/auth/options`
- `POST /api/auth/login`, `register`, `logout`, `verify-otp`, `resend-otp`
- `POST /api/auth/password/forgot`, `POST /api/auth/password/reset`
- `GET /api/auth/oauth/:provider/start`, `GET /api/auth/oauth/:provider/callback`
- `/api/auth/mfa/status`, `verify`, `resend`, `exchange`, `disable`
- `/api/auth/mfa/totp/setup`, `totp/verify`
- `/api/auth/mfa/sms/send-code`, `sms/verify`
- `POST /api/auth/mfa/trusted-devices/clear`
- `/api/entities/:entity/{list,filter,bulk}` and `/:entity/:id`
- `POST /api/functions/:name`
- `POST /api/files`, `GET /api/files/:id`

The entity allowlist is `Project`, `Sprint`, `Task`, `Note`, `Comment`,
`BacklogItem`, `Meeting`, `TaskActivity`, `TimeEntry`, and `User`.

## Backup import

`server/scripts/import-backup.js` reads the JSON file without modifying it and
supports all ten logical collections, upserting those present in the source
backup in one transaction. The reference backup contains only six; the four
missing collections and 27 orphan references remain migration blockers as
described in the [runbook](../docs/MIGRATION_RUNBOOK.md). By
default it prefers `data/backup-sprintflow-2026-11-17.json`; the legacy
`src/data/backup-sprintflow-2026-11-17.json` path remains an explicit
read-only fallback, and an argument can select any JSON source.
It preserves source IDs and timestamps. Missing collections are reported as
missing rather than treated as empty. Unresolved user, owner, creator, and
entity references are preserved verbatim in the imported rows and printed in
the report; they are never replaced with fabricated users or silently dropped.
Invalid IDs and conflicting unique email ownership abort the transaction.

### Task hours baseline

`tasks.real_hours` is the total of two explicit parts: the legacy baseline in
`tasks.legacy_real_hours` plus all `time_entries.hours` for that
task. Migration `003_task_hours_baseline.sql` initializes the baseline from
the residual of existing `real_hours` and entries, and initializes imported
tasks from their source `real_hours`. Adding or deleting an entry therefore
never turns legacy-only hours into zero and never counts the same hours twice.
The baseline and initialization timestamp are retained for auditability.

The same import reads `data/legacy-files/manifest.json` and migrates every
listed legacy file. Before touching the database or destination storage it
validates the manifest count, file size, SHA-256, target user/task and original
source URL. Files are copied to the configured local/S3 adapter with
deterministic IDs derived from their SHA-256. The importer upserts file
metadata and replaces legacy references with stable `/api/files/<id>` URLs in
`tasks[].attachments[].url` and `users[].photo_url`; no Base44 URL remains
active in those fields. The database update and file metadata are atomic. If
storage or metadata persistence fails, the transaction is rolled back and
newly uploaded objects are removed. The JSON report includes every imported
file and hash, or an explicit per-file failure.

The legacy downloads and manifest are read-only inputs and are never moved or
removed. Run all migrations, including `002_legacy_file_metadata.sql`, before
importing. A different manifest can be selected explicitly:

```bash
node server/scripts/import-backup.js [backup.json] --manifest [manifest.json]
```
