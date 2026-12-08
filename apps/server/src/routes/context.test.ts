/**
 * Stage 15: follow-ups, "last time", birthdays, no-answer retries, the monthly summary and the
 * shortfall check, through the API and the scheduler's people reminders. Time moves forward
 * through the tests, from Tuesday 8 December 2026 (London, on GMT) to New Year's Day.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { PushPayload } from "@pa/shared";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { people, planItems, pushSubscriptions, timeSlots } from "../db/schema";
import { forUser } from "../db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createPusher, type SendFn } from "../push";
import { remindUserAboutPeople } from "../reminders/people-reminders";

const ORIGIN = "http://localhost:5173";
const DAY = 86_400_000;

type Item = {
  id: string;
  status: string;
  mode: string;
  carried: boolean;
  retry: boolean;
  reason: string;
  context: { followUps: { id: string; text: string }[]; lastNote: { text: string } | null };
  person: { id: string; name: string };
};
type Occ = { occursOn: string; startTime: string; items: Item[] };
type Week = { occurrences: Occ[]; shortfall: { planned: number; missed: number } | null };
type FollowUp = { id: string; text: string; dueAfter: string | null; doneAt: string | null };

describe.skipIf(!url)("context, follow-ups and slips", () => {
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
  const sent: PushPayload[] = [];
  const sendPush: SendFn = async (_s, body) => {
    sent.push(JSON.parse(body));
    return { statusCode: 201 };
  };
  const pusher = createPusher(
    { publicKey: "pk", privateKey: "sk", subject: "mailto:t@example.com" },
    sendPush,
  );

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
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
    return { cookie, id: user.id };
  };

  let alice = "";
  let aliceId = "";
  let bob = "";
  const ids: Record<string, string> = {};
  let tuesdaySlot = "";

  const at = (iso: string) => {
    now = new Date(iso);
  };
  const week = async () => json<Week>(await send("GET", "/plan", alice));
  const itemsFor = (w: Week, name: string) =>
    w.occurrences.flatMap((o) =>
      o.items.filter((i) => i.person.name === name).map((i) => ({ ...i, occ: o })),
    );
  const remind = (iso: string) => {
    at(iso);
    return remindUserAboutPeople(db, pusher, aliceId, now);
  };
  const followUpsOf = async (name: string) =>
    json<FollowUp[]>(await send("GET", `/people/${ids[name]}/follow-ups`, alice));
  const log = async (name: string, body: Record<string, unknown>) =>
    json<{ contact: { id: string }; retry: { occursOn: string } | null }>(
      await send("POST", `/people/${ids[name]}/contacts`, alice, body),
    );

  async function addPerson(name: string, circle: string, ratio: number, extra = {}) {
    const circles = await json<{ id: string; name: string }[]>(
      await send("GET", "/circles", alice),
    );
    const p = await json<{ id: string; rhythmDays: number }>(
      await send("POST", "/people", alice, {
        name,
        circleId: circles.find((c) => c.name === circle)?.id,
        ...extra,
      }),
    );
    await db
      .update(people)
      .set({ clockStartedAt: new Date(now.getTime() - ratio * p.rhythmDays * DAY) })
      .where(eq(people.id, p.id));
    ids[name] = p.id;
  }

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    ({ cookie: alice, id: aliceId } = await signUp("alice@example.com"));
    ({ cookie: bob } = await signUp("bob@example.com"));
    await forUser(db, aliceId).insert(pushSubscriptions, {
      endpoint: "https://push.example.com/alice",
      p256dh: "key",
      auth: "auth",
    });
    for (const slot of [
      { weekday: 2, startTime: "19:00", lengthMin: 30, allowedModes: ["call", "text"] },
      { weekday: 4, startTime: "19:00", lengthMin: 60, allowedModes: ["call", "text"] },
    ]) {
      const res = await send("POST", "/slots", alice, slot);
      if (slot.weekday === 2) tuesdaySlot = (await json<{ id: string }>(res)).id;
    }
    await addPerson("Ann", "Inner", 1.2, { phone: "07700 900123" });
    await addPerson("Dan", "Wider", 0.3, { phone: "07700 900456" });
    await addPerson("Kofi Mensah", "Close", 0.2, {
      whatsapp: "+233 24 123 4567",
      timeZone: "Africa/Accra",
      birthMonth: 12,
      birthDay: 11,
      birthYear: 1986,
    });
  });
  afterAll(async () => {
    await pool.end();
  });

  test("follow-ups: add, list and keep to their owner", async () => {
    const res = await send("POST", `/people/${ids.Dan}/follow-ups`, alice, {
      text: "Ask how the interview went",
      dueAfter: "2026-12-15",
    });
    expect(res.status).toBe(201);
    const f = await json<FollowUp>(res);
    expect(await followUpsOf("Dan")).toMatchObject([
      { text: "Ask how the interview went", dueAfter: "2026-12-15", doneAt: null },
    ]);
    expect((await send("GET", `/people/${ids.Dan}/follow-ups`, bob)).status).toBe(404);
    expect((await send("PATCH", `/follow-ups/${f.id}`, bob, { done: true })).status).toBe(404);
    expect((await send("DELETE", `/follow-ups/${f.id}`, bob)).status).toBe(404);
    expect((await send("POST", `/people/${ids.Dan}/follow-ups`, bob, { text: "x" })).status).toBe(
      404,
    );
    // Dan mentions the interview: that becomes "last time".
    await log("Dan", {
      type: "text",
      channel: "whatsapp",
      direction: "in",
      outcome: "reached",
      note: "Nervous about Tuesday's interview",
    });
  });

  test("a call nobody answered is retried from the next day, and undo takes it back", async () => {
    at("2026-12-08T19:05:00Z");
    const before = await week();
    expect(itemsFor(before, "Ann")[0]?.occ.occursOn).toBe("2026-12-08");
    // Dan's follow-up is from the 15th: not this week (to Monday 14th).
    expect(itemsFor(before, "Dan")).toEqual([]);

    const { contact, retry } = await log("Ann", {
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "no_answer",
    });
    expect(retry?.occursOn).toBe("2026-12-10");
    let w = await week();
    let ann = itemsFor(w, "Ann");
    expect(ann.map((i) => [i.occ.occursOn, i.status, i.retry])).toEqual([
      ["2026-12-08", "skipped", false],
      ["2026-12-10", "planned", true],
    ]);
    expect(ann[1]?.reason).toContain("No answer last time, so worth another try");
    expect(w.shortfall).toBeNull();

    expect((await send("DELETE", `/contacts/${contact.id}`, alice)).status).toBe(200);
    ann = itemsFor(await week(), "Ann");
    expect(ann.map((i) => [i.occ.occursOn, i.status])).toEqual([["2026-12-08", "planned"]]);

    // Again, for real this time; then Ann picks up on Thursday.
    await log("Ann", { type: "call", channel: "phone", direction: "out", outcome: "no_answer" });
    at("2026-12-10T19:10:00Z");
    await log("Ann", { type: "call", channel: "phone", direction: "out", outcome: "reached" });
    w = await week();
    expect(itemsFor(w, "Ann").find((i) => i.retry)?.status).toBe("done");
  });

  test("a birthday: a few days early, then on the day with a ready message", async () => {
    sent.length = 0;
    expect(await remind("2026-12-09T10:00:00Z")).toBe("sent");
    expect(sent).toEqual([
      {
        title: "Kofi Mensah's birthday is on Friday",
        body: "Kofi turns 40. A good moment to plan a call or a card.",
        url: `/people/${ids["Kofi Mensah"]}`,
        tag: `occasion-${ids["Kofi Mensah"]}-birthday`,
        actions: [],
      },
    ]);
    expect(await remind("2026-12-10T10:00:00Z")).toBe("already-sent");
    // Not in quiet hours (until 08:00), then once in the morning.
    expect(await remind("2026-12-11T07:00:00Z")).toBe("nothing-due");
    expect(await remind("2026-12-11T09:00:00Z")).toBe("sent");
    expect(sent[1]).toMatchObject({
      title: "It's Kofi Mensah's birthday today",
      body: "Kofi turns 40 today. They'd love to hear from you.",
      actions: [
        {
          title: "Message Kofi",
          url: `https://wa.me/233241234567?text=${encodeURIComponent("Happy birthday, Kofi! I hope you have a lovely day.")}`,
        },
      ],
    });
    expect(await remind("2026-12-11T09:05:00Z")).toBe("already-sent");
    expect(sent).toHaveLength(2);
  });

  test("a dated follow-up brings them up from its date, with last time's note", async () => {
    at("2026-12-12T12:00:00Z");
    const dan = itemsFor(await week(), "Dan");
    expect(dan.map((i) => i.occ.occursOn)).toEqual(["2026-12-15"]);
    expect(dan[0]?.reason).toBe("Something to follow up on");
    expect(dan[0]?.context).toMatchObject({
      followUps: [{ text: "Ask how the interview went" }],
      lastNote: { text: "Nervous about Tuesday's interview" },
    });

    // Anyone else in that slot steps aside, so Dan's notification is his alone.
    for (const o of (await week()).occurrences.filter((x) => x.occursOn === "2026-12-15")) {
      for (const i of o.items.filter((x) => x.person.name !== "Dan" && x.status === "planned")) {
        expect((await send("POST", `/plan/items/${i.id}/skip`, alice)).status).toBe(200);
      }
    }
    sent.length = 0;
    expect(await remind("2026-12-15T18:56:00Z")).toBe("sent");
    expect(sent[0]).toMatchObject({
      title: "Time to call Dan",
      body: "Something to follow up on.\nAsk how the interview went\nLast time: Nervous about Tuesday's interview",
      actions: [{ title: "Call Dan", url: "tel:+447700900456" }],
    });
  });

  test("ticking off follow-ups while logging, noting a new one, and undo", async () => {
    const [open] = await followUpsOf("Dan");
    const { contact } = await log("Dan", {
      type: "call",
      channel: "phone",
      direction: "out",
      outcome: "reached",
      followUpsDone: [open?.id],
      followUp: { text: "Ask if they got the job", dueAfter: "2026-12-22" },
    });
    expect(
      (await followUpsOf("Dan")).map((f) => [f.text, f.doneAt === null ? "open" : "done"]),
    ).toEqual([
      ["Ask if they got the job", "open"],
      ["Ask how the interview went", "done"],
    ]);
    expect((await send("DELETE", `/contacts/${contact.id}`, alice)).status).toBe(200);
    expect(
      (await followUpsOf("Dan")).map((f) => [f.text, f.doneAt === null ? "open" : "done"]),
    ).toEqual([["Ask how the interview went", "open"]]);
    // Ticked off by hand, then removed.
    const id = open?.id ?? "";
    const done = await json<FollowUp>(
      await send("PATCH", `/follow-ups/${id}`, alice, { done: true }),
    );
    expect(done.doneAt).not.toBeNull();
    expect((await send("DELETE", `/follow-ups/${id}`, alice)).status).toBe(200);
    expect(await followUpsOf("Dan")).toEqual([]);
  });

  test("a quiet summary early in the month, once, and the capacity nudge after repeated slips", async () => {
    sent.length = 0;
    expect(await remind("2027-01-01T10:00:00Z")).toBe("sent");
    expect(sent.find((p) => p.title === "Your December")).toEqual({
      title: "Your December",
      body: "You spoke to 2 of your people in December. Lovely to look back on.",
      url: "/people",
      tag: "monthly-summary",
    });
    expect(await remind("2027-01-02T10:00:00Z")).toBe("already-sent");

    // Two weeks of slots that kept slipping.
    const slot = await forUser(db, aliceId).findOne(timeSlots, eq(timeSlots.id, tuesdaySlot));
    expect(slot).toBeDefined();
    const scoped = forUser(db, aliceId);
    await scoped.insertOrSkip(
      planItems,
      ["2026-12-21", "2026-12-23", "2026-12-28", "2026-12-30"].flatMap((occursOn) =>
        ["Ann", "Dan"].map((name) => ({
          slotId: tuesdaySlot,
          occursOn,
          personId: ids[name] ?? "",
          mode: "call" as const,
          status: "skipped" as const,
        })),
      ),
    );
    const w = await week();
    expect(w.shortfall?.missed).toBeGreaterThanOrEqual(8);
  });
});
