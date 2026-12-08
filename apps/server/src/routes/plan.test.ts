import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { people } from "../db/schema";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";
const DAY = 86_400_000;

type Item = {
  id: string;
  status: string;
  mode: string;
  carried: boolean;
  reason: string;
  dueRatio: number;
  person: { id: string; name: string; circleRank: number };
};
type Occ = {
  key: string;
  slotId: string;
  occursOn: string;
  startTime: string;
  state: string;
  items: Item[];
};
type Week = { focusKey: string | null; occurrences: Occ[]; bonus: { person: { name: string } }[] };

describe.skipIf(!url)("weekly plan API", () => {
  const { db, pool } = createDb(url ?? "");
  let now = new Date("2026-12-08T12:00:00Z"); // Tuesday noon, London on GMT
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
  const ids: Record<string, string> = {};

  const week = async () => json<Week>(await send("GET", "/plan", alice));
  /** "Tue 19:00" → names planned there (not skipped or carried away). */
  const layout = (w: Week) =>
    Object.fromEntries(
      w.occurrences.map((o) => [
        `${o.occursOn} ${o.startTime}`,
        o.items
          .filter((i) => i.status === "planned" || i.status === "done")
          .map((i) => i.person.name),
      ]),
    );
  const itemFor = (w: Week, name: string, status = "planned") =>
    w.occurrences
      .flatMap((o) => o.items.map((i) => ({ ...i, occ: o })))
      .find((i) => i.person.name === name && i.status === status);

  async function addPerson(
    name: string,
    circle: string,
    ratio: number,
    extra: Record<string, unknown> = {},
  ) {
    const circles = await json<{ id: string; name: string; defaultRhythmDays: number }[]>(
      await send("GET", "/circles", alice),
    );
    const c = circles.find((x) => x.name === circle);
    const p = await json<{ id: string; rhythmDays: number }>(
      await send("POST", "/people", alice, { name, circleId: c?.id, ...extra }),
    );
    await db
      .update(people)
      .set({ clockStartedAt: new Date(now.getTime() - ratio * p.rhythmDays * DAY) })
      .where(eq(people.id, p.id));
    ids[name] = p.id;
  }

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
    for (const slot of [
      { weekday: 2, startTime: "19:00", lengthMin: 30, allowedModes: ["call", "text"] },
      { weekday: 4, startTime: "19:00", lengthMin: 60, allowedModes: ["call", "text"] },
      { weekday: 6, startTime: "10:00", lengthMin: 30, allowedModes: ["call", "text"] },
    ]) {
      expect((await send("POST", "/slots", alice, slot)).status).toBe(201);
    }
    await addPerson("Ann", "Inner", 1.2);
    await addPerson("Ben", "Close", 1.0);
    await addPerson("Cat", "Wider", 0.9);
    await addPerson("Dan", "Wider", 0.3);
    await addPerson("Eve", "Keep in touch", 1.0);
  });
  afterAll(async () => {
    await pool.end();
  });

  test("the week is filled slot by slot, best first, nobody twice", async () => {
    const w = await week();
    expect(layout(w)).toEqual({
      "2026-12-08 19:00": ["Ann", "Ben"],
      "2026-12-10 19:00": ["Cat", "Eve"],
      "2026-12-12 10:00": [],
    });
    expect(w.focusKey).toBe(w.occurrences[0]?.key as string);
    expect(itemFor(w, "Ann")?.reason).toBe("It's been a while");
    expect(itemFor(w, "Eve")?.mode).toBe("text");
  });

  test("each item carries its due ratio at the slot, and its circle's place for colour", async () => {
    const w = await week();
    // Ann: 1.2 of a 7-day rhythm at noon, plus the 7 hours until the 19:00 slot.
    expect(itemFor(w, "Ann")?.dueRatio).toBeCloseTo(1.2 + 7 / (7 * 24), 2);
    expect(itemFor(w, "Ben")?.dueRatio).toBeCloseTo(1.0 + 7 / (14 * 24), 2);
    expect(["Ann", "Ben", "Cat", "Eve"].map((n) => itemFor(w, n)?.person.circleRank)).toEqual([
      0, 1, 2, 3,
    ]);
  });

  test("opening it again changes nothing", async () => {
    const a = await week();
    const b = await week();
    expect(b.occurrences.flatMap((o) => o.items.map((i) => i.id))).toEqual(
      a.occurrences.flatMap((o) => o.items.map((i) => i.id)),
    );
  });

  test("logging a call marks their item done; undoing it re-opens it", async () => {
    const res = await send("POST", `/people/${ids.Ann}/contacts`, alice, {
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "reached",
    });
    const { contact } = await json<{ contact: { id: string } }>(res);
    expect(itemFor(await week(), "Ann", "done")).toBeTruthy();
    await send("DELETE", `/contacts/${contact.id}`, alice);
    expect(itemFor(await week(), "Ann", "planned")).toBeTruthy();
  });

  test("skipping carries the person to the next slot that suits them", async () => {
    const ben = itemFor(await week(), "Ben");
    const res = await send("POST", `/plan/items/${ben?.id}/skip`, alice);
    expect(await json(res)).toEqual({
      carriedTo: { slotId: expect.any(String), occursOn: "2026-12-10" },
    });
    const w = await week();
    expect(layout(w)["2026-12-10 19:00"]).toEqual(["Cat", "Eve", "Ben"]);
    expect(itemFor(w, "Ben")?.carried).toBe(true);
    expect(itemFor(w, "Ben", "carried")?.occ.occursOn).toBe("2026-12-08");
  });

  test("moving and swapping, with sensible refusals", async () => {
    let w = await week();
    const cat = itemFor(w, "Cat");
    const sat = w.occurrences[2] as Occ;
    expect(
      (
        await send("PATCH", `/plan/items/${cat?.id}`, alice, {
          slotId: sat.slotId,
          occursOn: sat.occursOn,
        })
      ).status,
    ).toBe(200);
    const tue = w.occurrences[0] as Occ;
    // Tuesday's slot hasn't passed yet, but Ann's already there.
    expect(
      (await send("PATCH", `/plan/items/${cat?.id}`, alice, { personId: ids.Ann })).status,
    ).toBe(409);
    expect(
      (
        await send("PATCH", `/plan/items/${cat?.id}`, alice, {
          slotId: tue.slotId,
          occursOn: "2026-12-01",
        })
      ).status,
    ).toBe(400);

    const options = await json<{ name: string }[]>(
      await send("GET", `/plan/items/${cat?.id}/swaps`, alice),
    );
    expect(options.map((o) => o.name)).toEqual(["Dan"]);
    expect(
      (await send("PATCH", `/plan/items/${cat?.id}`, alice, { personId: ids.Dan })).status,
    ).toBe(200);
    w = await week();
    expect(layout(w)["2026-12-12 10:00"]).toEqual(["Dan"]);
  });

  test("a slot that passes untouched carries its people on, once", async () => {
    now = new Date("2026-12-09T09:00:00Z"); // Wednesday morning: Tuesday evening went by
    const w = await week();
    // The view starts today, so Tuesday has gone; Ann waits on Thursday, marked carried.
    expect(w.occurrences[0]?.occursOn).toBe("2026-12-10");
    expect(itemFor(w, "Ann")).toMatchObject({ carried: true, occ: { occursOn: "2026-12-10" } });
    expect(w.focusKey).toBe(w.occurrences.find((o) => o.occursOn === "2026-12-10")?.key as string);
    // Skipping a carried item doesn't carry it again.
    const ann = itemFor(w, "Ann");
    expect(await json(await send("POST", `/plan/items/${ann?.id}/skip`, alice))).toEqual({
      carriedTo: null,
    });
  });

  test("re-plan clears upcoming planned items (not carried ones) and plans afresh", async () => {
    const res = await send("POST", "/plan/replan", alice);
    const w = await json<Week>(res);
    expect(layout(w)["2026-12-10 19:00"]).toEqual(expect.arrayContaining(["Ben"]));
    expect(itemFor(w, "Ben")?.carried).toBe(true);
  });

  test("skip a whole slot", async () => {
    const w = await week();
    const thu = w.occurrences.find((o) => o.occursOn === "2026-12-10") as Occ;
    const res = await send("POST", "/plan/skip-slot", alice, {
      slotId: thu.slotId,
      occursOn: thu.occursOn,
    });
    const { skipped } = await json<{ skipped: number }>(res);
    expect(skipped).toBeGreaterThan(0);
    const after = (await week()).occurrences.find((o) => o.key === thu.key) as Occ;
    expect(after.items.some((i) => i.status === "planned" && !i.carried)).toBe(false);
  });

  test("user B can't see or change user A's plan", async () => {
    const w = await week();
    const any = w.occurrences.flatMap((o) => o.items)[0];
    const bobs = await json<Week>(await send("GET", "/plan", bob));
    expect(bobs.occurrences).toEqual([]);
    expect((await send("POST", `/plan/items/${any?.id}/skip`, bob)).status).toBe(404);
    expect((await send("PATCH", `/plan/items/${any?.id}`, bob, { personId: ids.Dan })).status).toBe(
      404,
    );
    expect((await send("GET", `/plan/items/${any?.id}/swaps`, bob)).status).toBe(404);
  });
});

describe.skipIf(!url)("short rhythms", () => {
  test("someone on a 2-day rhythm comes up more than once a week", async () => {
    const { db, pool } = createDb(url ?? "");
    const now = new Date("2026-12-07T08:00:00Z"); // Monday morning
    const app = createApp({
      db,
      auth: createAuth(db, {
        BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
        BETTER_AUTH_URL: ORIGIN,
        SIGNUP_ALLOWLIST: [],
      }),
      clock: () => now,
    });
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "c",
        email: "carol@example.com",
        password: "correct horse battery",
      }),
    });
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const send = (method: string, path: string, body?: unknown) =>
      app.request(`/api${path}`, {
        method,
        headers: { origin: ORIGIN, cookie, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    for (let weekday = 1; weekday <= 7; weekday++) {
      await send("POST", "/slots", {
        weekday,
        startTime: "19:00",
        lengthMin: 20,
        allowedModes: ["call"],
      });
    }
    const circles = (await (await send("GET", "/circles")).json()) as {
      id: string;
      name: string;
    }[];
    const inner = circles.find((c) => c.name === "Inner");
    const p = (await (
      await send("POST", "/people", { name: "Gran", circleId: inner?.id, rhythmDays: 2 })
    ).json()) as { id: string };
    await db
      .update(people)
      .set({ clockStartedAt: new Date(now.getTime() - 2 * DAY) })
      .where(eq(people.id, p.id));
    const w = (await (await send("GET", "/plan")).json()) as Week;
    const days = w.occurrences.filter((o) => o.items.length > 0).map((o) => o.occursOn);
    expect(days.length).toBeGreaterThanOrEqual(3);
    expect(days[0]).toBe("2026-12-07");

    // A call today settles today's item only; the later ones are separate catch-ups.
    await send("POST", `/people/${p.id}/contacts`, {
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "reached",
    });
    const after = (await (await send("GET", "/plan")).json()) as Week;
    const statuses = after.occurrences.flatMap((o) => o.items.map((i) => [o.occursOn, i.status]));
    expect(statuses[0]).toEqual(["2026-12-07", "done"]);
    expect(statuses.slice(1).every(([, s]) => s === "planned")).toBe(true);
    expect(statuses.length).toBe(days.length);
    await pool.end();
  });
});
