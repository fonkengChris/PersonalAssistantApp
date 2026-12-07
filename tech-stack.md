# Tech stack: Personal Assistant App

This file lists the technologies and libraries for each layer, why each one was chosen, and what to avoid. It goes with `CLAUDE.md` and the spec ("Personal Assistant App - Spec v0.1"). Where they differ, `CLAUDE.md` wins.

> Versions change quickly. Check the current major version of each library when you install it, and pin versions in `package.json`.

---

## 1. Overview

| Layer                | Choice                                                     | Why                                                              |
| -------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| Language             | TypeScript (strict) everywhere                             | One language; types shared between frontend and backend          |
| Monorepo             | Bun workspaces                                             | Shared `packages/shared` for types and validation                |
| Frontend             | React + Vite + vite-plugin-pwa                             | Installable app on Android, desktop and (later) iPhone           |
| Routing              | TanStack Router                                            | Type-safe routes and search params                               |
| Server state         | TanStack Query                                             | Caching, refetching, offline-friendly mutations                  |
| API calls            | Hono RPC client (`hc`); `ky` or `axios` only as a fallback | End-to-end types with no code generation                         |
| Validation           | Zod (shared)                                               | One schema validates forms, API input and env vars               |
| UI                   | Tailwind CSS + shadcn/ui (Radix) + lucide-react            | Fast, accessible, you own the components                         |
| Forms                | React Hook Form + Zod resolver                             | Little boilerplate, shared schemas                               |
| Dates and time zones | Luxon (or Temporal when your targets support it)           | IANA time zones and clock changes handled correctly              |
| Backend runtime      | Bun                                                        | Runs TypeScript directly; Hono keeps a switch to Node cheap      |
| HTTP framework       | Hono                                                       | Small, fast, typed, works on Bun and Node                        |
| Database             | PostgreSQL 16+                                             | Relational data, reliable, needed by pg-boss                     |
| ORM / migrations     | Drizzle ORM + drizzle-kit                                  | Typed SQL, readable migrations                                   |
| Auth                 | Better Auth                                                | Email + password and passkeys; Drizzle adapter                   |
| Jobs / scheduler     | pg-boss                                                    | Cron and queued jobs stored in Postgres                          |
| Push                 | web-push (VAPID)                                           | Standard Web Push from your own server                           |
| Email                | Resend + React Email                                       | Simple API, templates written as React (first needed in Stage 8) |
| Logging              | pino                                                       | Fast structured logs                                             |
| Errors               | Sentry (frontend + backend)                                | Know when something breaks                                       |
| Testing              | Vitest, bun test, Playwright, MSW                          | Unit, API and end-to-end tests                                   |
| Lint / format        | Biome (or ESLint + Prettier)                               | One fast tool                                                    |
| Hosting              | Render (paid web service + Render Postgres)                | Always on; automatic HTTPS; managed database; little to maintain |
| CI                   | GitHub Actions                                             | Lint, typecheck, test, build, deploy                             |

---

## 2. Repository layout

```
pa-app/
├─ apps/
│  ├─ web/            # React app (Vite, installable)
│  └─ server/         # Hono API + scheduler (Bun or Node)
├─ packages/
│  └─ shared/         # Zod schemas, shared types, planner logic, date helpers
├─ Dockerfile         # Render build only (Bun server + built web app)
├─ render.yaml        # Render blueprint: web service, Postgres, cron jobs
├─ CLAUDE.md
├─ tech-stack.md
└─ package.json       # workspaces, root scripts
```

**Why a shared package:** the planner's scoring and due-ratio maths, the Zod schemas and the date helpers are used by both the backend (scheduler) and the frontend (previews such as "your rhythms need 4.4 h a week"). Write them once and test them once.

---

## 3. Frontend (`apps/web`)

### Core

- **React** (current major) + **TypeScript** in strict mode.
- **Vite** for development and builds.
- **vite-plugin-pwa** (uses Workbox under the hood):
  - Generates the web app manifest (name, icons, theme colour, `display: standalone`).
  - Service worker strategy: `injectManifest`, because you need custom code for `push` and `notificationclick` events.
  - Precaches the app shell so it opens offline.

### Routing

- **TanStack Router**: fully typed routes and search params (e.g. `/people?circle=inner&status=overdue`).
- Alternative: **React Router** if you already know it well.

### Data fetching and API calls

- **Recommended: Hono RPC client (`hc`)**. The server exports its route types (`export type AppType = typeof routes`), and the web app calls `hc<AppType>(baseUrl)`. You get autocomplete and type errors for every endpoint, request body and response, with no OpenAPI and no code generation.
- **TanStack Query** wraps those calls: caching, background refetching, loading and error states, optimistic updates (e.g. ticking "contacted" updates the UI instantly).
- **About axios:** it isn't required. Browsers and Bun/Node have `fetch`, and `hc` sits on top of it. Reach for **ky** (small fetch wrapper with retries and hooks) or **axios** only if you call third-party APIs that the RPC client doesn't cover and you want interceptors. Don't mix several HTTP clients in the app.
- Send cookies with requests (`credentials: 'include'`) for Better Auth sessions.

### State

- Server data lives in **TanStack Query**. Don't copy it into another store.
- Small UI-only state (open dialogs, the current draft plan): React state, or **Zustand** if it needs to be shared across pages.

### UI

- **Tailwind CSS** (v4) for styling.
- **shadcn/ui**: copy-in components built on **Radix UI** primitives (dialogs, dropdowns, tabs), accessible by default.
- **lucide-react** for icons.
- **sonner** for toasts ("Marked as contacted. Undo").
- **@dnd-kit** later, for dragging people between slots in the weekly plan.
- **Recharts** later, for simple charts (monthly contact summary).

### Forms and validation

- **React Hook Form** + **@hookform/resolvers/zod**, using schemas from `packages/shared`.
- **libphonenumber-js** to parse and store numbers in E.164 format (`+447700900123`). This is essential for `wa.me` links and Tasker matching.

### Dates and time zones

- **Luxon**: first-class IANA time zone support (`DateTime.now().setZone('Africa/Accra')`). Handles clock changes, and its API is clear.
- **Temporal** (the new built-in JS date API) is the long-term answer. Use it, or `@js-temporal/polyfill`, once the browsers and runtime you target support it.
- Avoid **Moment.js** (legacy). `date-fns` + `date-fns-tz` also works, but time-zone handling is clumsier.

### Phone and browser APIs

- **Contact Picker API** (`navigator.contacts.select`) for importing people. Android Chrome only, so feature-detect it and fall back to manual entry.
- **Notifications + Push API** through the service worker.
- **Deep links:** `tel:+44…`, `sms:+44…`, `https://wa.me/447700900123` (digits only, no `+`).
- **Badging API** (`navigator.setAppBadge`) to show the number of people due on the app icon, where supported.

---

## 4. Backend (`apps/server`)

### Runtime and framework

- **Bun**. If a library misbehaves on Bun, switch to Node 22+ LTS; Hono code doesn't change.
- **Hono** with:
  - `@hono/zod-validator`: validate request bodies and queries with shared Zod schemas.
  - Built-in middleware: `cors`, `secureHeaders`, `logger` (or pino), `timing`.
  - **hono-rate-limiter** on auth and webhook routes.
- Node only: `@hono/node-server` adapter.

### Database

- **PostgreSQL 16+**: installed natively for development (e.g. `apt install postgresql`, separate `pa_dev` and `pa_test` databases); Render Postgres in production. Use the same major version in both.
- **Drizzle ORM**: schema in TypeScript, typed queries, relations.
- **drizzle-kit**: generate and run migrations (`drizzle-kit generate`, `drizzle-kit migrate`). Commit migrations to git.
- Driver: **postgres** (postgres.js), or **pg** (node-postgres). pg-boss uses `pg` internally, so using `pg` for both keeps it to one driver. Bun's built-in `Bun.sql` is another option if you stay on Bun.
- **User scoping:** a helper such as `forUser(userId)` that every query goes through. Optionally add Postgres row-level security later as a second safety net.

### Authentication

- **Better Auth**, with:
  - Drizzle adapter (stores its users and sessions tables in your database).
  - Email + password. (No magic links in v1: they would need email working before the auth stage.)
  - **Passkeys** plugin: very convenient on phones.
  - HTTP-only, secure, `SameSite=Lax` cookies. If the web app and API are on different subdomains, configure the cookie domain and CORS `credentials`.
- Don't build your own auth or store passwords yourself.

### Jobs and scheduling

- **pg-boss**: jobs live in Postgres, so they survive restarts and run only once even if two workers start.
  - `boss.schedule('tick', '*/5 * * * *')`: every 5 minutes, find bill warnings due (Stage 6) and slots starting now (Stage 14), then queue sends.
  - `boss.schedule('weekly-plan', '0 18 * * 0', …, { tz: 'Europe/London' })`: build Sunday's plan and email digest.
  - `boss.schedule('payday', …)`: generated from the user's payday rule (the 28th, previous working day if needed).
  - `boss.schedule('refresh-bank-holidays', …)`: weekly GOV.UK feed refresh into `bank_holidays`.
  - Separate queues for `send-push` and `send-email`, with retries and backoff.
- Before sending, insert into `reminders_sent` (unique key). If the insert conflicts, skip: it was already sent.
- Record each run in `scheduler_runs` (job, start, finish, status, error).
- **Dead man's switch:** ping **healthchecks.io** (or similar) after each tick. You get alerted if the scheduler stops.

### Push notifications

- **web-push** library:
  - Generate VAPID keys once (`npx web-push generate-vapid-keys`) and store them as env vars.
  - Save each device's subscription (endpoint and keys) in `push_subscriptions`.
  - On a `404` or `410` response, delete that subscription.
  - Payload: title, body, URL to open, and action buttons ("Call", "Later"). The service worker's `notificationclick` handler opens the right screen or link.
- iPhone: Web Push works only once the app is added to the home screen. Show a hint to iOS users.

### Email

- **Resend** (simple API, generous free tier) or **Postmark** (excellent delivery).
- **React Email** for templates (weekly digest, payday plan) written as React components.
- Set up SPF, DKIM and DMARC on your sending domain so emails don't land in spam.

### Tasker / MacroDroid webhook

- `POST /hooks/call-ended` with header `Authorization: Bearer <per-user token>`. Store only a hash of the token in `user_settings`.
- Body: `{ number, durationSec, direction, endedAt }`, validated with Zod. Normalise the number with libphonenumber-js and match it to a person.
- Rate limited; the token can be rotated from Settings.

### UK specifics

- **Bank holidays:** fetch the official GOV.UK feed (`https://www.gov.uk/bank-holidays.json`) weekly, cache it in the database, and use it to move direct-debit dates to the next working day.
- Currency: store money as **integer pence** (`amount_pence`), never as floating point. Format with `Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })`. Add a `currency` column now so other users can use other currencies later.

### Config and logging

- **Env validation:** Zod schema for `process.env`, checked at startup (or `@t3-oss/env-core`). The app refuses to start with missing secrets.
- **pino** for JSON logs; `pino-pretty` in development.
- **Sentry** SDK on the server and in the web app.

---

## 5. Shared package (`packages/shared`)

- Zod schemas: person, bill, account, time slot, contact log, webhook payloads.
- Types inferred from them (`z.infer<typeof PersonSchema>`).
- **Planner logic as pure functions** (easy to unit test):
  - `applyContact(person, contact)` returns the new `clock_started_at` (call: full reset; text to a call-mode person: 40%)
  - `dueRatio(person, now)`
  - `capacityCheck(people, slots)` returns required vs available minutes.
  - `scoreCandidates(people, slot, now)`
  - `fillSlot(candidates, minutes)`
  - `nextCollectionDate(bill, holidays)`
- Date helpers built on Luxon (time-zone overlap of a slot with a person's acceptable hours).

---

## 6. Testing

| Kind       | Tool                                                    | What to test                                                                                 |
| ---------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Unit       | **Vitest** (or `bun test`)                              | Planner maths, due ratios, collection dates (31st in February, bank holidays, clock changes) |
| API        | **bun test** / Vitest + Hono's `app.request()`          | Routes, auth, user scoping (user A can never read user B's data)                             |
| Frontend   | Vitest + **Testing Library** + **MSW**                  | Components and flows with mocked API responses                                               |
| End to end | **Playwright**                                          | Sign in, add a person, log a call, see the Today screen update                               |
| DB         | Real local Postgres (`pa_test` database, reset per run) | Migrations apply cleanly; unique keys stop duplicate sends                                   |

Fake the clock in tests (`vi.useFakeTimers()` / Luxon `Settings.now`) so time-zone and schedule tests always give the same result.

---

## 7. Tooling and quality

- **TypeScript** `strict: true`, `noUncheckedIndexedAccess: true`.
- **Biome** for lint and format in one fast tool (or ESLint + Prettier if you prefer).
- **Husky + lint-staged** (or lefthook) for pre-commit checks.
- **Conventional commits**, optional but helpful for changelogs.
- `.env.example` committed; real `.env` never committed.

---

## 8. Hosting and deployment

### Render (chosen)

- **One web service** on a **paid instance**. The free tier spins down after a period with no traffic, which would stop pg-boss and miss reminders. Check Render's current pricing when setting up.
- Built from a **Dockerfile** (official `oven/bun` image), because Render has no native Bun runtime. The image builds the web app and the server; Hono serves the static web app and the API under `/api` from one origin, so Better Auth cookies are first-party.
- **Render Postgres** on a paid plan (free databases expire). Pick the same major version as local Postgres.
- **Pre-deploy command:** `drizzle-kit migrate`, so migrations run before the new version takes traffic.
- **Health check path** (e.g. `/api/health`) so Render restarts the service if it hangs; healthchecks.io still watches the scheduler.
- **Backups:** Render Postgres paid plans include backups; add a nightly encrypted `pg_dump` to **Cloudflare R2** or **Backblaze B2** from a **Render cron job** as an independent copy. Test a restore once.
- Record the setup in `render.yaml` (blueprint) so it can be recreated.
- Don't use `onrender.com` subdomains for separate web and API services: it's a public suffix, so cookies between them are third-party. One service, one origin avoids this.

### Fallback

- A VPS with Docker Compose + Caddy, or Railway / Fly.io. The Dockerfile keeps a move cheap.

### CI/CD (GitHub Actions)

1. Install, lint, typecheck, unit + API tests (against a Postgres service container in CI).
2. Build web and server.
3. Render auto-deploys `main` once checks pass ("After CI checks pass" setting); its pre-deploy command runs migrations.
4. Optional Playwright run against a Render preview environment.

### Domains

- One custom domain (e.g. `pa.yourdomain`) pointed at the Render service, serving the web app and `/api`. The `*.onrender.com` URL works until then.

---

## 9. Security checklist

- HTTPS everywhere; HSTS through `secureHeaders`.
- Better Auth sessions in HTTP-only secure cookies; CSRF protection on state-changing routes.
- Every query scoped by `user_id`; tests prove it.
- Rate limiting on auth and webhook endpoints.
- Store no bank account numbers or card details, only account names.
- Secrets in env vars, never in git. Rotate the VAPID key and webhook tokens if leaked.
- Back up the database, and encrypt the backups.

---

## 10. Later, if it grows

| Need                  | Add                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| App-store apps        | React Native + **Expo** (reuse `packages/shared`), **Expo Notifications**                                       |
| Calendar availability | Google Calendar API (free/busy), Microsoft Graph                                                                |
| AI features           | Anthropic API (Claude) for natural-language entry ("Netflix £10.99 on the 14th") and drafting check-in messages |
| Bank data             | Open Banking via TrueLayer or Plaid (needs regulatory thought)                                                  |
| Heavier queues        | Redis + BullMQ, only if pg-boss becomes a bottleneck                                                            |
| Analytics             | PostHog (privacy-friendly, self-hostable)                                                                       |

---

## 11. Install cheat sheet (reference)

**Web:**
`react react-dom @tanstack/react-router @tanstack/react-query hono zod react-hook-form @hookform/resolvers luxon libphonenumber-js lucide-react sonner zustand`
dev: `vite @vitejs/plugin-react vite-plugin-pwa tailwindcss @tailwindcss/vite typescript @types/luxon vitest @testing-library/react msw @playwright/test`

**Server:**
`hono @hono/zod-validator zod drizzle-orm pg pg-boss better-auth web-push resend @react-email/components luxon libphonenumber-js pino hono-rate-limiter @sentry/bun` (or `@sentry/node` + `@hono/node-server` on Node)
dev: `drizzle-kit @types/pg @types/web-push @types/luxon pino-pretty typescript`

(`hono` is in the web app only for its RPC client `hc`.)
