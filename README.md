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

Copy `.env.example` to `.env` before running.
