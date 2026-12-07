import { expect, test } from "bun:test";
import { app } from "./app";

test("GET /api/hello returns a message", async () => {
  const res = await app.request("/api/hello");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ message: "Hello from the Personal Assistant server" });
});

test("GET /api/health is ok", async () => {
  const res = await app.request("/api/health");
  expect(await res.json()).toEqual({ ok: true });
});
