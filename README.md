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

| Command                | What it does                                                                   |
| ---------------------- | ------------------------------------------------------------------------------ |
| `bun install`          | Install dependencies and the git pre-commit hook                               |
| `bun dev`              | Server on http://localhost:3000, web on http://localhost:5173 (proxies `/api`) |
| `bun run build`        | Build the server and web app                                                   |
| `bun run test`         | Run all tests                                                                  |
| `bun run lint`         | Lint and format check (Biome)                                                  |
| `bun run format`       | Fix lint and formatting                                                        |
| `bun run typecheck`    | Type-check every package                                                       |
| `bun run e2e`          | End-to-end tests in a phone-sized Chromium (see below)                         |
| `bun run backup:check` | Back up the dev database, restore it into a scratch one, compare               |

Copy `.env.example` to `.env` and `.env.test.example` to `.env.test` before running.

## Sign-in

Better Auth handles accounts (email + password, and passkeys) at `/api/auth`. Everything else under `/api` needs a session, and route code reads and writes data only through `forUser(db, userId)` (`apps/server/src/db/scoped.ts`), which filters every query by the signed-in user.

- Set `BETTER_AUTH_SECRET` in `.env` (`openssl rand -base64 32`).
- Open http://localhost:5173 (not :3000): the browser origin must match `BETTER_AUTH_URL` for cookies and passkeys.
- Passkeys need `localhost` or HTTPS, so a phone on your LAN over plain http can't use them in development.
- **Sign-up is closed** (`SIGNUP=closed`, the default; tests and e2e use `open`). Make yourself an admin with `bun run admin:make you@example.com "Your Name"`: it promotes an existing account, or creates one and prints a one-time link to choose the password. Nothing in the app can grant admin.
- **Users** (My account → Users, `/users`, admins only): add someone by name and email. They get a welcome link (valid a week, once) to choose their own password; it's emailed and also shown to you to copy, since until Stage 18 Resend only delivers to your own address. A new link can be made only while they haven't set a password, so an admin can't take over an account. Admins can switch an account off (signs them out, stops their reminders) or delete it, and see names, emails and status only, never anyone's data. Impersonation, setting passwords and changing roles are not allowed.
- **My account** (Settings → My account, `/account`): change your password (optionally signing out your other devices), add or remove passkeys, sign out.
- **Forgot your password?** on the sign-in screen emails a one-time link (valid for an hour) to `/reset-password`; using it signs out every device. It needs `RESEND_API_KEY`; until your own domain is set up (Stage 18), Resend's test sender only delivers to your Resend account's address. With email off in development, the link is printed in the server log instead. Rate limited to 5 requests an hour per address, and the answer is the same whether or not the account exists.
- After upgrading Better Auth or adding a plugin, run `bun run --filter @pa/server auth:tables` and compare with `apps/server/src/db/schema/auth.ts`.

## Web app

React + Vite, with TanStack Router (file-based routes in `apps/web/src/routes`, route tree generated into `routeTree.gen.ts`), TanStack Query over Hono's typed client (`apps/web/src/lib`), and Tailwind + shadcn/ui (`bunx --bun shadcn@latest add <component>` from `apps/web`). Signed-in screens live under `routes/_app/`, whose layout redirects to `/sign-in` without a session.

## On your phone (development)

Plug in your Android phone with USB debugging on, then:

```sh
adb reverse tcp:5173 tcp:5173   # phone's localhost:5173 -> this computer
```

Open `http://localhost:5173` in Chrome on the phone. Because it's `localhost`, the phone treats it as secure: sign-in, passkeys, installing the app and push all work. `adb pair` lets this work over Wi-Fi.

## Installing the app and notifications

The web app is installable (manifest + service worker in `apps/web/src/sw.ts`, via vite-plugin-pwa). The service worker also runs under `bun dev`, so you can install from the dev server: Chrome's menu > "Install app" (or "Add to Home screen" on Android), or the Install card in Settings.

Push needs a VAPID key pair in `.env`:

```sh
bun run push:keys    # prints VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY; paste them into .env
```

Set `VAPID_SUBJECT=mailto:<your email>`, restart `bun dev`, then in Settings tap "Turn on for this device" and "Send a test notification". Without keys, push is simply off. Keep one pair per environment: a new pair means every device has to turn notifications on again. Subscriptions the push service reports gone (404/410) are deleted automatically.

App icons are generated from `apps/web/public/icon.svg` with `bun run --filter @pa/web icons`.

## Scheduler and reminders

The server runs a pg-boss scheduler in the same process (jobs live in Postgres, schema `pgboss`):

| Job                     | When                 | Does                                                                                                                                                     |
| ----------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tick`                  | every 5 minutes      | bill warnings, manual-bill nudges, renewals, trial ends, payday (outside quiet hours); slot reminders; the Sunday week-ahead; birthdays; monthly summary |
| `nightly`               | 03:15 London         | rolls bill dates a year ahead, prunes the run log                                                                                                        |
| `refresh-bank-holidays` | Mondays 03:30 London | refreshes the GOV.UK feed, then re-dates bills                                                                                                           |

Direct debits get one warning (3 days ahead by default; covered accounts on the payday plan stay quiet). Bills you pay yourself get a daily nudge until marked paid (up to 7 days after the due date). Renewals come 4 weeks ahead, trial ends 3 days ahead, and on payday a summary of what to move into each account. Each reminder is claimed in `reminders_sent` before it's sent, so two servers (or a retried job) never send it twice. Every run is logged in `scheduler_runs`; Settings shows when reminders were last checked and warns if ticks have stopped.

**People reminders:** as each of your weekly slots starts (from 5 minutes before, or up to 30 minutes late after a missed tick), one notification names its people, their local time if they're abroad, and has Call/Message buttons for the first two. Slots are times you chose, so these ring even during quiet hours. On Sunday from 18:00 (your time) a "Your week ahead" notification sums up the plan ("6 calls and 9 messages across 5 slots"); it waits out quiet hours and catches up until Monday midday. Both are claimed in `reminders_sent`, so each goes once.

**Context and slips (Stage 15):** slot notifications and Today show something to talk about: follow-ups (from the Person screen, or noted while logging a contact) and the note from last time. A follow-up with a date ("ask about the interview, from the 15th") boosts the person from that date; logging a contact offers to tick off the ones you talked about. Birthdays and anniversaries get a notification 3 days ahead and another on the day (with a ready-made message), outside quiet hours. A call nobody answered sets that plan item aside and plans a retry in the first suitable slot from the next day, with an optional "tried to call" message. In the first days of each month a quiet summary says how many of your people you spoke to. If slots keep slipping for two weeks, Today brings back the capacity check rather than nagging.

**Automatic call logging (Stage 16, optional):** Settings → "Automatic call logging" makes a token (shown once; only its SHA-256 hash is stored) and shows a setup guide. Tasker or MacroDroid posts `POST /api/hooks/call-ended` with `Authorization: Bearer <token>` and a JSON body: `number` (any format), `direction` (`in`/`out`), and `durationSec` (or `answered`, or `missed`); `endedAt` (ISO or Unix seconds) and `channel` (`phone`/`whatsapp`) are optional. Calls under 15 seconds count as not getting through. Numbers not in the app are ignored and not stored. A call logged both ways is kept once: a manual entry wins and keeps Tasker's duration. Rate limited to 30 posts a minute per token, and 10 wrong tokens per 10 minutes per address. In development, connect the phone by USB and run `adb reverse tcp:3000 tcp:3000`, then post to `http://localhost:3000/api/hooks/call-ended`. To try it from the computer:

```sh
curl -X POST http://localhost:3000/api/hooks/call-ended \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"number":"07700 900123","direction":"out","durationSec":300}'
```

**Weekly email:** on Sunday from 18:00 (your time zone) the tick emails you the week's bills, the people plan slot by slot with any birthdays and anniversaries, plus the payday plan when payday falls in that week. It's sent once (claimed in `reminders_sent`), and catches up until Monday midday if the server was down. Set `RESEND_API_KEY` in `.env` (from resend.com) and restart. Until your own domain is set up (Stage 18), the default sender `onboarding@resend.dev` only delivers to the email address on your Resend account, so sign in to the app with that same address. Settings has "Send this week's email to me now" and an on/off switch; every email has an unsubscribe link (and one-click List-Unsubscribe headers).

**Alerts when it stops:** create a check on healthchecks.io (period 5 minutes, grace 10 minutes), put its ping URL in `HEALTHCHECKS_PING_URL`, and restart. Each tick pings it; a failed tick pings `/fail`; no pings (server stopped) sets off the alert.

`SCHEDULER=off` runs a process without the scheduler (only if another process runs it).

## End-to-end tests

`bun run e2e` builds the web app, starts the real server on http://localhost:3100 against its own database (`pa_test_e2e`, created and reset on each run; set `E2E_DATABASE_URL` to use another), and drives it in a Pixel 7-sized Chromium: create an account, sign out and back in using the keyboard, add an account and a bill, add a person, log a call, and switch to dark mode. Every main screen (and the logging sheet) is then scanned with axe for WCAG 2.2 AA problems, in light and dark. First time only: `bunx playwright install chromium --only-shell`. CI runs them in their own job; on failure the report and traces are uploaded as an artifact (`bunx playwright show-trace <trace.zip>`).

## Backups

```sh
BACKUP_PASSPHRASE=... scripts/backup.sh "$DATABASE_URL" backups/      # → backups/pa-<time>.dump.gpg
BACKUP_PASSPHRASE=... scripts/restore.sh backups/pa-<time>.dump.gpg "$TARGET_URL" --yes
```

A backup is `pg_dump` (custom format) encrypted with GnuPG (AES-256) from `BACKUP_PASSPHRASE`; nothing unencrypted is written to disk. Make the passphrase with `openssl rand -base64 32` and keep it in your password manager, apart from the backups: without it they can't be restored. Restore needs an existing database (`createdb`), overwrites everything in it, and runs in one transaction, so it either fully works or changes nothing. `bun run backup:check` proves the whole round trip on your dev database (it's only read): backup, restore into a scratch database, same row count in every table, and a wrong passphrase refused. In production the Render cron job `pa-backup` (`Dockerfile.backup`, `apps/server/src/scripts/backup-nightly.ts`) runs it nightly and uploads to R2/B2, keeping 30 days; see `deployment.md`.

## Security

- Every response carries secure headers: a strict Content-Security-Policy (scripts, fonts and images only from the app itself), HSTS, `nosniff`, no framing, a tight Referrer-Policy and Permissions-Policy. In production, plain HTTP is redirected to HTTPS.
- Cross-site request forgery: changes (`POST`/`PATCH`/`DELETE`) carrying another site's `Origin` are refused; session cookies are also `SameSite=Lax` and HTTP-only.
- Rate limits: sign-in 10 per 5 minutes and sign-up 5 an hour per address (Better Auth, off in tests); 600 API requests a minute per user; the Tasker webhook as above.
- Every route is user-scoped (rule 4). `apps/server/src/security.test.ts` calls every route that takes an id as a second user and expects 404, and fails if a new id route isn't added to that list.

## Deploying (Render), from Stage 18

Full step-by-step guide: `deployment.md`.

One Docker web service serves the web app and `/api`, with Render Postgres 19 (`render.yaml`). Pushes to `main` run GitHub Actions; Render deploys only when they pass, running migrations first (`preDeployCommand`).

First-time setup:

1. Push this repo to GitHub.
2. Render dashboard: **New > Blueprint**, pick the repo. It creates `pa-app` and `pa-db`.
3. When asked, set:
   - `BETTER_AUTH_URL`: the service's URL, e.g. `https://pa-app.onrender.com` (you'll see it after creation; set it and redeploy if needed).
   - `SENTRY_DSN` / `VITE_SENTRY_DSN`: from two Sentry projects (Bun and React), or leave empty.
4. In `pa-app` → **Shell**, run `bun apps/server/src/scripts/admin-make.ts you@example.com "Your Name"` and open the link it prints to choose your password. Then sign in on your phone.

To test the production image locally: `docker build -t pa-app .` (it expects a Postgres it can reach over TCP).

## Local database

Development uses a natively installed PostgreSQL (no Docker). Production uses Render Postgres on the same major version (19).

The app connects over the local Unix socket as your own OS user, so no password or extra role is needed:

```sh
createdb pa_dev
createdb pa_test
bun run db:migrate   # apply migrations to pa_dev
bun run db:holidays  # cache UK bank holidays from GOV.UK (also done on first server start)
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
| `bun run db:holidays` | Refresh the cached UK bank holidays (GOV.UK feed)                    |
| `bun run push:keys`   | Print a new VAPID key pair for Web Push                              |

Migrations live in `apps/server/drizzle/` and are committed. Never edit an applied migration; generate a new one.
