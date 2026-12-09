# CLAUDE.md: Personal Assistant App

Read this first in every session. It records what we're building, the decisions already made, and the rules the code must follow. Full spec: "Personal Assistant App - Spec v0.1" (https://claude.ai/artifact/5NoEFGSZWqEsAeLfs9oNm7). Where this file and the spec disagree, **this file wins** (see "Spec amendments").

## What we're building

A personal assistant app that keeps two rhythms from slipping (plus a simple to-do list with reminders):

1. **Staying in touch** with 50-100 loved ones, many in other time zones, by calls and texts (SMS and WhatsApp).
2. **Bills and subscriptions**, mostly direct debits: make sure money is in the right account before each one leaves.

Personal use first (developer on Android plus a computer). Built so others, including iPhone users, can sign up later.

## Decisions already made (don't relitigate without asking)

- **Installable web app**, not a native app. React + TypeScript. Native (React Native + Expo) is a later option.
- **Own backend in TypeScript on Bun**, with Bun workspaces. Not Supabase/Firebase. (Hono keeps a switch to Node cheap if a library misbehaves.)
- **Manual entry** for bills and people. No Open Banking in v1.
- **Accounts from day one**, even with one user. Every row is user-scoped.
- **Sign-in is email + password, plus passkeys.** No magic links in v1. A forgotten password is reset by an emailed one-time link (Resend; added after Stage 17, once email worked); My account (`/account`) holds change password, passkeys and sign out.
- **Accounts are added by an admin, not self sign-up** (December 2026). `SIGNUP=closed` (default) turns sign-up off; `bun run admin:make <email> [name]` is the only way to grant admin. My account → Users (`/users`) lets an admin add someone (a one-time welcome link to choose their own password, valid a week, emailed and shown to copy), switch accounts off and delete them. Admins see account details only, never anyone's data: no impersonation, setting passwords, changing emails or roles. A new link can only be made while the person hasn't set a password yet.
- **Weekly time pattern** is how the user gives availability (not calendar sync in v1).
- **One clock per person, measured against a single rhythm.** A call fully resets it; a text partly resets it (default 40%). See "Due ratio".
- **Time budget:** 4-5 hours a week. Plan to 4 hours; extra time shows as optional "bonus" suggestions.
- **Bills before people:** the development plan builds bills and reminders (Milestone B) before the people planner (Milestone C).
- **Hosting: Render.** One paid, always-on Render web service (never the free tier: it sleeps, and the scheduler must not) runs the API, the scheduler, and serves the built web app from the same origin (API under `/api`). Database is Render Postgres (paid tier). Deployed from a Dockerfile so Bun is pinned.
- **Going live is deferred to Stage 18.** Until then everything runs locally; the Android phone reaches the dev server over USB with `adb reverse`. The `Dockerfile` and `render.yaml` are kept working (CI builds the image) but not deployed.
- **Local development runs natively:** the app on localhost and a locally installed Postgres (no Docker in development). The Dockerfile is only for the Render build.
- **Pay:** the user is paid on the 28th of each month. Direct debits come from several accounts.
- **Look and feel: "Evening post"** (chosen December 2026, design canvas option D). Plum ink on lilac-grey, marigold accent, night-blue panels and pill nav, airmail red/blue stripes between people, ring avatars that fill as someone becomes due (coloured by circle), and a daylight strip of everyone's local time on Today. Light and dark. Bricolage Grotesque headings, Atkinson Hyperlegible Next body, both self-hosted (the CSP allows only same-origin fonts). Colour tokens live in `apps/web/src/index.css`; buttons are pills. **Logo: "Sweep"** (direction 2c in `Logos.html`, chosen December 2026): a pale clock ring on night blue with a marigold quarter, "the time you actually have". Source is `apps/web/public/icon.svg`; regenerate the PNGs and favicon with `bun run icons` in `apps/web`.

## Stack

| Layer     | Choice                                                             |
| --------- | ------------------------------------------------------------------ |
| Frontend  | React + TS, Vite, vite-plugin-pwa                                  |
| API       | Hono on Bun                                                        |
| DB        | Postgres + Drizzle                                                 |
| Auth      | Better Auth, email + password and passkeys (never hand-roll auth)  |
| Scheduler | pg-boss (jobs stored in Postgres)                                  |
| Push      | web-push with VAPID keys + service worker                          |
| Email     | Resend (weekly digest, backup channel)                             |
| Hosting   | Render: paid web service (Dockerfile) + Render Postgres, always on |

One deployable backend service runs both the API and the scheduler at first. Libraries, repo layout, testing and deployment details are in `tech-stack.md`. Frontend API calls use Hono's typed RPC client (`hc`) with TanStack Query, not axios.

## Core concepts

- **Circles and default rhythms:**

  | Circle        | Rhythm  | Mode | Closeness weight |
  | ------------- | ------- | ---- | ---------------- |
  | Inner         | 7 days  | call | 1.5              |
  | Close         | 14 days | call | 1.25             |
  | Wider         | 90 days | call | 1.0              |
  | Keep in touch | 90 days | text | 0.8              |

  Each person has one `rhythm_days` and a `mode` (call or text), both defaulted from the circle and adjustable. At these defaults 75 people (6 / 15 / 30 / 24) need about 4.0 hours a week.
- **Due ratio:** each person stores `clock_started_at`. Due ratio = (now - clock_started_at) / rhythm_days.
  - A call (either direction), or a visit, sets `clock_started_at = now` (ratio 0).
  - A text (either direction) to a **call-mode** person removes 40% of the elapsed time: `clock_started_at = now - 0.6 x (now - clock_started_at)`.
  - A text to a **text-mode** person fully resets, like a call.
  - Group chats don't count. A WhatsApp call is a call; a WhatsApp message is a text.
  - Under 0.8 not yet due; 0.8-1.0 due; over 1.0 overdue; over 1.5 drifting.
- **Score** = due ratio x closeness weight + boosts. Boosts (starting values, tune in Stage 19): birthday or anniversary within 3 days +0.5; missed call from them +0.4; dated follow-up now due +0.3; no-answer retry +0.3; rarity of overlap up to +0.3. Only people with ratio >= 0.8 or an active boost are candidates; bonus suggestions may dip to 0.6.
- **Slot planner:** for each time slot, filter people to those whose local time is within their acceptable hours and whose mode fits the slot. Score them, then fill the slot's minutes with the best mix of calls and texts. A call-mode person may be offered a text instead when no suitable call slot exists before they become overdue.
- **Capacity check:** total minutes all rhythms require per week vs the weekly pattern (target 4 h). If over, show the gap and suggest fixes. Never silently fall behind.
- **Slips:** no answer means retry in 1-2 days. Skipped slots carry people over with a capped backlog. Repeated shortfall brings back the capacity check, not more nagging.
- **Bills:** warn a few days (default 3) before each direct debit leaves, naming the account. Payday plan: total due per account between this payday and the next (paid on the 28th; if the 28th is a weekend or UK bank holiday, assume the previous working day). Flag changed amounts, annual renewals (2-4 weeks ahead) and trial ends.
- **Optional auto-logging:** Tasker/MacroDroid on Android posts call-ended events (number, duration) to a webhook. Manual logging must always work.

## Spec amendments (data model)

These override the spec's data model table:

- **users:** Better Auth owns the `user` table. App fields (time zone, payday rule, notification preferences, webhook token hash) go in a `user_settings` table keyed by `user_id`.
- **circles:** `default_rhythm_days`, `default_mode`, `closeness_weight`. No separate text rhythm.
- **people:** `rhythm_days`, `mode` (call | text), `clock_started_at` instead of `last_contact_at` + `due_score` cache. Keep `last_contact_at` for display only. No text rhythm column.
- **contacts:** split `type` (call | text | visit) from `channel` (phone | sms | whatsapp | in_person). Keep `direction`, `outcome`, `duration_sec`, `source` (manual | tasker).
- **plan_items:** a slot occurrence is `slot_id` + `occurs_on` (local date), unique per person. `retry_contact_id` marks a retry planned after an unanswered call (undoing that call removes it).
- **follow_ups:** `due_after` (local date; null = "next time we talk", no boost). `source_contact_id` / `done_contact_id` link a follow-up to the contact it was noted or ticked off with, so undoing the contact undoes those too.
- **bills:** `amount_pence` (integer) + `currency`; `frequency` (monthly | quarterly | annual | custom | once) with `interval_months` for custom. `once` is a one-off payment: a single collection on `starts_on` (moved to the next working day like any other), generated even beyond the 12-month horizon, and left out of the "a month" figure.
- **payday_cover:** `user_id`, `account_id`, `period_start` (payday), `covered_at`. Records the "covered" tick per account per pay period.
- **bank_holidays:** cached GOV.UK feed (`date`, `division`, `title`). Global, not user-scoped. Direct-debit dates use the **England and Wales** division (Bacs doesn't process on those days, wherever the user lives).
- **bill_amount_changes:** `user_id`, `bill_id`, `amount_pence`, `changed_at`. One row when a bill is added and one per amount change: the bill's amount history (and Stage 7's "changed amount" flag).
- **bill_events:** generated for the next 12 months and synced by diff, so event ids stay stable (reminders key on them). Only upcoming, not-yet-covered/paid events change when a bill is edited.
- **todos:** `title`, `notes`, `due_at` (UTC, entered as local date + time), `remind_before_min` (0, 5, 15, 30, 60 or 1440), `done_at`. One-off only (no repeats yet). `user_settings.todo_remind_before_min` (default 15) is the default lead. The reminder is claimed in `reminders_sent` as kind `todo`, keyed by its reminder time (so moving a to-do re-arms it), goes out up to 30 minutes late after a missed tick, and **ignores quiet hours** (the user chose the time).
- **bank_accounts:** the spec's `accounts` table is named `bank_accounts`, because Better Auth already owns a table called `account` (sign-in methods).
- **scheduler_runs:** `job`, `started_at`, `finished_at`, `status`, `error`. Global; used to log runs and surface missed ones.

## Rules the code must follow

1. Store all timestamps in UTC. Keep IANA time zones for the user and each person. Convert only for display and slot matching.
2. A collection day of 29-31 falls on the month's last day in shorter months. Direct debits on weekends or UK bank holidays move to the next working day.
3. Send each reminder exactly once: insert into `reminders_sent` (unique on kind + ref_id + scheduled_for) before sending.
4. Every DB query on user data goes through a helper that requires `user_id`. No unscoped reads or writes. (Only the global tables `bank_holidays` and `scheduler_runs` are exempt.) One narrow exception: when a browser subscribes to push with an endpoint already saved under another account, that row is deleted by endpoint and re-created for the signed-in user (the endpoint is a secret only that browser holds, so it proves the device). Scheduler jobs that act for every user start from `allUserIds(db)` (ids only), then do all reading and writing through `forUser`. Likewise the Tasker webhook finds its user with `userIdForWebhookToken(db, hash)` (id only), then works through `forUser`. Admin routes (`/api/admin`, admins only) read Better Auth's own tables (`user`, `account`, `passkey`) through Better Auth, never user-data tables; `allUserIds` leaves out switched-off accounts and invites not yet taken up.
5. The scheduler must never sleep. Log every run and surface missed runs.
6. Remove push subscriptions on 404/410 responses.
7. Automatic daily backups.
8. The Tasker webhook authenticates with a per-user secret token (store only its hash). Phone numbers are in E.164 format.
9. Never store bank account numbers or card details. Account names only. HTTPS only.
10. Money is integer pence. Never floating point.

## Tone of user-facing text

Warm and low-pressure. "It's been a while since you spoke to Dad. He'd probably love to hear from you," not "OVERDUE: Dad, 23 days". No guilt-tripping, no notification spam.

## v1 scope

Sign-in; add people (contact picker import) and bills; circles and rhythms; weekly slots; capacity check; slot planner; Today, This week, People, Person, To-dos, Bills, Bill and Settings screens; to-dos with a push reminder before each; one-tap `tel:` / `sms:` / `wa.me` actions; Web Push plus weekly email; optional Tasker logging.

**Deferred:** open self sign-up, shared households and circles, calendar sync, AI features, Open Banking, native apps.

## Open questions

- Whether 40% is the right partial reset for texts (revisit in Stage 19).
- Confirm: when the 28th falls on a weekend or bank holiday, are you paid the working day before?

## Development plan

Work follows `development-plan.md`: 20 stages, each with one objective and a "done when" check. Before starting work, check which stage is current in its Progress list. Stay within that stage's objective, and tick it off only when its "done when" passes.

## Working style

- The developer is comfortable with React + TypeScript. Explain backend and infrastructure choices briefly when introducing them.
- Propose before making large structural changes. Keep changes small and reviewable.
- Update this file when a decision changes.
