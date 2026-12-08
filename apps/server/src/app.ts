import { APP_NAME, type HelloResponse } from "@pa/shared";
import * as Sentry from "@sentry/bun";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { logger } from "hono/logger";
import type { Auth } from "./auth";
import type { Db } from "./db/client";
import { userSettings } from "./db/schema";
import { forUser } from "./db/scoped";
import type { AppEnv } from "./http";
import type { Pusher } from "./push";
import { accountRoutes } from "./routes/accounts";
import { billRoutes } from "./routes/bills";
import { circleRoutes } from "./routes/circles";
import { contactRoutes } from "./routes/contacts";
import { type EmailDeps, emailRoutes, publicEmailRoutes } from "./routes/email";
import { followUpRoutes } from "./routes/follow-ups";
import { paydayRoutes } from "./routes/payday";
import { peopleRoutes } from "./routes/people";
import { planRoutes } from "./routes/plan";
import { pushRoutes } from "./routes/push";
import { settingsRoutes } from "./routes/settings";
import { capacityRoutes, slotRoutes } from "./routes/slots";
import { schedulerHealth } from "./scheduler/runs";

export function createApp({
  db,
  auth,
  clock = () => new Date(),
  pusher = null,
  email = null,
}: {
  db: Db;
  auth: Auth;
  /** Web Push sender; null leaves push off. */
  pusher?: Pusher | null;
  /** The weekly email and unsubscribe links; null leaves email off. */
  email?: EmailDeps | null;
  /** Source of "now"; tests pass a fixed one. */
  clock?: () => Date;
}) {
  /** Rejects requests without a valid session; otherwise exposes the user and scoped DB access. */
  const requireUser = createMiddleware<AppEnv>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Please sign in." }, 401);
    const { id, name, email } = session.user;
    c.set("user", { id, name, email });
    c.set("scoped", forUser(db, id));
    c.set("now", clock());
    c.set("pusher", pusher);
    await next();
  });

  // Everything mounted here requires a signed-in user.
  const protectedApi = new Hono<AppEnv>()
    .use(requireUser)
    .get("/me", async (c) => {
      const settings = await c.var.scoped.findOne(userSettings);
      return c.json({ user: c.var.user, settings: settings ?? null });
    })
    .route("/circles", circleRoutes)
    .route("/people", peopleRoutes)
    .route("/contacts", contactRoutes)
    .route("/follow-ups", followUpRoutes)
    .route("/slots", slotRoutes)
    .route("/capacity", capacityRoutes)
    .route("/plan", planRoutes)
    .route("/accounts", accountRoutes)
    .route("/bills", billRoutes)
    .route("/push", pushRoutes)
    .route("/payday", paydayRoutes)
    .route("/settings", settingsRoutes)
    .route("/email", emailRoutes(email))
    /** Whether reminders are being checked on time (rule 5: surface missed runs). */
    .get("/scheduler", async (c) => c.json(await schedulerHealth(db, c.var.now)));

  // Public routes are registered first, so the auth middleware above never runs for them.
  const api = new Hono()
    .get("/health", (c) => c.json({ ok: true }))
    .get("/hello", (c) => c.json<HelloResponse>({ message: `Hello from the ${APP_NAME} server` }))
    .on(["GET", "POST"], "/auth/*", (c) => auth.handler(c.req.raw))
    .route("/email", publicEmailRoutes(db, email))
    .route("/", protectedApi);

  const app = new Hono().use(logger()).route("/api", api);

  // Unexpected errors: report to Sentry (a no-op when it isn't configured) and answer calmly.
  app.onError((err, c) => {
    Sentry.captureException(err);
    console.error(err);
    return c.json({ error: "Something went wrong on our side. Please try again." }, 500);
  });

  return app;
}

/** Route types for the web app's typed RPC client (`hc`). */
export type AppType = ReturnType<typeof createApp>;
