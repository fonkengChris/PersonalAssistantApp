import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";
type Circle = {
  id: string;
  name: string;
  defaultRhythmDays: number;
  defaultMode: string;
  peopleUpdated?: number;
};
type Person = {
  id: string;
  name: string;
  rhythmDays: number;
  mode: string;
  clockStartedAt: string;
};

describe.skipIf(!url)("circles API", () => {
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

  let alice: string;
  let close: Circle;

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "a",
        email: "alice@example.com",
        password: "correct horse battery",
      }),
    });
    alice = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const circles = await json<Circle[]>(await send("GET", "/circles", alice));
    close = circles.find((c) => c.name === "Close") as Circle;
    await send("POST", "/people/import", alice, {
      circleId: close.id,
      people: [{ name: "Ama" }, { name: "Ben" }],
    });
    await send("POST", "/people", alice, { name: "Cara", circleId: close.id, rhythmDays: 10 });
    await send("POST", "/people", alice, { name: "Dev", circleId: close.id, mode: "text" });
  });
  afterAll(async () => {
    await pool.end();
  });

  const byName = async () =>
    Object.fromEntries(
      (await json<Person[]>(await send("GET", "/people", alice))).map((p) => [p.name, p]),
    );

  test("editing a circle alone leaves its people as they are", async () => {
    const before = await byName();
    const res = await send("PATCH", `/circles/${close.id}`, alice, {
      name: "Close friends",
      closenessWeight: 1.3,
    });
    expect(await json(res)).toMatchObject({ name: "Close friends", peopleUpdated: 0 });
    expect(await byName()).toEqual(before);
  });

  test("applying to people moves only those still on the old default rhythm or mode", async () => {
    const before = await byName();
    const res = await send("PATCH", `/circles/${close.id}`, alice, {
      defaultRhythmDays: 21,
      defaultMode: "text",
      applyToPeople: true,
    });
    expect(await json(res)).toMatchObject({
      defaultRhythmDays: 21,
      defaultMode: "text",
      peopleUpdated: 4,
    });
    const after = await byName();
    expect(after.Ama).toMatchObject({ rhythmDays: 21, mode: "text" });
    expect(after.Ben).toMatchObject({ rhythmDays: 21, mode: "text" });
    expect(after.Cara).toMatchObject({ rhythmDays: 10, mode: "text" }); // own rhythm kept
    expect(after.Dev).toMatchObject({ rhythmDays: 21, mode: "text" }); // was already text
    // Clocks keep running.
    expect(after.Ama?.clockStartedAt).toBe(before.Ama?.clockStartedAt as string);
  });

  test("names are unique, and a flag alone isn't an edit", async () => {
    expect((await send("PATCH", `/circles/${close.id}`, alice, { name: "Inner" })).status).toBe(
      409,
    );
    expect(
      (await send("PATCH", `/circles/${close.id}`, alice, { applyToPeople: true })).status,
    ).toBe(400);
  });

  test("add a circle: it goes last, and can be removed while empty", async () => {
    const res = await send("POST", "/circles", alice, {
      name: "Work friends",
      defaultRhythmDays: 30,
      defaultMode: "text",
      closenessWeight: 0.9,
    });
    expect(res.status).toBe(201);
    const work = await json<Circle & { sortOrder: number }>(res);
    const all = await json<(Circle & { sortOrder: number })[]>(
      await send("GET", "/circles", alice),
    );
    expect(all.at(-1)).toMatchObject({ name: "Work friends", sortOrder: 4 });
    expect(
      (await send("POST", "/circles", alice, { ...work, id: undefined, sortOrder: undefined }))
        .status,
    ).toBe(400); // strict: no extra keys
    expect(
      (
        await send("POST", "/circles", alice, {
          name: "Inner",
          defaultRhythmDays: 7,
          defaultMode: "call",
          closenessWeight: 1,
        })
      ).status,
    ).toBe(409);

    await send("POST", "/people", alice, { name: "Eve", circleId: work.id });
    const blocked = await send("DELETE", `/circles/${work.id}`, alice);
    expect(blocked.status).toBe(409);
    const eve = (await byName()).Eve as Person;
    await send("DELETE", `/people/${eve.id}`, alice);
    expect((await send("DELETE", `/circles/${work.id}`, alice)).status).toBe(200);
  });

  test("another user can't remove your circles", async () => {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "b",
        email: "bob@example.com",
        password: "correct horse battery",
      }),
    });
    const bob = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    expect((await send("DELETE", `/circles/${close.id}`, bob)).status).toBe(404);
  });
});
