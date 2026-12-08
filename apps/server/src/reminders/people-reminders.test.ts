import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { PushPayload } from "@pa/shared";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { people, pushSubscriptions } from "../db/schema";
import { forUser } from "../db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createMailer, type EmailMessage } from "../email/mailer";
import { createPusher, type SendFn } from "../push";
import { remindUserAboutPeople } from "./people-reminders";
import { sendDigest } from "./weekly-digest";

const ORIGIN = "http://localhost:5173";
const DAY = 86_400_000;

describe.skipIf(!url)("people reminders", () => {
  const { db, pool } = createDb(url ?? "");
  let now = new Date("2026-12-08T12:00:00Z"); // Tuesday, London on GMT
  const sent: PushPayload[] = [];
  const send: SendFn = async (_s, body) => {
    sent.push(JSON.parse(body));
    return { statusCode: 201 };
  };
  const pusher = createPusher(
    { publicKey: "pk", privateKey: "sk", subject: "mailto:t@example.com" },
    send,
  );
  const outbox: EmailMessage[] = [];
  const mailer = createMailer(
    { apiKey: "re_test", from: "PA <onboarding@resend.dev>" },
    async (m) => {
      outbox.push(m);
      return { id: `email-${outbox.length}` };
    },
  );
  const app = createApp({
    db,
    auth: createAuth(db, {
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      BETTER_AUTH_URL: ORIGIN,
      SIGNUP_ALLOWLIST: [],
    }),
    clock: () => now,
  });

  let cookie = "";
  let userId = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { origin: ORIGIN, cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res.json() as Promise<{ id: string; rhythmDays: number; name: string }>;
  };
  const remind = (iso: string) => {
    now = new Date(iso);
    return remindUserAboutPeople(db, pusher, userId, now);
  };
  const addPerson = async (body: Record<string, unknown>, ratio: number) => {
    const p = await call("POST", "/people", body);
    await db
      .update(people)
      .set({ clockStartedAt: new Date(now.getTime() - ratio * p.rhythmDays * DAY) })
      .where(eq(people.id, p.id));
  };

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Chris",
        email: "chris@example.com",
        password: "correct horse battery",
      }),
    });
    cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    userId = ((await res.clone().json()) as { user: { id: string } }).user.id;
    await forUser(db, userId).insert(pushSubscriptions, {
      endpoint: "https://push.example.com/abc",
      p256dh: "key",
      auth: "auth",
    });
    for (const slot of [
      { weekday: 2, startTime: "19:00", lengthMin: 30, allowedModes: ["call", "text"] },
      { weekday: 4, startTime: "19:00", lengthMin: 60, allowedModes: ["call", "text"] },
    ]) {
      await call("POST", "/slots", slot);
    }
    const circles = (await call("GET", "/circles")) as unknown as { id: string; name: string }[];
    const circle = (n: string) => circles.find((c) => c.name === n)?.id;
    await addPerson(
      {
        name: "Mum",
        circleId: circle("Inner"),
        phone: "07700 900123",
        birthMonth: 12,
        birthDay: 16,
      },
      1.2,
    );
    await addPerson(
      {
        name: "Kofi",
        circleId: circle("Close"),
        whatsapp: "+233 24 123 4567",
        timeZone: "Africa/Accra",
      },
      1.0,
    );
  });
  afterAll(async () => {
    await pool.end();
  });

  test("nothing before the slot", async () => {
    expect(await remind("2026-12-08T12:00:00Z")).toBe("nothing-due");
    expect(sent).toHaveLength(0);
  });

  test("one notification as the slot starts, naming people, their time and call buttons", async () => {
    expect(await remind("2026-12-08T18:56:00Z")).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      title: "Your 19:00 slot: Mum and Kofi",
      body: "Mum: a call\nKofi: a call, 19:00 there",
      url: "/",
      tag: expect.stringMatching(/^slot-/),
      actions: [
        { action: expect.any(String), title: "Call Mum", url: "tel:+447700900123" },
        { action: expect.any(String), title: "WhatsApp Kofi", url: "https://wa.me/233241234567" },
      ],
    });
  });

  test("exactly once: later ticks in the slot, and after it, send nothing more", async () => {
    expect(await remind("2026-12-08T19:01:00Z")).toBe("already-sent");
    expect(await remind("2026-12-08T19:26:00Z")).toBe("already-sent");
    expect(await remind("2026-12-08T19:31:00Z")).toBe("nothing-due");
    expect(sent).toHaveLength(1);
  });

  test("two schedulers at once still send one", async () => {
    // Tuesday's slot passed untouched, so Mum and Kofi are planned again for Thursday.
    await remind("2026-12-09T12:00:00Z");
    now = new Date("2026-12-10T18:57:00Z");
    const results = await Promise.all([
      remindUserAboutPeople(db, pusher, userId, now),
      remindUserAboutPeople(db, pusher, userId, now),
    ]);
    expect(results.sort()).toEqual(["already-sent", "sent"]);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.title).toBe("Your 19:00 slot: Mum and Kofi");
  });

  test("Sunday's week-ahead summary waits out quiet hours, then goes once", async () => {
    expect(await remind("2026-12-13T21:45:00Z")).toBe("nothing-due"); // quiet from 21:30
    expect(await remind("2026-12-14T08:30:00Z")).toBe("sent"); // Monday morning catch-up
    const summary = sent.find((p) => p.title === "Your week ahead");
    // Mum's birthday on Wednesday gets its few-days-early reminder in the same tick (Stage 15).
    expect(sent.at(-1)?.title).toBe("Mum's birthday is on Wednesday");
    expect(summary?.title).toBe("Your week ahead");
    expect(summary?.body).toMatch(/^\d+ calls? across \d+ slots?\. First up: Monday|Tuesday/);
    expect(summary?.url).toBe("/week");
    expect(await remind("2026-12-14T08:35:00Z")).toBe("already-sent");
  });

  test("the Sunday email has the people plan and upcoming birthdays", async () => {
    now = new Date("2026-12-13T18:10:00Z");
    const data = await sendDigest(
      db,
      { mailer, appUrl: ORIGIN, secret: "s".repeat(32) },
      userId,
      now,
    );
    expect(data.people?.occasions).toEqual([{ name: "Mum", what: "birthday", on: "2026-12-16" }]);
    expect(data.people?.slots.length).toBeGreaterThan(0);
    // Nobody is planned twice in the week (Mum's on a 7-day rhythm).
    const names = data.people?.slots.flatMap((s) => s.people.map((p) => p.name)) ?? [];
    expect(names.filter((n) => n === "Mum")).toHaveLength(1);
    const email = outbox.at(-1);
    expect(email?.subject).toMatch(/^Your week ahead: \d+ catch-ups?, nothing leaving$/);
    expect(email?.text?.toLowerCase()).toContain("your people this week");
    expect(email?.text).toContain("Mum's birthday is on Wednesday 16 December.");
    expect(email?.text).toMatch(/Mum \(call\)/);
  });
});
