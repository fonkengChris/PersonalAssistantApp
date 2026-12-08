import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import type { Auth } from "./auth";
import type { Db } from "./db/client";
import { serveWebApp } from "./static";

let dist: string;
const app = createApp({ db: {} as Db, auth: {} as Auth });

beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), "pa-dist-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "<!doctype html><title>PA</title>");
  writeFileSync(join(dist, "assets", "app-abc123.js"), "console.log(1)");
  writeFileSync(join(dist, "sw.js"), "self.addEventListener('push', () => {})");
  writeFileSync(join(dist, "manifest.webmanifest"), "{}");
  writeFileSync(join(dist, "pwa-192x192.png"), "png");
  serveWebApp(app, dist);
});

afterAll(() => rmSync(dist, { recursive: true, force: true }));

test("serves hashed assets with a long cache", async () => {
  const res = await app.request("/assets/app-abc123.js");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("immutable");
});

test("client-side routes get index.html, uncached", async () => {
  const res = await app.request("/people/123");
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("<title>PA</title>");
  expect(res.headers.get("cache-control")).toBe("no-cache");
});

test("API routes are not swallowed by the web app", async () => {
  expect(await (await app.request("/api/health")).json()).toEqual({ ok: true });
  const missing = await app.request("/api/nope");
  expect(await missing.text()).not.toContain("<title>PA</title>");
});

test("the service worker and manifest are always revalidated", async () => {
  for (const path of ["/sw.js", "/manifest.webmanifest"]) {
    const res = await app.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
  }
  const icon = await app.request("/pwa-192x192.png");
  expect(icon.status).toBe(200);
  expect(icon.headers.get("cache-control")).toBeNull();
});
