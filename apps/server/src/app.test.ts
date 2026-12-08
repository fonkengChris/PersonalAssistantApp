import { expect, test } from "bun:test";
import { createApp } from "./app";
import type { Auth } from "./auth";
import type { Db } from "./db/client";

// Public routes need neither a database nor auth.
const app = createApp({ db: {} as Db, auth: {} as Auth });

test("GET /api/hello returns a message", async () => {
  const res = await app.request("/api/hello");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ message: "Hello from the Personal Assistant server" });
});

test("GET /api/health is ok", async () => {
  const res = await app.request("/api/health");
  expect(await res.json()).toEqual({ ok: true });
});
