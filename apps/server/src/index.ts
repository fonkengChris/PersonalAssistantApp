import * as Sentry from "@sentry/bun";
import { parseEnv, pushConfig } from "./env";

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

const { db } = createDb(env.DATABASE_URL);
const auth = createAuth(db, env);
void ensureBankHolidays(db); // first start only; in the background, never blocks or crashes
const push = pushConfig(env);
if (!push) console.warn("Push notifications are off: set VAPID keys (`bun run push:keys`).");
const app = createApp({ db, auth, pusher: push && createPusher(push) });
if (env.WEB_DIST_DIR) serveWebApp(app, env.WEB_DIST_DIR);

console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);

export default { port: env.PORT, fetch: app.fetch };
