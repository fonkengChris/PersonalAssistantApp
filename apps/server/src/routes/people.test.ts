import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "correct horse battery";
const DAY = 86_400_000;

type Circle = { id: string; name: string; defaultRhythmDays: number; defaultMode: string };
type Person = {
  id: string;
  name: string;
  circleId: string;
  phoneE164: string | null;
  whatsappE164: string | null;
  timeZone: string;
  rhythmDays: number;
  mode: string;
  acceptableStart: string;
  clockStartedAt: string;
  birthMonth: number | null;
  birthDay: number | null;
};

describe.skipIf(!url)("people API", () => {
  const { db, pool } = createDb(url ?? "");
  const now = new Date("2026-12-08T12:00:00Z");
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
      body: JSON.stringify({ name: email.split("@")[0], email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };

  let alice: string;
  let bob: string;
  let circle: Record<string, Circle>;
  let mumId: string;

  const daysUntilDue = (p: Person) =>
    Math.round(
      ((new Date(p.clockStartedAt).getTime() + p.rhythmDays * DAY - now.getTime()) / DAY) * 100,
    ) / 100;

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
    const list = await json<Circle[]>(await send("GET", "/circles", alice));
    circle = Object.fromEntries(list.map((c) => [c.name, c]));
  });

  afterAll(async () => {
    await pool.end();
  });

  test("a new person takes the circle's rhythm, the user's time zone, an E.164 number and a staggered clock", async () => {
    const res = await send("POST", "/people", alice, {
      name: "Mum",
      circleId: circle.Inner?.id,
      phone: "07700 900123",
      whatsapp: "+44 7700 900123",
    });
    expect(res.status).toBe(201);
    const mum = await json<Person>(res);
    mumId = mum.id;
    expect(mum).toMatchObject({
      rhythmDays: 7,
      mode: "call",
      timeZone: "Europe/London",
      phoneE164: "+447700900123",
      whatsappE164: "+447700900123",
      acceptableStart: "09:00:00",
    });
    expect(daysUntilDue(mum)).toBe(3.5);

    // The next Inner person fills a gap instead of falling due the same day.
    const dad = await json<Person>(
      await send("POST", "/people", alice, { name: "Dad", circleId: circle.Inner?.id }),
    );
    expect(daysUntilDue(dad)).toBe(1.75);
  });

  test("details can be given up front: text mode, a time zone abroad, hours and birthday", async () => {
    const res = await send("POST", "/people", alice, {
      name: "Kofi",
      circleId: circle.Wider?.id,
      phone: "+233 24 123 4567",
      mode: "text",
      rhythmDays: 60,
      timeZone: "Africa/Accra",
      acceptableStart: "08:00",
      acceptableEnd: "20:30",
      birthMonth: 2,
      birthDay: 29,
      notes: "Loves football",
    });
    expect(res.status).toBe(201);
    expect(await json<Person>(res)).toMatchObject({
      mode: "text",
      rhythmDays: 60,
      timeZone: "Africa/Accra",
      acceptableStart: "08:00:00",
      birthMonth: 2,
      birthDay: 29,
    });
  });

  test("bad input is refused with a reason", async () => {
    const bad = [
      { name: "X", circleId: circle.Inner?.id, phone: "not a number" },
      { name: "X", circleId: circle.Inner?.id, timeZone: "Atlantis/Lost" },
      { name: "X", circleId: circle.Inner?.id, acceptableStart: "22:00", acceptableEnd: "08:00" },
      { name: "X", circleId: circle.Inner?.id, birthMonth: 4, birthDay: 31 },
      { name: "", circleId: circle.Inner?.id },
    ];
    for (const body of bad) expect((await send("POST", "/people", alice, body)).status).toBe(400);
    // PATCH checks the merged person: an end before the stored start.
    const res = await send("PATCH", `/people/${mumId}`, alice, { acceptableEnd: "08:00" });
    expect(res.status).toBe(400);
    expect((await json<{ error: string }>(res)).error).toMatch(/end after they start/);
  });

  test("editing changes only what was sent; leaving the phone out keeps it", async () => {
    const res = await send("PATCH", `/people/${mumId}`, alice, {
      name: "Mum",
      timeZone: "America/Toronto",
      rhythmDays: 10,
    });
    expect(res.status).toBe(200);
    const mum = await json<Person>(res);
    expect(mum).toMatchObject({
      timeZone: "America/Toronto",
      rhythmDays: 10,
      phoneE164: "+447700900123",
    });
    const cleared = await json<Person>(
      await send("PATCH", `/people/${mumId}`, alice, { whatsapp: null }),
    );
    expect(cleared.whatsappE164).toBeNull();
  });

  test("import adds picked contacts with staggered clocks and skips numbers already known", async () => {
    const res = await send("POST", "/people/import", alice, {
      circleId: circle.Close?.id,
      people: [
        { name: "Ama", phone: "07700 900201", whatsapp: "07700 900201" },
        { name: "Mum again", phone: "+447700900123" },
        { name: "Ben", phone: "07700 900202" },
        { name: "Ben (work)", phone: "+44 7700 900202" },
        { name: "Cara" },
      ],
    });
    expect(res.status).toBe(201);
    const { added, skipped } = await json<{ added: Person[]; skipped: string[] }>(res);
    expect(added.map((p) => p.name)).toEqual(["Ama", "Ben", "Cara"]);
    expect(skipped).toEqual(["Mum again", "Ben (work)"]);
    expect(added.every((p) => p.rhythmDays === 14 && p.mode === "call")).toBe(true);
    expect(new Set(added.map(daysUntilDue)).size).toBe(3);
    expect(added.map(daysUntilDue).every((d) => d > 0 && d < 14)).toBe(true);
  });

  test("bulk-assign moves people to a circle and takes its rhythm and mode", async () => {
    const all = await json<Person[]>(await send("GET", "/people", alice));
    const close = all.filter((p) => p.circleId === circle.Close?.id);
    const res = await send("POST", "/people/circle", alice, {
      ids: close.map((p) => p.id),
      circleId: circle["Keep in touch"]?.id,
      useCircleRhythm: true,
    });
    expect(await json(res)).toEqual({ moved: 3 });
    const after = await json<Person[]>(await send("GET", "/people", alice));
    const moved = after.filter((p) => close.some((c) => c.id === p.id));
    expect(moved.every((p) => p.rhythmDays === 90 && p.mode === "text")).toBe(true);
    // Clocks keep running.
    expect(moved.map((p) => p.clockStartedAt).sort()).toEqual(
      close.map((p) => p.clockStartedAt).sort(),
    );
  });

  test("user B can't see, change, move, delete or file into user A's people and circles", async () => {
    expect((await send("GET", `/people/${mumId}`, bob)).status).toBe(404);
    expect((await send("PATCH", `/people/${mumId}`, bob, { name: "Mine" })).status).toBe(404);
    expect((await send("DELETE", `/people/${mumId}`, bob)).status).toBe(404);
    expect(await json(await send("GET", "/people", bob))).toEqual([]);

    const bobsCircles = await json<Circle[]>(await send("GET", "/circles", bob));
    const moved = await send("POST", "/people/circle", bob, {
      ids: [mumId],
      circleId: bobsCircles[0]?.id,
      useCircleRhythm: true,
    });
    expect(await json(moved)).toEqual({ moved: 0 });
    // Alice's circle can't be used by Bob, nor Bob's by Alice.
    expect(
      (await send("POST", "/people", bob, { name: "Sneaky", circleId: circle.Inner?.id })).status,
    ).toBe(404);
    expect(
      (await send("PATCH", `/people/${mumId}`, alice, { circleId: bobsCircles[0]?.id })).status,
    ).toBe(404);
    expect((await json<Person>(await send("GET", `/people/${mumId}`, alice))).circleId).toBe(
      circle.Inner?.id as string,
    );
  });

  test("deleting someone removes them", async () => {
    expect((await send("DELETE", `/people/${mumId}`, alice)).status).toBe(200);
    expect((await send("GET", `/people/${mumId}`, alice)).status).toBe(404);
  });

  test("people routes need a session", async () => {
    expect((await app.request("/api/people")).status).toBe(401);
  });
});
