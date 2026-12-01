# AGENTS.md

## Project Context

SprintFlow runs on React and Vite, a Fastify API, and PostgreSQL. Start with `README.md` for setup, environment variables, and deployment.

## Key Files

- `src/`: frontend application source.
- `src/api/client.js`: same-origin HTTP client for `/api`.
- `vite.config.js`: Vite setup and API proxy.
- `server/routes/`: API routes.
- `server/db/migrations/`: PostgreSQL schema migrations.
- `.env.example`: configuration template. Keep local `.env` values and secrets out of version control.

## Working Notes

- Use `npm run dev` to start the frontend and API together. Use `npm run dev:web` or `npm run dev:api` to start them separately.
- Apply pending migrations with `npm run db:migrate`. Add a new migration for schema changes instead of editing an applied migration.
- Run `npm run check` before finishing code changes.
- Use `docs/MIGRATION_RUNBOOK.md` for legacy data and backup procedures.
