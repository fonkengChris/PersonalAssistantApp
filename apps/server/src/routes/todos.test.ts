import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";

// biome-ignore lint/suspicious/noExplicitAny: API responses are checked field by field below.
type Json = any;

describe.skipIf(!url)("to-dos API", () => {
  const { db, pool } = createDb(url ?? "");
  let now = new Date("2026-07-01T09:00:00Z"); // 10:00 BST
  const app = createApp({
    db,
    auth: createAuth(db, {
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      BETTER_AUTH_URL: ORIGIN,
      SIGNUP_ALLOWLIST: [],
    }),
    clock: () => now,
  });

  const signUp = async (email: string) => {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ name: "Sam", email, password: "correct horse battery" }),
    });
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };
  let sam = "";
  let alex = "";

  const call = async (as: string, method: string, path: string, body?: unknown) => {
    const headers = new Headers({ origin: ORIGIN, cookie: as });
    if (body !== undefined) headers.set("content-type", "application/json");
    const res = await app.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Json };
  };

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    sam = await signUp("sam@example.com");
    alex = await signUp("alex@example.com");
  });

  afterAll(async () => {
    await pool.end();
  });

  test("adds a to-do at a local time, stored in UTC, with the default lead", async () => {
    const res = await call(sam, "POST", "/todos", {
      title: "Book the MOT",
      date: "2026-07-01",
      time: "14:30",
    });
    expect(res.status).toBe(201);
    expect(res.json.dueAt).toBe("2026-07-01T13:30:00.000Z");
    expect(res.json.remindBeforeMin).toBe(15);
    expect(res.json.localDate).toBe("2026-07-01");
    expect(res.json.localTime).toBe("14:30");
  });

  test("the default lead follows Settings", async () => {
    expect((await call(sam, "PATCH", "/settings", { todoRemindBeforeMin: 60 })).status).toBe(200);
    const res = await call(sam, "POST", "/todos", {
      title: "Call the garage",
      date: "2026-07-02",
      time: "09:00",
    });
    expect(res.json.remindBeforeMin).toBe(60);
    expect((await call(sam, "PATCH", "/settings", { todoRemindBeforeMin: 7 })).status).toBe(400);
  });

  test("lists open ones soonest first, edits, ticks off and back, deletes", async () => {
    const list = await call(sam, "GET", "/todos");
    expect(list.json.today).toBe("2026-07-01");
    expect(list.json.todos.map((t: Json) => t.title)).toEqual(["Book the MOT", "Call the garage"]);
    const id = list.json.todos[0].id;

    const moved = await call(sam, "PATCH", `/todos/${id}`, { date: "2026-07-03", time: "08:00" });
    expect(moved.json.dueAt).toBe("2026-07-03T07:00:00.000Z");

    const done = await call(sam, "PATCH", `/todos/${id}`, { done: true });
    expect(done.json.doneAt).toBe(now.toISOString());
    const after = await call(sam, "GET", "/todos");
    expect(after.json.todos.map((t: Json) => t.title)).toEqual(["Call the garage", "Book the MOT"]);

    // Ticked-off ones drop out of the list after a week.
    now = new Date("2026-07-09T09:00:00Z");
    expect((await call(sam, "GET", "/todos")).json.todos).toHaveLength(1);
    expect((await call(sam, "PATCH", `/todos/${id}`, { done: false })).json.doneAt).toBeNull();
    expect((await call(sam, "GET", "/todos")).json.todos).toHaveLength(2);

    expect((await call(sam, "DELETE", `/todos/${id}`)).status).toBe(200);
    expect((await call(sam, "GET", "/todos")).json.todos).toHaveLength(1);
  });

  test("another user's to-dos don't exist", async () => {
    const [mine] = (await call(sam, "GET", "/todos")).json.todos;
    expect((await call(alex, "GET", "/todos")).json.todos).toEqual([]);
    expect((await call(alex, "PATCH", `/todos/${mine.id}`, { done: true })).status).toBe(404);
    expect((await call(alex, "DELETE", `/todos/${mine.id}`)).status).toBe(404);
    expect((await call(sam, "GET", "/todos")).json.todos[0].doneAt).toBeNull();
  });

  test("rejects bad input", async () => {
    const bad = await call(sam, "POST", "/todos", { title: "", date: "2026-07-01", time: "9am" });
    expect(bad.status).toBe(400);
    const smuggled = await call(sam, "POST", "/todos", {
      title: "x",
      date: "2026-07-01",
      time: "09:00",
      userId: "someone-else",
    });
    expect(smuggled.status).toBe(400);
  });
});
