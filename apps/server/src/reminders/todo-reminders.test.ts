import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { PushPayload } from "@pa/shared";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { pushSubscriptions } from "../db/schema";
import { forUser } from "../db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createPusher, type SendFn } from "../push";
import { remindUserTodos } from "./todo-reminders";

const ORIGIN = "http://localhost:5173";

// biome-ignore lint/suspicious/noExplicitAny: API responses are checked field by field below.
type Json = any;

describe.skipIf(!url)("to-do reminders", () => {
  const { db, pool } = createDb(url ?? "");
  let now = new Date("2026-12-09T10:00:00Z"); // GMT: local time = UTC
  const sent: PushPayload[] = [];
  let status = 201;
  const send: SendFn = async (_s, body) => {
    if (status >= 400) throw Object.assign(new Error("push failed"), { statusCode: status });
    sent.push(JSON.parse(body));
    return { statusCode: status };
  };
  const app = createApp({
    db,
    auth: createAuth(db, {
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      BETTER_AUTH_URL: ORIGIN,
      SIGNUP_ALLOWLIST: [],
    }),
    clock: () => now,
  });
  const pusher = createPusher(
    { publicKey: "pk", privateKey: "sk", subject: "mailto:t@example.com" },
    send,
  );

  let cookie = "";
  let userId = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const headers = new Headers({ origin: ORIGIN, cookie });
    if (body !== undefined) headers.set("content-type", "application/json");
    const res = await app.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await res.json()) as Json;
  };
  const remind = (iso: string) => {
    now = new Date(iso);
    return remindUserTodos(db, pusher, userId, now);
  };

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Sam",
        email: "sam@example.com",
        password: "correct horse battery",
      }),
    });
    cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    userId = ((await res.clone().json()) as { user: { id: string } }).user.id;
  });

  beforeEach(() => {
    sent.length = 0;
    status = 201;
  });

  afterAll(async () => {
    await pool.end();
  });

  test("nothing to send without a device, and nothing is claimed", async () => {
    await call("POST", "/todos", {
      title: "Book the MOT",
      date: "2026-12-09",
      time: "14:30",
      remindBeforeMin: 15,
    });
    expect(await remind("2026-12-09T14:15:00Z")).toBe("no-devices");
    await forUser(db, userId).insert(pushSubscriptions, {
      endpoint: "https://push.example.com/phone",
      p256dh: "p",
      auth: "a",
    });
  });

  test("goes out at the reminder time, exactly once", async () => {
    expect(await remind("2026-12-09T14:10:00Z")).toBe("nothing-due");
    expect(await remind("2026-12-09T14:15:00Z")).toBe("sent");
    expect(sent).toEqual([
      {
        title: "Book the MOT at 14:30",
        body: "Just a gentle nudge.",
        url: "/todos",
        tag: expect.stringMatching(/^todo:/),
      },
    ]);
    expect(await remind("2026-12-09T14:20:00Z")).toBe("already-sent");
    expect(sent).toHaveLength(1);
  });

  test("moving it gives a fresh reminder for the new time", async () => {
    const [todo] = (await call("GET", "/todos")).todos;
    await call("PATCH", `/todos/${todo.id}`, { date: "2026-12-09", time: "16:00" });
    expect(await remind("2026-12-09T14:25:00Z")).toBe("nothing-due");
    expect(await remind("2026-12-09T15:45:00Z")).toBe("sent");
    expect(sent[0]?.title).toBe("Book the MOT at 16:00");
  });

  test("sends during quiet hours, and says when", async () => {
    await call("POST", "/todos", {
      title: "Put the bins out",
      notes: "Recycling week",
      date: "2026-12-10",
      time: "06:30",
      remindBeforeMin: 1440,
    });
    // 22:00 is in the default quiet hours (21:30-08:00), and still sent: it's the time you chose.
    expect(await remind("2026-12-09T22:00:00Z")).toBe("sent");
    expect(sent[0]).toMatchObject({
      title: "Put the bins out tomorrow at 06:30",
      body: "Recycling week",
    });
  });

  test("several due in the same tick come as one notification", async () => {
    for (const title of ["Pay the window cleaner", "Water the plants"]) {
      await call("POST", "/todos", {
        title,
        date: "2026-12-11",
        time: "18:00",
        remindBeforeMin: 0,
      });
    }
    expect(await remind("2026-12-11T18:05:00Z")).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.title).toBe("2 things you planned to do");
    expect(sent[0]?.body).toBe("Pay the window cleaner at 18:00\nWater the plants at 18:00");
  });

  test("done or long-past to-dos aren't mentioned", async () => {
    const done = await call("POST", "/todos", {
      title: "Already done",
      date: "2026-12-12",
      time: "10:00",
      remindBeforeMin: 0,
    });
    await call("PATCH", `/todos/${done.id}`, { done: true });
    await call("POST", "/todos", {
      title: "Missed it",
      date: "2026-12-12",
      time: "11:00",
      remindBeforeMin: 0,
    });
    expect(await remind("2026-12-12T10:00:00Z")).toBe("nothing-due");
    // 31 minutes after "Missed it": too late for a ping.
    expect(await remind("2026-12-12T11:31:00Z")).toBe("nothing-due");
    expect(sent).toEqual([]);
  });

  test("a failed send is released and tried again next tick", async () => {
    await call("POST", "/todos", {
      title: "Ring the dentist",
      date: "2026-12-13",
      time: "09:00",
      remindBeforeMin: 5,
    });
    status = 500;
    expect(await remind("2026-12-13T08:55:00Z")).toBe("failed");
    status = 201;
    expect(await remind("2026-12-13T09:00:00Z")).toBe("sent");
    expect(sent[0]?.title).toBe("Ring the dentist at 09:00");
  });
});
