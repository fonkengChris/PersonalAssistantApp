/**
 * Stage 17 security pass: headers, cross-site requests, HTTPS, and a sweep proving every route
 * that takes an id refuses another user's records (rule 4).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { createAuth } from "./auth";
import { createDb } from "./db/client";
import { people } from "./db/schema";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "./db/test-utils";

const ORIGIN = "http://localhost:5173";

describe.skipIf(!url)("security", () => {
  const { db, pool } = createDb(url ?? "");
  const now = new Date("2026-12-08T12:00:00Z");
  const auth = createAuth(db, {
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
    BETTER_AUTH_URL: ORIGIN,
    SIGNUP: "open",
  });
  const app = createApp({ db, auth, clock: () => now });
  const send = (
    method: string,
    path: string,
    cookie: string,
    body?: unknown,
    origin: string | null = ORIGIN,
  ) => {
    const headers = new Headers({ cookie });
    if (origin) headers.set("origin", origin);
    if (body !== undefined) headers.set("content-type", "application/json");
    return app.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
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

  let alice = "";
  let bob = "";
  /** Alice's records, by kind. */
  const a: Record<string, string> = {};

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
    const circles = await json<{ id: string }[]>(await send("GET", "/circles", alice));
    a.circle = circles[0]?.id ?? "";
    a.person = (
      await json<{ id: string }>(
        await send("POST", "/people", alice, { name: "Mum", circleId: a.circle }),
      )
    ).id;
    a.contact = (
      await json<{ contact: { id: string } }>(
        await send("POST", `/people/${a.person}/contacts`, alice, {
          type: "text",
          channel: "sms",
          direction: "out",
          outcome: "reached",
        }),
      )
    ).contact.id;
    a.followUp = (
      await json<{ id: string }>(
        await send("POST", `/people/${a.person}/follow-ups`, alice, { text: "Ask about the trip" }),
      )
    ).id;
    a.slot = (
      await json<{ id: string }>(
        await send("POST", "/slots", alice, {
          weekday: 2,
          startTime: "19:00",
          lengthMin: 30,
          allowedModes: ["call", "text"],
        }),
      )
    ).id;
    // Mum is due, so the plan has an item for her.
    await db
      .update(people)
      .set({ clockStartedAt: new Date("2026-11-01T12:00:00Z") })
      .where(eq(people.id, a.person));
    const plan = await json<{ occurrences: { items: { id: string }[] }[] }>(
      await send("GET", "/plan", alice),
    );
    a.planItem = plan.occurrences.flatMap((o) => o.items)[0]?.id ?? "";
    a.account = (
      await json<{ id: string }>(await send("POST", "/accounts", alice, { name: "Current" }))
    ).id;
    a.bill = (
      await json<{ id: string }>(
        await send("POST", "/bills", alice, {
          accountId: a.account,
          name: "Streaming",
          amountPence: 1099,
          frequency: "monthly",
          collectionDay: 25,
          startsOn: "2026-01-25",
        }),
      )
    ).id;
    const bill = await json<{ events: { id: string }[] }>(
      await send("GET", `/bills/${a.bill}`, alice),
    );
    a.billEvent = bill.events[0]?.id ?? "";
    a.todo = (
      await json<{ id: string }>(
        await send("POST", "/todos", alice, {
          title: "Book the MOT",
          date: "2026-12-10",
          time: "09:00",
        }),
      )
    ).id;
    for (const [k, v] of Object.entries(a)) if (!v) throw new Error(`Setup made no ${k}`);
  });
  afterAll(async () => {
    await pool.end();
  });

  test("secure headers on every response", async () => {
    const res = await app.request("/api/health");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=31536000");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  test("changes from another site are refused; reads and non-browser clients are not", async () => {
    const evil = "https://evil.example";
    const body = { name: "Hacked", circleId: a.circle };
    const refused = await send("POST", "/people", alice, body, evil);
    expect(refused.status).toBe(403);
    expect((await send("DELETE", `/people/${a.person}`, alice, undefined, evil)).status).toBe(403);
    expect((await send("GET", "/people", alice, undefined, evil)).status).toBe(200);
    const people = await json<{ name: string }[]>(await send("GET", "/people", alice));
    expect(people.map((p) => p.name)).toEqual(["Mum"]);
  });

  test("production sends plain HTTP to HTTPS", async () => {
    const prod = createApp({ db, auth, production: true });
    const res = await prod.request("http://pa.example/api/health", {
      headers: { "x-forwarded-proto": "http" },
    });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://pa.example/api/health");
    const ok = await prod.request("https://pa.example/api/health", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(ok.status).toBe(200);
  });

  /**
   * Every route with an :id, called by Bob with Alice's record and a valid body. Each must
   * answer 404 and change nothing. A new :id route fails this test until it's added here.
   */
  const SWEEP: Record<string, { id: string; body?: unknown }> = {
    "DELETE /api/circles/:id": { id: "circle" },
    "PATCH /api/circles/:id": { id: "circle", body: { name: "Mine now" } },
    "GET /api/people/:id": { id: "person" },
    "PATCH /api/people/:id": { id: "person", body: { name: "Mine now" } },
    "DELETE /api/people/:id": { id: "person" },
    "GET /api/people/:id/contacts": { id: "person" },
    "POST /api/people/:id/contacts": {
      id: "person",
      body: { type: "call", channel: "phone", direction: "out", outcome: "reached" },
    },
    "GET /api/people/:id/follow-ups": { id: "person" },
    "POST /api/people/:id/follow-ups": { id: "person", body: { text: "x" } },
    "DELETE /api/contacts/:id": { id: "contact" },
    "PATCH /api/follow-ups/:id": { id: "followUp", body: { done: true } },
    "DELETE /api/follow-ups/:id": { id: "followUp" },
    "PATCH /api/slots/:id": { id: "slot", body: { lengthMin: 45 } },
    "DELETE /api/slots/:id": { id: "slot" },
    "POST /api/plan/items/:id/skip": { id: "planItem" },
    "GET /api/plan/items/:id/swaps": { id: "planItem" },
    "PATCH /api/plan/items/:id": { id: "planItem", body: { personId: "person" } },
    "PATCH /api/accounts/:id": { id: "account", body: { name: "Mine now" } },
    "DELETE /api/accounts/:id": { id: "account" },
    "POST /api/bills/events/:id/paid": { id: "billEvent", body: { paid: true } },
    "GET /api/bills/:id": { id: "bill" },
    "PATCH /api/bills/:id": { id: "bill", body: { name: "Mine now" } },
    "DELETE /api/bills/:id": { id: "bill" },
    "PATCH /api/todos/:id": { id: "todo", body: { done: true } },
    "DELETE /api/todos/:id": { id: "todo" },
  };

  test("every route with an id is covered by the sweep", () => {
    const withId = new Set(
      app.routes
        // Admin routes act on accounts, not user data; admin.test.ts covers them (403 for others).
        .filter((r) => r.path.includes(":id") && !r.path.startsWith("/api/admin/"))
        .map((r) => `${r.method} ${r.path}`),
    );
    expect([...withId].sort()).toEqual(Object.keys(SWEEP).sort());
  });

  test("another user gets 404 for every one of them", async () => {
    const results: Record<string, number> = {};
    for (const [route, { id, body }] of Object.entries(SWEEP)) {
      const [method = "", path = ""] = route.split(" ");
      const resolved =
        body && typeof body === "object" && "personId" in body
          ? { personId: a[(body as { personId: string }).personId] }
          : body;
      const res = await send(
        method,
        path.replace("/api", "").replace(":id", a[id] ?? ""),
        bob,
        resolved,
      );
      results[route] = res.status;
    }
    expect(results).toEqual(Object.fromEntries(Object.keys(SWEEP).map((k) => [k, 404])));
  });

  test("ids in bodies don't reach across either, and Alice's records are untouched", async () => {
    const bobCircle = (await json<{ id: string }[]>(await send("GET", "/circles", bob)))[0]?.id;
    const moved = await json<{ moved: number }>(
      await send("POST", "/people/circle", bob, {
        ids: [a.person],
        circleId: bobCircle,
        useCircleRhythm: true,
      }),
    );
    expect(moved.moved).toBe(0);
    const skipped = await json<{ skipped: number }>(
      await send("POST", "/plan/skip-slot", bob, { slotId: a.slot, occursOn: "2026-12-08" }),
    );
    expect(skipped.skipped).toBe(0);
    const cover = await send("POST", "/payday/cover", bob, {
      accountId: a.account,
      periodStart: "2026-11-27",
      covered: true,
    });
    expect([400, 404]).toContain(cover.status);

    // Bob's lists hold nothing of Alice's.
    for (const path of ["/people", "/slots", "/accounts", "/bills", "/plan", "/todos"]) {
      const text = await (await send("GET", path, bob)).text();
      for (const id of Object.values(a)) expect(text).not.toContain(id);
    }

    const mum = await json<{ name: string; circleId: string }>(
      await send("GET", `/people/${a.person}`, alice),
    );
    expect(mum).toMatchObject({ name: "Mum", circleId: a.circle });
    expect((await send("GET", `/bills/${a.bill}`, alice)).status).toBe(200);
    const todos = await json<{ todos: { doneAt: string | null }[] }>(
      await send("GET", "/todos", alice),
    );
    expect(todos.todos.map((t) => t.doneAt)).toEqual([null]);
    expect(
      (await json<{ id: string }[]>(await send("GET", `/people/${a.person}/follow-ups`, alice)))
        .length,
    ).toBe(1);
    expect(
      (await json<{ id: string }[]>(await send("GET", `/people/${a.person}/contacts`, alice)))
        .length,
    ).toBe(1);
  });
});
