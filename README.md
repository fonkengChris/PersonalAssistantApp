# Personal Assistant App

Keeps two rhythms from slipping: staying in touch with the people you love, and having money in the right account before each bill leaves. See `CLAUDE.md` for decisions and rules, `development-plan.md` for the stages, and `tech-stack.md` for libraries.

## Layout

```
apps/web         React + Vite web app (installable later)
apps/server      Hono API + scheduler on Bun
packages/shared  Shared types, schemas and planner logic
```

## Requirements

- Bun 1.3+
- PostgreSQL installed locally (needed from Stage 1)

## Commands

| Command             | What it does                                                                   |
| ------------------- | ------------------------------------------------------------------------------ |
| `bun install`       | Install dependencies and the git pre-commit hook                               |
| `bun dev`           | Server on http://localhost:3000, web on http://localhost:5173 (proxies `/api`) |
| `bun run build`     | Build the server and web app                                                   |
| `bun run test`      | Run all tests                                                                  |
| `bun run lint`      | Lint and format check (Biome)                                                  |
| `bun run format`    | Fix lint and formatting                                                        |
| `bun run typecheck` | Type-check every package                                                       |

Copy `.env.example` to `.env` and `.env.test.example` to `.env.test` before running.

## Sign-in

Better Auth handles accounts (email + password, and passkeys) at `/api/auth`. Everything else under `/api` needs a session, and route code reads and writes data only through `forUser(db, userId)` (`apps/server/src/db/scoped.ts`), which filters every query by the signed-in user.

- Set `BETTER_AUTH_SECRET` in `.env` (`openssl rand -base64 32`).
- Open http://localhost:5173 (not :3000): the browser origin must match `BETTER_AUTH_URL` for cookies and passkeys.
- Passkeys need `localhost` or HTTPS, so a phone on your LAN over plain http can't use them in development.
- In production, set `SIGNUP_ALLOWLIST` to your email so nobody else can create an account.
- After upgrading Better Auth or adding a plugin, run `bun run --filter @pa/server auth:tables` and compare with `apps/server/src/db/schema/auth.ts`.

## Local database

Development uses a natively installed PostgreSQL (no Docker). Production uses Render Postgres on the same major version (19).

The app connects over the local Unix socket as your own OS user, so no password or extra role is needed:

```sh
createdb pa_dev
createdb pa_test
bun run db:migrate   # apply migrations to pa_dev
bun run db:seed      # fake user (dev@example.com), 24 people, 9 bills; safe to re-run
```

`pa_test` is wiped and rebuilt by the database tests on every `bun run test`. Never point `TEST_DATABASE_URL` at a database you care about.

If your role can't create databases, run `sudo -u postgres createuser --createdb $USER` once.

| Command               | What it does                                                         |
| --------------------- | -------------------------------------------------------------------- |
| `bun run db:generate` | Create a migration from schema changes (`apps/server/src/db/schema`) |
| `bun run db:migrate`  | Apply pending migrations                                             |
| `bun run db:seed`     | Replace the seed user's data with fresh fake data                    |
| `bun run db:studio`   | Browse the data in Drizzle Studio                                    |

Migrations live in `apps/server/drizzle/` and are committed. Never edit an applied migration; generate a new one.
