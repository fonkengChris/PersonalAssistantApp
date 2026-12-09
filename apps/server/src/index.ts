import * as Sentry from "@sentry/bun";
import { emailConfig, parseEnv, pushConfig } from "./env";

const env = parseEnv(); // throws, listing every problem, if the environment is incomplete

if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: env.RENDER_GIT_COMMIT || undefined,
    tracesSampleRate: 0, // errors only for now
  });
}

// Imported after Sentry.init so it can instrument them.
const { createApp } = await import("./app");
const { createAuth } = await import("./auth");
const { createDb } = await import("./db/client");
const { serveWebApp } = await import("./static");
const { ensureBankHolidays } = await import("./bank-holidays");
const { createPusher } = await import("./push");
const { startScheduler } = await import("./scheduler");
const { createMailer } = await import("./email/mailer");

const { db } = createDb(env.DATABASE_URL);
void ensureBankHolidays(db); // first start only; in the background, never blocks or crashes
const push = pushConfig(env);
if (!push) console.warn("Push notifications are off: set VAPID keys (`bun run push:keys`).");
const pusher = push && createPusher(push);
const mail = emailConfig(env);
if (!mail) console.warn("Email is off: set RESEND_API_KEY for the weekly digest.");
const mailer = mail ? createMailer(mail) : null;
const sendEmail = mailer ? (m: Parameters<typeof mailer.send>[0]) => mailer.send(m) : null;
const auth = createAuth(db, env, { sendEmail });
const digest = mailer
  ? { mailer, appUrl: env.BETTER_AUTH_URL, secret: env.BETTER_AUTH_SECRET }
  : null;
const app = createApp({
  db,
  auth,
  pusher,
  email: { digest, secret: env.BETTER_AUTH_SECRET },
  sendEmail,
  production: env.NODE_ENV === "production",
});
if (env.WEB_DIST_DIR) serveWebApp(app, env.WEB_DIST_DIR);

// The scheduler runs in this process (rule 5: it must never sleep, hence an always-on server).
const scheduler =
  env.SCHEDULER === "on"
    ? await startScheduler({
        connectionString: env.DATABASE_URL,
        db,
        pusher,
        digest,
        healthcheckUrl: env.HEALTHCHECKS_PING_URL,
      })
    : null;
if (scheduler) console.log("Scheduler started: tick every 5 minutes.");
else console.warn("Scheduler is off (SCHEDULER=off): no reminders from this process.");

// Deploys and Ctrl-C: let running jobs finish before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await scheduler?.stop().catch((err) => console.error("Scheduler stop failed", err));
    process.exit(0);
  });
}

console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);

export default { port: env.PORT, fetch: app.fetch };
