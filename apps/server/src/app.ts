import { zValidator } from "@hono/zod-validator";
import { APP_NAME, CircleUpdateSchema, type HelloResponse, IdParamSchema } from "@pa/shared";
import * as Sentry from "@sentry/bun";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { logger } from "hono/logger";
import type { Auth } from "./auth";
import type { Db } from "./db/client";
import { circles, userSettings } from "./db/schema";
import { forUser, type Scoped } from "./db/scoped";

type AppEnv = {
  Variables: {
    user: { id: string; name: string; email: string };
    /** Data access for the signed-in user only (rule 4). */
    scoped: Scoped;
  };
};

export function createApp({ db, auth }: { db: Db; auth: Auth }) {
  /** Rejects requests without a valid session; otherwise exposes the user and scoped DB access. */
  const requireUser = createMiddleware<AppEnv>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Please sign in." }, 401);
    const { id, name, email } = session.user;
    c.set("user", { id, name, email });
    c.set("scoped", forUser(db, id));
    await next();
  });

  const circleRoutes = new Hono<AppEnv>()
    .get("/", async (c) => {
      const rows = await c.var.scoped.findMany(circles);
      rows.sort((a, b) => a.sortOrder - b.sortOrder);
      return c.json(rows);
    })
    .patch(
      "/:id",
      zValidator("param", IdParamSchema),
      zValidator("json", CircleUpdateSchema),
      async (c) => {
        const { id } = c.req.valid("param");
        const [row] = await c.var.scoped.update(circles, c.req.valid("json"), eq(circles.id, id));
        // Someone else's circle is indistinguishable from a missing one.
        if (!row) return c.json({ error: "Circle not found." }, 404);
        return c.json(row);
      },
    );

  // Everything mounted here requires a signed-in user.
  const protectedApi = new Hono<AppEnv>()
    .use(requireUser)
    .get("/me", async (c) => {
      const settings = await c.var.scoped.findOne(userSettings);
      return c.json({ user: c.var.user, settings: settings ?? null });
    })
    .route("/circles", circleRoutes);

  // Public routes are registered first, so the auth middleware above never runs for them.
  const api = new Hono()
    .get("/health", (c) => c.json({ ok: true }))
    .get("/hello", (c) => c.json<HelloResponse>({ message: `Hello from the ${APP_NAME} server` }))
    .on(["GET", "POST"], "/auth/*", (c) => auth.handler(c.req.raw))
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
