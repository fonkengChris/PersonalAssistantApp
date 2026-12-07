import { APP_NAME, type HelloResponse } from "@pa/shared";
import { Hono } from "hono";
import { logger } from "hono/logger";

// All routes live under /api so production can serve the web app from the same origin.
const api = new Hono()
  .get("/health", (c) => c.json({ ok: true }))
  .get("/hello", (c) => c.json<HelloResponse>({ message: `Hello from the ${APP_NAME} server` }));

export const app = new Hono().use(logger()).route("/api", api);

/** Route types for the web app's typed RPC client (`hc`). */
export type AppType = typeof app;
