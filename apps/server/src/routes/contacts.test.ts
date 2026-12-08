import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";
const DAY = 86_400_000;

type Person = { id: string; clockStartedAt: string; lastContactAt: string | null; mode: string };
type Logged = { contact: { id: string }; person: Person };

describe.skipIf(!url)("contacts API", () => {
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

  let alice: string;
  let bob: string;
  let dadId: string;
  /** Days since the clock started, as of `now`. */
  const elapsed = (p: Person) => (now.getTime() - new Date(p.clockStartedAt).getTime()) / DAY;
  const log = async (body: Record<string, unknown>, cookie = alice) =>
    send("POST", `/people/${dadId}/contacts`, cookie, body);

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
    const circles = await json<{ id: string; name: string }[]>(
      await send("GET", "/circles", alice),
    );
    const close = circles.find((c) => c.name === "Close");
    const dad = await json<Person>(
      await send("POST", "/people", alice, {
        name: "Dad",
        circleId: close?.id,
        phone: "07700 900124",
      }),
    );
    dadId = dad.id;
    expect(elapsed(dad)).toBeCloseTo(7); // staggered: halfway through 14 days
  });

  afterAll(async () => {
    await pool.end();
  });

  test("no answer is logged but leaves the clock and 'last spoke' alone", async () => {
    const res = await log({
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "no_answer",
    });
    expect(res.status).toBe(201);
    const { person } = await json<Logged>(res);
    expect(elapsed(person)).toBeCloseTo(7);
    expect(person.lastContactAt).toBeNull();
  });

  test("a text from them takes 40% off the elapsed time", async () => {
    const { person } = await json<Logged>(
      await log({ type: "text", channel: "whatsapp", direction: "in", outcome: "reached" }),
    );
    expect(elapsed(person)).toBeCloseTo(4.2);
    expect(person.lastContactAt).toBe(now.toISOString());
  });

  test("a call where you spoke restarts the clock; undo puts it back", async () => {
    now = new Date(now.getTime() + DAY);
    const res = await log({
      type: "call",
      channel: "whatsapp",
      direction: "out",
      outcome: "reached",
      note: "Talked about the allotment",
    });
    const { contact, person } = await json<Logged>(res);
    expect(elapsed(person)).toBe(0);

    const undo = await send("DELETE", `/contacts/${contact.id}`, alice);
    expect(await json(undo)).toEqual({ ok: true, restored: true });
    const back = await json<Person>(await send("GET", `/people/${dadId}`, alice));
    expect(elapsed(back)).toBeCloseTo(5.2);
    expect(back.lastContactAt).toBe(new Date(now.getTime() - DAY).toISOString());
  });

  test("removing an older entry keeps the clock as it is", async () => {
    const history = await json<{ id: string; outcome: string }[]>(
      await send("GET", `/people/${dadId}/contacts`, alice),
    );
    expect(history.map((h) => h.outcome)).toEqual(["reached", "no_answer"]); // newest first
    const missed = history[1]?.id;
    const res = await send("DELETE", `/contacts/${missed}`, alice);
    expect(await json(res)).toEqual({ ok: true, restored: false });
    const p = await json<Person>(await send("GET", `/people/${dadId}`, alice));
    expect(elapsed(p)).toBeCloseTo(5.2);
  });

  test("a contact logged for earlier never winds the clock back", async () => {
    const { person } = await json<Logged>(
      await log({
        type: "call",
        channel: "phone",
        direction: "in",
        outcome: "reached",
        at: new Date(now.getTime() - 10 * DAY).toISOString(),
      }),
    );
    expect(elapsed(person)).toBeCloseTo(5.2);
  });

  test("mismatched channels, future times and unknown fields are refused", async () => {
    const bad = [
      { type: "call", channel: "sms", direction: "out", outcome: "reached" },
      { type: "visit", channel: "in_person", direction: "out", outcome: "no_answer" },
      { type: "text", channel: "sms", direction: "out", outcome: "reached", userId: "x" },
      {
        type: "call",
        channel: "phone",
        direction: "out",
        outcome: "reached",
        at: new Date(now.getTime() + DAY).toISOString(),
      },
    ];
    for (const body of bad) expect((await log(body)).status).toBe(400);
  });

  test("user B can't log against, read or undo user A's contacts", async () => {
    expect(
      (await log({ type: "call", channel: "phone", direction: "out", outcome: "reached" }, bob))
        .status,
    ).toBe(404);
    expect((await send("GET", `/people/${dadId}/contacts`, bob)).status).toBe(404);
    const [first] = await json<{ id: string }[]>(
      await send("GET", `/people/${dadId}/contacts`, alice),
    );
    expect((await send("DELETE", `/contacts/${first?.id}`, bob)).status).toBe(404);
  });
});
