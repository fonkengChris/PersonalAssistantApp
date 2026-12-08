import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";

type Slot = { id: string; weekday: number; startTime: string; lengthMin: number };
type Capacity = {
  requiredMinutes: number;
  availableMinutes: number;
  shortMinutes: number;
  fits: boolean;
  hardToReach: { name: string; reach: string }[];
  suggestions: { kind: string }[];
};

describe.skipIf(!url)("slots and capacity API", () => {
  const { db, pool } = createDb(url ?? "");
  const app = createApp({
    db,
    auth: createAuth(db, {
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      BETTER_AUTH_URL: ORIGIN,
      SIGNUP_ALLOWLIST: [],
    }),
    clock: () => new Date("2026-12-08T12:00:00Z"),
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
  let monday: Slot;
  const slot = (weekday: number, startTime: string, lengthMin = 60) => ({
    weekday,
    startTime,
    lengthMin,
    allowedModes: ["call", "text"],
  });

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
  });
  afterAll(async () => {
    await pool.end();
  });

  test("add slots; they come back in week order as HH:MM", async () => {
    const res = await send("POST", "/slots", alice, slot(3, "19:00"));
    expect(res.status).toBe(201);
    monday = await json<Slot>(await send("POST", "/slots", alice, slot(1, "18:30", 45)));
    expect(monday.startTime).toBe("18:30");
    const list = await json<Slot[]>(await send("GET", "/slots", alice));
    expect(list.map((s) => [s.weekday, s.startTime])).toEqual([
      [1, "18:30"],
      [3, "19:00"],
    ]);
  });

  test("overlapping slots are refused, kindly", async () => {
    const res = await send("POST", "/slots", alice, slot(1, "19:00"));
    expect(res.status).toBe(409);
    expect((await json<{ with: string }>(res)).with).toBe("Monday");
    expect(
      (await send("PATCH", `/slots/${monday.id}`, alice, { weekday: 3, startTime: "19:30" }))
        .status,
    ).toBe(409);
    // Moving it clear is fine, and its own old time doesn't count against it.
    const moved = await send("PATCH", `/slots/${monday.id}`, alice, {
      startTime: "18:00",
      lengthMin: 60,
    });
    expect(moved.status).toBe(200);
    // A paused slot doesn't block.
    await send("PATCH", `/slots/${monday.id}`, alice, { active: false });
    expect((await send("POST", "/slots", alice, slot(1, "18:30", 30))).status).toBe(201);
    expect((await send("PATCH", `/slots/${monday.id}`, alice, { active: true })).status).toBe(409);
  });

  test("capacity: needs vs given, with suggestions when short", async () => {
    const circles = await json<{ id: string; name: string }[]>(
      await send("GET", "/circles", alice),
    );
    const inner = circles.find((c) => c.name === "Inner");
    const importRes = await send("POST", "/people/import", alice, {
      circleId: inner?.id,
      people: Array.from({ length: 8 }, (_, i) => ({ name: `Person ${i}` })),
    });
    expect(importRes.status).toBe(201);
    await send("POST", "/people", alice, {
      name: "Mia",
      circleId: inner?.id,
      timeZone: "Australia/Sydney",
      acceptableEnd: "17:30",
    });

    const cap = await json<Capacity>(await send("GET", "/capacity", alice));
    // 9 Inner people, a 15-minute call each week: 135 minutes. Active slots: 60 + 30.
    expect(cap.requiredMinutes).toBe(135);
    expect(cap.availableMinutes).toBe(90);
    expect(cap).toMatchObject({ shortMinutes: 45, fits: false });
    expect(cap.suggestions.at(-1)?.kind).toBe("add_time");
    expect(cap.hardToReach).toEqual([expect.objectContaining({ name: "Mia", reach: "never" })]);
  });

  test("user B can't see, change or remove user A's slots", async () => {
    expect(await json(await send("GET", "/slots", bob))).toEqual([]);
    expect((await send("PATCH", `/slots/${monday.id}`, bob, { lengthMin: 5 })).status).toBe(404);
    expect((await send("DELETE", `/slots/${monday.id}`, bob)).status).toBe(404);
    expect((await json<Capacity>(await send("GET", "/capacity", bob))).requiredMinutes).toBe(0);
    expect((await send("DELETE", `/slots/${monday.id}`, alice)).status).toBe(200);
  });

  test("bad slots are refused", async () => {
    for (const body of [
      slot(0, "19:00"),
      slot(1, "25:00"),
      { ...slot(2, "19:00"), allowedModes: [] },
      { ...slot(2, "19:00"), lengthMin: 2 },
    ]) {
      expect((await send("POST", "/slots", alice, body)).status).toBe(400);
    }
  });
});
