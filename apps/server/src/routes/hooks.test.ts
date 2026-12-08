/** Stage 16: calls logged by Tasker / MacroDroid through POST /api/hooks/call-ended. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { userSettings } from "../db/schema";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";

type Contact = {
  id: string;
  type: string;
  direction: string;
  outcome: string;
  durationSec: number | null;
  source: string;
  at: string;
};

describe.skipIf(!url)("Tasker call logging", () => {
  const { db, pool } = createDb(url ?? "");
  let now = new Date("2026-12-08T12:00:00Z");
  const app = createApp({
    db,
    auth: createAuth(db, {
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      BETTER_AUTH_URL: ORIGIN,
      SIGNUP_ALLOWLIST: [],
    }),
    clock: () => now,
  });
  const send = (method: string, path: string, cookie: string, body?: unknown) => {
    const headers = new Headers({ origin: ORIGIN, cookie });
    if (body !== undefined) headers.set("content-type", "application/json");
    return app.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const hook = (token: string | null, body: unknown, ip = "10.0.0.1") =>
    app.request("/api/hooks/call-ended", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const json = async <T>(res: Response) => (await res.json()) as T;
  const signUp = async (email: string) => {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ name: "x", email, password: "correct horse battery" }),
    });
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };
  const newToken = async (cookie: string) =>
    (await json<{ token: string }>(await send("POST", "/settings/webhook-token", cookie))).token;

  let alice = "";
  let bob = "";
  let token = "";
  const ids: Record<string, string> = {};
  const history = async (name: string) =>
    json<Contact[]>(await send("GET", `/people/${ids[name]}/contacts`, alice));
  const person = async (name: string) =>
    json<{ lastContactAt: string | null; clockStartedAt: string }>(
      await send("GET", `/people/${ids[name]}`, alice),
    );

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
    const circles = await json<{ id: string; name: string }[]>(
      await send("GET", "/circles", alice),
    );
    const inner = circles.find((c) => c.name === "Inner")?.id;
    for (const [name, phone] of [
      ["Ann", "07700 900111"],
      ["Ben", "07700 900222"],
      ["Cat", "07700 900333"],
      ["Dev", "07700 900444"],
    ] as const) {
      const p = await json<{ id: string }>(
        await send("POST", "/people", alice, { name, circleId: inner, phone }),
      );
      ids[name] = p.id;
    }
  });
  afterAll(async () => {
    await pool.end();
  });

  test("the token is made once, shown once, and only its hash is kept", async () => {
    token = await newToken(alice);
    expect(token).toMatch(/^pa_wh_[\w-]{40,}$/);
    const me = await json<{ settings: Record<string, unknown> }>(await send("GET", "/me", alice));
    expect(me.settings.webhookEnabled).toBe(true);
    expect(me.settings).not.toHaveProperty("webhookTokenHash");
    const [row] = await db.select().from(userSettings);
    expect(JSON.stringify(row)).not.toContain(token);
  });

  test("no token, a wrong token, or a bad body are refused", async () => {
    const call = { number: "07700 900111", direction: "out", durationSec: 60 };
    expect((await hook(null, call)).status).toBe(401);
    expect((await hook("pa_wh_nope", call)).status).toBe(401);
    const bad = await hook(token, {
      number: "07700 900111",
      direction: "out",
      durationSec: "%CODUR",
    });
    expect(bad.status).toBe(400);
    expect((await json<{ error: string }>(bad)).error).toMatch(/^durationSec: /);
    const future = await hook(token, { ...call, endedAt: "2026-12-09T12:00:00Z" });
    expect(future.status).toBe(400);
  });

  test("a call you made is logged with its duration, and moves their clock", async () => {
    const res = await hook(token, {
      number: "+44 7700 900111",
      direction: "out",
      durationSec: "754",
      endedAt: String(Math.floor(now.getTime() / 1000) - 60),
    });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ logged: true, outcome: "reached" });
    const [c] = await history("Ann");
    expect(c).toMatchObject({
      type: "call",
      direction: "out",
      outcome: "reached",
      durationSec: 754,
      source: "tasker",
      at: "2026-12-08T11:59:00.000Z",
    });
    expect((await person("Ann")).clockStartedAt).toBe("2026-12-08T11:59:00.000Z");
  });

  test("the same call posted twice is logged once", async () => {
    const res = await hook(token, {
      number: "07700900111",
      direction: "out",
      durationSec: 754,
      endedAt: "2026-12-08T11:59:30Z",
    });
    expect(await json(res)).toEqual({ logged: false, reason: "already-logged" });
    expect(await history("Ann")).toHaveLength(1);
  });

  test("numbers nobody in the app has are ignored", async () => {
    const res = await hook(token, { number: "07700 900999", direction: "in", answered: true });
    expect(await json(res)).toEqual({ logged: false, reason: "not-in-app" });
    // Bob's token can't log calls to Alice's people.
    const bobs = await newToken(bob);
    const other = await hook(bobs, { number: "07700 900111", direction: "in", answered: true });
    expect(await json(other)).toEqual({ logged: false, reason: "not-in-app" });
  });

  test("short or missed calls count as not getting through", async () => {
    const short = await hook(token, { number: "07700 900444", direction: "out", durationSec: 6 });
    expect(await json(short)).toMatchObject({ logged: true, outcome: "no_answer" });
    expect((await person("Dev")).lastContactAt).toBeNull();
    const missed = await hook(token, { number: "07700 900444", direction: "in", missed: "true" });
    expect(await json(missed)).toMatchObject({ logged: true, outcome: "no_answer" });
    expect((await history("Dev")).map((c) => [c.direction, c.outcome])).toEqual([
      ["in", "no_answer"],
      ["out", "no_answer"],
    ]);
  });

  test("logged by hand first: Tasker only adds the duration", async () => {
    now = new Date("2026-12-08T13:00:00Z");
    await send("POST", `/people/${ids.Ben}/contacts`, alice, {
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "reached",
    });
    const res = await hook(token, {
      number: "07700 900222",
      direction: "out",
      durationSec: 300,
      endedAt: "2026-12-08T12:58:00Z",
    });
    expect(await json(res)).toEqual({ logged: false, reason: "already-logged" });
    expect((await history("Ben")).map((c) => [c.source, c.durationSec])).toEqual([["manual", 300]]);
  });

  test("logged by Tasker first: your entry replaces it and keeps the duration", async () => {
    now = new Date("2026-12-08T14:00:00Z");
    await hook(token, { number: "07700 900333", direction: "out", durationSec: 200 });
    expect((await history("Cat")).map((c) => c.outcome)).toEqual(["reached"]);
    // You come back to the app: it was their voicemail.
    now = new Date("2026-12-08T14:03:00Z");
    const res = await send("POST", `/people/${ids.Cat}/contacts`, alice, {
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "message",
    });
    expect(res.status).toBe(201);
    expect((await history("Cat")).map((c) => [c.source, c.outcome, c.durationSec])).toEqual([
      ["manual", "message", 200],
    ]);
  });

  test("rotating the token stops the old one; turning it off stops both", async () => {
    const fresh = await newToken(alice);
    const call = { number: "07700 900999", direction: "in", answered: true };
    expect((await hook(token, call, "10.0.0.2")).status).toBe(401);
    expect((await hook(fresh, call, "10.0.0.2")).status).toBe(200);
    expect((await send("DELETE", "/settings/webhook-token", alice)).status).toBe(200);
    expect((await hook(fresh, call, "10.0.0.2")).status).toBe(401);
    const me = await json<{ settings: { webhookEnabled: boolean } }>(
      await send("GET", "/me", alice),
    );
    expect(me.settings.webhookEnabled).toBe(false);
    token = await newToken(alice);
  });

  test("rate limits: per token, and wrong tokens per address", async () => {
    now = new Date("2026-12-08T16:00:00Z");
    const call = { number: "07700 900999", direction: "in", answered: true };
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await hook(token, call)).status);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);

    const wrong: number[] = [];
    for (let i = 0; i < 11; i++) wrong.push((await hook("pa_wh_guess", call, "10.9.9.9")).status);
    expect(wrong.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(wrong[10]).toBe(429);
    // A minute on, the token works again.
    now = new Date("2026-12-08T16:01:01Z");
    expect((await hook(token, call)).status).toBe(200);
  });
});
