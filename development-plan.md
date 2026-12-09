# Development plan: Personal Assistant App

The work is split into 20 stages. Each stage has one objective, a short list of steps, and a "done when" check you can actually verify. Finish one stage before starting the next. Each stage leaves the app working.

Related files: `CLAUDE.md` (decisions and rules, including spec amendments), `tech-stack.md` (libraries and setup), and the spec ("Personal Assistant App - Spec v0.1").

**Size guide:** S = 1-2 sessions · M = 3-5 sessions · L = 6+ sessions (a session is about 2-3 focused hours).

| Milestone              | Stages | Result                                                           |
| ---------------------- | ------ | ---------------------------------------------------------------- |
| A. Foundation          | 0-3    | A signed-in, empty app running locally, checked by CI            |
| B. Bills and reminders | 4-8    | Direct-debit warnings and payday plan on your phone (dev server) |
| C. People              | 9-14   | The planner works and reminds you at each slot                   |
| D. Polish              | 15-17  | Extras and hardening                                             |
| E. Launch              | 18-19  | Live on Render, then one month of real use                       |

Everything runs locally until Stage 18 (go live). Your Android phone uses the local dev server over USB: `adb reverse tcp:5173 tcp:5173` makes the phone's `http://localhost:5173` reach your computer, and browsers treat `localhost` as secure, so installing the app, push notifications and passkeys all work without HTTPS. (`adb` also works over Wi-Fi with `adb pair`.)

Bills come before people: they are simpler, the stakes (money) are higher, and they build the push, scheduler and email plumbing that the people planner then reuses.

---

## Milestone A: Foundation

### Stage 0: Project setup · S

**Objective:** a monorepo where both apps run with one command.

- `git init`; create `apps/web`, `apps/server` and `packages/shared` as Bun workspaces.
- TypeScript strict config shared across packages; Biome; pre-commit hooks (lefthook).
- Scaffold Vite + React in `web` and a Hono "hello" route in `server`.
- Root scripts: `dev`, `build`, `test`, `lint`, `typecheck`.
- Add `.env.example` and `.gitignore`.

**Done when:** `bun dev` starts both apps, and the web page shows a message fetched from the server.

### Stage 1: Database and schema · M

**Objective:** all v1 tables exist and migrate cleanly.

- Locally installed Postgres 16+ (no Docker in development): create `pa_dev` and `pa_test` databases and a dev role; document the setup in `README.md`; `DATABASE_URL` in `.env`.
- Drizzle schema for every table in the spec, with the amendments in `CLAUDE.md`: user_settings, circles, people, contacts, follow_ups, time_slots, plan_items, accounts, bills, bill_events, payday_cover, push_subscriptions, reminders_sent, bank_holidays, scheduler_runs.
- Money as integer pence; timestamps in UTC; IANA time zone columns.
- Generate and apply the first migration; add a seed script with fake people and bills.
- Zod env validation at server startup.

**Done when:** migrations run on an empty database, the seed fills it, and Drizzle Studio shows the data.

### Stage 2: Authentication and user scoping · M

**Objective:** only signed-in users reach the API, and each sees only their own data.

- Better Auth with the Drizzle adapter: email + password, plus the passkeys plugin.
- Auth middleware in Hono; a `forUser(userId)` query helper used by all data access.
- Sign-in and sign-out screens in the web app; protected routes.
- On first sign-in, create `user_settings` and the default circles for the user.
- Test: user A cannot read or change user B's data.

**Done when:** you can sign up, sign in (password and passkey), sign out, and the scoping test passes.

### Stage 3: App skeleton and CI · M

**Objective:** a navigable app shell, checked automatically on every push.

- Hono RPC client (`hc`) + TanStack Query wired up; TanStack Router with the 7 screens as empty pages.
- Tailwind + shadcn/ui; mobile-first layout with bottom navigation.
- GitHub Actions: lint, typecheck, test (against Postgres 19), build, and a Docker image build so the deploy files don't rot.
- Sentry wired on both sides, off until a DSN is set.
- Deploy files prepared but not used yet: `Dockerfile`, `render.yaml`. Going live is Stage 18.

**Done when:** on your computer and on your Android phone (via `adb reverse`), you sign in and move between the empty screens, and CI passes on GitHub.

---

## Milestone B: Bills and reminders

### Stage 4: Accounts and bills · S

**Objective:** all your bills are in the app with correct next collection dates.

- API + screens: accounts; bills grouped by account; bill detail.
- `nextCollectionDate` in `packages/shared`: day 29-31 in short months; weekends and UK bank holidays move to the next working day (GOV.UK feed, cached in `bank_holidays`).
- Generate upcoming `bill_events`; amount history on each bill.
- Unit tests for date edge cases.

**Done when:** every real direct debit is entered against its account, and the app's next dates match your bank statements.

### Stage 5: Installable app and push notifications · M

**Objective:** the app installs on your phone and can receive a push notification.

- vite-plugin-pwa (`injectManifest`): manifest, icons, offline app shell.
- Service worker handlers for `push` and `notificationclick` (open the right screen, or start a call).
- VAPID keys; subscribe flow in Settings; store subscriptions; "send test notification" button.
- Delete subscriptions on 404/410.

**Done when:** the app is installed on your Android home screen and on your computer, and a test notification arrives on both.

### Stage 6: Scheduler · M

**Objective:** reminders fire on time, exactly once, without you opening the app.

- pg-boss on the server: a `tick` job every 5 minutes, plus a weekly `refresh-bank-holidays` job.
- First use: the bill warning X days (default 3) before each collection, naming the account and amount.
- Insert into `reminders_sent` before sending; skip on conflict.
- Respect quiet hours; log each run in `scheduler_runs`; ping healthchecks.io after each tick.
- Test: run two scheduler instances at once and confirm no duplicates.

**Done when:** over a day of the dev server running, bill warnings (use a test bill if needed) arrive on time with no duplicates, and stopping the server sets off a healthchecks.io alert. (Days-long reliability is proven after going live, in Stage 19.)

### Stage 7: Payday plan and bill extras · M

**Objective:** you know what to move into each account on payday, and nothing surprises you.

- Payday rule in Settings (default: the 28th, previous working day if it falls on a weekend or bank holiday).
- Payday plan: total due per account before the next payday, with "covered" ticks (`payday_cover`); a payday notification.
- Manual-payment bills repeat their reminder until marked paid.
- Annual renewal (2-4 weeks ahead) and trial-end reminders; flag changed amounts.
- Bills appear on the Today screen ("leaving in the next 7 days").

**Done when:** with your real bills and accounts, the payday plan and the warnings for the coming pay cycle match your bank statements (checked with a fixed clock in tests, and by eye in the app). The full live pay cycle is checked in Stage 19.

### Stage 8: Weekly email digest · S

**Objective:** a backup channel that works even if push stops.

- Resend + React Email. Until go-live, send from Resend's test sender to your own address; your domain and SPF/DKIM/DMARC come in Stage 18.
- Sunday email: bills leaving this week and the payday plan if payday is near. (People sections are added in Stage 14.)
- Unsubscribe and preferences link.

**Done when:** the Sunday email arrives in your inbox with correct content.

---

## Milestone C: People

### Stage 9: People and circles · M

**Objective:** add, edit and organise your people.

- API + screens: People list (grouped by circle, filters) and Person detail/edit.
- Fields: name, phone (normalised to E.164), WhatsApp number, circle, rhythm, mode (call/text), expected call minutes, time zone, acceptable hours, birthday, notes.
- Import with the Contact Picker API (feature-detected); bulk-assign circles.
- Staggered start: new people get spread-out `clock_started_at` seeds so they don't all fall due at once.

**Done when:** you've imported 20+ real contacts, put them in circles, and set time zones for people abroad.

### Stage 10: Logging contact · S

**Objective:** recording a call or text takes one tap.

- `tel:`, `sms:` and `wa.me` buttons on each person.
- "Did you get through?" sheet: Yes / Left a message / Not now, + type and channel, + optional note.
- "They called me" / "They texted me" buttons.
- Contact history on the Person screen; `clock_started_at` updated by the reset rules in `CLAUDE.md`.

**Done when:** you can call someone from the app and log it in under 5 seconds.

### Stage 11: Planner core (shared logic) · M

**Objective:** the planner maths is correct and fully tested before any UI depends on it.

- In `packages/shared`, as pure functions: `applyContact` (full reset for calls, 40% for texts to call-mode people), `dueRatio`, `dueStatus`, time-zone overlap of a slot with a person's acceptable hours, `scoreCandidates` (ratio × closeness + boosts + rarity), `fillSlot` (fit calls and texts into minutes).
- Unit tests with a fixed clock: clock changes in the UK, US and Australia; people with no history; slots too short for any call.

**Done when:** all planner tests pass and coverage of `packages/shared` is high (aim 90%+).

### Stage 12: Time slots and capacity check · S

**Objective:** the app knows your weekly time and tells you whether your rhythms fit.

- Settings screen: add, edit and remove weekly slots (day, start, length, allowed types).
- `capacityCheck`: required minutes a week vs available (target 4 h); show the gap and suggested fixes (lengthen rhythms, switch people to text mode, add a slot).
- Show the result in Settings and when people or rhythms change.

**Done when:** with your real people and slots, the app shows a believable "needs X h, you've given Y h" figure.

### Stage 13: Today screen and weekly plan · M

**Objective:** the app tells you who to contact now and this week.

- Weekly plan generator: fills each slot occurrence for the coming week, stored in `plan_items`.
- Today screen: current/next slot with its people (local time shown), bonus suggestions, and the skip/done actions.
- This week screen: plan by slot; skip, swap or move a person.
- Carry-over for skipped items, with a capped backlog.

**Done when:** for one week you use the Today screen (opening it yourself, no notifications yet) and the suggestions feel right.

### Stage 14: People reminders · S

**Objective:** the planner reaches you without you opening the app.

- Extend the scheduler tick: at the start of each slot, one notification naming the people, their local time, and call/text actions.
- `weekly-plan` job on Sunday evening: build the week's plan and send the summary ("6 calls, 9 texts").
- Add the people plan and upcoming birthdays to the Sunday email.

**Done when:** over a day of the dev server running, slot notifications arrive on time with no duplicates, and the Sunday email includes the week's people plan.

---

## Milestone D: Polish

### Stage 15: Context, follow-ups and slips · M

**Objective:** reminders come with something to talk about, and slips are handled gently.

- Follow-ups with dates ("ask about the interview after the 15th"), surfaced as a boost.
- Birthday and anniversary reminders a few days early.
- "Last time you talked about..." shown in the notification and on Today.
- No-answer retry in 1-2 days with an optional "tried to call" text; repeated shortfall brings back the capacity check.
- Warm message templates; quiet monthly summary ("You spoke to 9 of your people this month").

**Done when:** a follow-up and a birthday you set both appear at the right time with the right wording.

### Stage 16: Automatic call logging (Tasker) · S

**Objective:** calls you make or receive are logged without tapping.

- `POST /hooks/call-ended` with a per-user token (hash stored); Zod validation; rate limit.
- Match numbers (E.164) to people; record duration, direction, source = tasker; avoid double-logging with manual entries.
- Settings: show, copy and rotate the token; a short setup guide for Tasker/MacroDroid.
- In development, Tasker reaches the dev server through `adb reverse tcp:3000 tcp:3000` (posting to `http://localhost:3000`).

**Done when:** a real call to someone in the app shows up in their history within a minute, with no manual tap.

### Stage 17: Hardening · M

**Objective:** the app is safe to rely on and ready for other users later.

- Backup script: encrypted `pg_dump` and a documented restore, tested against a local database. (Scheduling it nightly happens in Stage 18.)
- Security pass: secure headers, CSRF, rate limits, check every route is user-scoped, secrets review.
- Playwright end-to-end tests for the main flows (sign in, add bill, add person, log call).
- Accessibility check (keyboard, screen reader labels, contrast) and dark mode.

**Done when:** a local restore from the backup script works, end-to-end tests run in CI, and a fresh account on another device can be set up without your help.

---

## Milestone E: Launch

### Stage 18: Go live on Render · M

**Objective:** the app runs on the internet, always on, backed up and watched.

- Decide the domain first: passkeys and push subscriptions are tied to it, so they're created again on the live site.
- Render Blueprint from `render.yaml` (paid web service + Render Postgres 19, Frankfurt); set `BETTER_AUTH_URL`, Sentry DSNs, VAPID keys, Resend key.
- Custom domain with HTTPS; Resend sending domain with SPF/DKIM/DMARC.
- Auto-deploy `main` after CI passes; migrations in the pre-deploy command.
- Backups: check Render's, and run the Stage 17 backup script nightly to R2/B2 (a Render cron job); test a restore from it.
- healthchecks.io pointed at the live scheduler.
- Install the app from the live URL on Android and your computer; add a passkey; subscribe to push. iPhone check if you can borrow one.
- Copy your real data from the local database, or re-enter it.

**Done when:** you sign in on the live URL on your phone, a test push arrives, a push to `main` deploys by itself, a restore from the nightly backup works, and stopping the service sets off a healthchecks.io alert.

### Stage 19: One month of real use · L (calendar time)

**Objective:** learn from real use what's missing before building more.

- Use the live app daily for 4 weeks; note frustrations in a simple log.
- Check one full pay cycle: every bill warning and the payday plan arrive and match reality.
- Each week, review: were reminders on time? Ignored? Too many or too few? Was the 40% text reset right? Do the score weights and boosts feel right?
- Tune defaults (rhythms, weights, boosts, warning days, notification times).
- Decide the next step: a few friends as testers, shared households, AI entry, or a native app.

**Done when:** you've used it for 4 weeks and have a ranked list of the next 3 improvements.

### Extra: To-dos · S (added December 2026)

**Objective:** note something to do later, with a date and time, and get a push reminder before it.

- `todos` table, `/api/todos` CRUD, a To-dos tab (Earlier / Today / Tomorrow / Later, done this week) and a "To do today" card on Today.
- Reminder lead per to-do (at the time up to the day before), default 15 minutes, set in Settings. Sent by the 5-minute tick, exactly once, regardless of quiet hours.

**Done when:** a to-do added for 20 minutes' time with "15 minutes before" pings the phone once, at the first tick after its reminder time.

### Extra: Admin and invited users · S (added December 2026)

**Objective:** add other people's accounts without editing an environment variable each time.

- Better Auth's admin plugin with a narrowed role (create, list, switch off, delete; no impersonation, setting passwords or changing roles). `SIGNUP=closed` replaces `SIGNUP_ALLOWLIST`.
- `bun run admin:make` grants admin (the only way). My account → Users adds someone and gives a one-time welcome link (a week), emailed and shown to copy; a new link only until they've set a password.
- The scheduler skips switched-off accounts and invites not yet taken up.

**Done when:** you invite a second email from Users on the phone, open the link in another browser, choose a password and sign in to an empty account; then switch it off and it's signed out.

---

## Working rules for every stage

- Start each stage by re-reading its objective and the related spec section.
- Write tests for logic before or alongside the code (especially dates, money and scoping).
- Keep the app working (CI green, Docker image builds) at the end of every stage; merge to `main` only when "done when" passes.
- Update `CLAUDE.md` when a decision changes, and tick off stages here.

## Progress

- [x] Stage 0: Project setup
- [x] Stage 1: Database and schema
- [x] Stage 2: Authentication and user scoping
- [x] Stage 3: App skeleton and CI
- [x] Stage 4: Accounts and bills
- [x] Stage 5: Installable app and push
- [x] Stage 6: Scheduler
- [x] Stage 7: Payday plan and bill extras
- [x] Stage 8: Weekly email digest
- [x] Stage 9: People and circles
- [x] Stage 10: Logging contact
- [x] Stage 11: Planner core
- [ ] Stage 12: Time slots and capacity check
- [ ] Stage 13: Today screen and weekly plan
- [ ] Stage 14: People reminders
- [ ] Stage 15: Context, follow-ups and slips
- [ ] Stage 16: Automatic call logging
- [ ] Stage 17: Hardening
- [ ] Stage 18: Go live on Render
- [ ] Stage 19: One month of real use
- [ ] Extra: To-dos (built and tested; tick off after the on-phone check)
- [ ] Extra: Admin and invited users (built and tested; tick off after the on-phone check)
