import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { createAuth } from "./auth";
import { createDb } from "./db/client";
import { circles, people } from "./db/schema";
import { forUser } from "./db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "./db/test-utils";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "correct horse battery";

describe.skipIf(!url)("auth and user scoping", () => {
  const { db, pool } = createDb(url ?? "");
  const env = {
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
    BETTER_AUTH_URL: ORIGIN,
    SIGNUP_ALLOWLIST: [] as string[],
  };
  const app = createApp({ db, auth: createAuth(db, env) });

  const request = (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", ORIGIN);
    if (init.body) headers.set("content-type", "application/json");
    if (init.cookie) headers.set("cookie", init.cookie);
    return app.request(path, { ...init, headers });
  };

  /** Turns Set-Cookie headers into a Cookie header for the next request. */
  const cookieFrom = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

  const signUp = async (email: string) => {
    const res = await request("/api/auth/sign-up/email", {
      method: "POST",
      body: JSON.stringify({ name: email.split("@")[0], email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string } };
    return { id: body.user.id, cookie: cookieFrom(res) };
  };

  let alice: { id: string; cookie: string };
  let bob: { id: string; cookie: string };

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
  });

  afterAll(async () => {
    await pool.end();
  });

  test("public routes stay public; data routes need a session", async () => {
    expect((await request("/api/health")).status).toBe(200);
    expect((await request("/api/circles")).status).toBe(401);
    expect((await request("/api/me")).status).toBe(401);
  });

  test("a new user gets settings and the four default circles", async () => {
    const me = (await (await request("/api/me", { cookie: alice.cookie })).json()) as {
      settings: { paydayRule: { day: number }; textResetPercent: number } | null;
    };
    expect(me.settings?.paydayRule.day).toBe(28);
    expect(me.settings?.textResetPercent).toBe(40);

    const res = await request("/api/circles", { cookie: alice.cookie });
    const rows = (await res.json()) as { name: string; userId: string }[];
    expect(rows.map((r) => r.name)).toEqual(["Inner", "Close", "Wider", "Keep in touch"]);
    expect(rows.every((r) => r.userId === alice.id)).toBe(true);
  });

  test("user A cannot read user B's data", async () => {
    const res = await request("/api/circles", { cookie: alice.cookie });
    const rows = (await res.json()) as { userId: string }[];
    expect(rows).toHaveLength(4);
    expect(rows.some((r) => r.userId === bob.id)).toBe(false);
  });

  test("user A cannot change user B's data", async () => {
    const [bobsInner] = await db.select().from(circles).where(eq(circles.userId, bob.id)).limit(1);
    if (!bobsInner) throw new Error("Bob has no circles");

    const res = await request(`/api/circles/${bobsInner.id}`, {
      method: "PATCH",
      cookie: alice.cookie,
      body: JSON.stringify({ name: "Hijacked" }),
    });
    expect(res.status).toBe(404);

    const [after] = await db.select().from(circles).where(eq(circles.id, bobsInner.id));
    expect(after?.name).toBe(bobsInner.name);
  });

  test("a user can change their own data, but not reassign it", async () => {
    const [own] = await db.select().from(circles).where(eq(circles.userId, alice.id)).limit(1);
    const ok = await request(`/api/circles/${own?.id}`, {
      method: "PATCH",
      cookie: alice.cookie,
      body: JSON.stringify({ defaultRhythmDays: 10 }),
    });
    expect(ok.status).toBe(200);

    const sneaky = await request(`/api/circles/${own?.id}`, {
      method: "PATCH",
      cookie: alice.cookie,
      body: JSON.stringify({ userId: bob.id }),
    });
    expect(sneaky.status).toBe(400);
  });

  test("forUser scopes inserts, updates and deletes", async () => {
    const asAlice = forUser(db, alice.id);
    const asBob = forUser(db, bob.id);
    const [bobsCircle] = await asBob.findMany(circles);
    if (!bobsCircle) throw new Error("Bob has no circles");

    // Insert stamps the caller's id.
    const [person] = await asBob.insert(people, {
      circleId: bobsCircle.id,
      name: "Bob's mum",
      rhythmDays: 7,
      mode: "call",
      clockStartedAt: new Date(),
    });
    expect(person?.userId).toBe(bob.id);

    // Alice can't see, update or delete it.
    expect(await asAlice.findOne(people, eq(people.id, person?.id ?? ""))).toBeUndefined();
    expect(
      await asAlice.update(people, { name: "x" }, eq(people.id, person?.id ?? "")),
    ).toHaveLength(0);
    expect(await asAlice.delete(people, eq(people.id, person?.id ?? ""))).toHaveLength(0);

    // A userId slipped into an update is ignored.
    const patch = { name: "Mum", userId: alice.id } as unknown as { name: string };
    const [updated] = await asBob.update(people, patch, eq(people.id, person?.id ?? ""));
    expect(updated?.userId).toBe(bob.id);
  });

  test("sign in with password, then sign out ends the session", async () => {
    const res = await request("/api/auth/sign-in/email", {
      method: "POST",
      body: JSON.stringify({ email: "alice@example.com", password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    const cookie = cookieFrom(res);
    expect((await request("/api/me", { cookie })).status).toBe(200);

    const out = await request("/api/auth/sign-out", { method: "POST", cookie, body: "{}" });
    expect(out.status).toBe(200);
    expect((await request("/api/me", { cookie })).status).toBe(401);
  });

  test("a wrong password is refused", async () => {
    const res = await request("/api/auth/sign-in/email", {
      method: "POST",
      body: JSON.stringify({ email: "alice@example.com", password: "not the password" }),
    });
    expect(res.status).toBe(401);
  });

  test("the sign-up allowlist blocks other emails", async () => {
    const strict = createApp({
      db,
      auth: createAuth(db, { ...env, SIGNUP_ALLOWLIST: ["owner@example.com"] }),
    });
    const res = await strict.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ name: "Eve", email: "eve@example.com", password: PASSWORD }),
    });
    expect(res.status).toBe(403);
  });
});
