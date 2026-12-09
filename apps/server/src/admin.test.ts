/** Admins add people (set-password links), switch accounts off and delete them; nothing more. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { createAuth } from "./auth";
import { createDb } from "./db/client";
import { circles, user } from "./db/schema";
import { allUserIds } from "./db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "./db/test-utils";
import type { EmailMessage } from "./email/mailer";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "correct horse battery";

type Row = { id: string; email: string; role: string; status: string };

describe.skipIf(!url)("admin", () => {
  const { db, pool } = createDb(url ?? "");
  const outbox: EmailMessage[] = [];
  const sendEmail = async (m: EmailMessage) => {
    outbox.push(m);
  };
  const env = {
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
    BETTER_AUTH_URL: ORIGIN,
  };
  const open = createApp({ db, auth: createAuth(db, { ...env, SIGNUP: "open" }) });
  const auth = createAuth(db, { ...env, SIGNUP: "closed" });
  const app = createApp({ db, auth, sendEmail });

  const request = (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", ORIGIN);
    if (init.body) headers.set("content-type", "application/json");
    if (init.cookie) headers.set("cookie", init.cookie);
    return app.request(path, { ...init, headers });
  };
  const post = (path: string, body: unknown, cookie = "") =>
    request(path, { method: "POST", body: JSON.stringify(body), cookie });
  const cookieFrom = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  const signIn = (email: string, password = PASSWORD) =>
    post("/api/auth/sign-in/email", { email, password });
  /** Follows a set-password link the way the browser does, and chooses a password. */
  const followPasswordLink = async (link: string, password = PASSWORD) => {
    const landing = await app.request(link.replace(ORIGIN, ""));
    const to = new URL(landing.headers.get("location") ?? "", ORIGIN);
    return post("/api/auth/reset-password", {
      newPassword: password,
      token: to.searchParams.get("token") ?? "",
    });
  };

  let adminCookie = "";
  let userCookie = "";
  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    for (const email of ["boss@example.com", "plain@example.com"]) {
      await open.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ name: email.split("@")[0], email, password: PASSWORD }),
      });
    }
    await db.update(user).set({ role: "admin" }).where(eq(user.email, "boss@example.com"));
    adminCookie = cookieFrom(await signIn("boss@example.com"));
    userCookie = cookieFrom(await signIn("plain@example.com"));
  });
  afterAll(async () => {
    await pool.end();
  });

  test("with sign-up closed, nobody can create their own account", async () => {
    const res = await post("/api/auth/sign-up/email", {
      name: "Eve",
      email: "eve@example.com",
      password: PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(await (await app.request("/api/config")).json()).toEqual({ signupOpen: false });
    expect(await (await open.request("/api/config")).json()).toEqual({ signupOpen: true });
  });

  test("non-admins can't use any admin route", async () => {
    expect((await request("/api/admin/users", { cookie: userCookie })).status).toBe(403);
    expect(
      (await post("/api/admin/users", { name: "X", email: "x@example.com" }, userCookie)).status,
    ).toBe(403);
    expect((await request("/api/admin/users")).status).toBe(401);
    const ban = await post("/api/auth/admin/ban-user", { userId: "anything" }, userCookie);
    expect(ban.status).toBe(403);
  });

  test("an admin adds someone, who chooses their own password from the link", async () => {
    const res = await post(
      "/api/admin/users",
      { name: "Kofi Boateng", email: " Kofi@Example.com " },
      adminCookie,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { user: Row; link: string; emailed: boolean };
    expect(body.user).toMatchObject({ email: "kofi@example.com", role: "user", status: "invited" });
    expect(body.emailed).toBe(true);
    expect(outbox.at(-1)?.to).toBe("kofi@example.com");
    expect(outbox.at(-1)?.subject).toContain("account is ready");
    expect(outbox.at(-1)?.text).toContain(body.link);

    // Their account is set up like any other (default circles), and empty.
    const [kofi] = await db.select().from(user).where(eq(user.email, "kofi@example.com"));
    const theirCircles = await db
      .select()
      .from(circles)
      .where(eq(circles.userId, kofi?.id ?? ""));
    expect(theirCircles.length).toBeGreaterThan(0);

    // Nobody can sign in before the password is chosen.
    expect((await signIn("kofi@example.com")).status).toBe(401);

    // The link lands on the welcome wording of the reset page.
    const landing = await app.request(body.link.replace(ORIGIN, ""));
    const to = new URL(landing.headers.get("location") ?? "", ORIGIN);
    expect(to.pathname).toBe("/reset-password");
    expect(to.searchParams.get("welcome")).toBe("1");

    expect((await followPasswordLink(body.link)).status).toBe(200);
    expect((await signIn("kofi@example.com")).status).toBe(200);
    expect((await followPasswordLink(body.link, "another long passphrase")).status).toBe(400);

    // Once they've set a password, the admin can't make a new link (no account takeover).
    const again = await post(`/api/admin/users/${kofi?.id}/invite`, {}, adminCookie);
    expect(again.status).toBe(409);
  });

  test("a link can be made again while someone hasn't set a password yet", async () => {
    const res = await post(
      "/api/admin/users",
      { name: "Esi", email: "esi@example.com" },
      adminCookie,
    );
    const { user: esi } = (await res.json()) as { user: Row };
    const again = await post(`/api/admin/users/${esi.id}/invite`, {}, adminCookie);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { link: string }).link).toContain("/api/auth/reset-password/");
  });

  test("the same email can't be added twice", async () => {
    const res = await post(
      "/api/admin/users",
      { name: "Plain again", email: "plain@example.com" },
      adminCookie,
    );
    expect(res.status).toBe(409);
  });

  test("the list shows account details and status only", async () => {
    const res = await request("/api/admin/users", { cookie: adminCookie });
    const { users } = (await res.json()) as { users: Row[] };
    const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));
    expect(byEmail["boss@example.com"]).toMatchObject({ role: "admin", status: "active" });
    expect(byEmail["kofi@example.com"]?.status).toBe("active");
    expect(byEmail["esi@example.com"]?.status).toBe("invited");
    expect(Object.keys(users[0] ?? {}).sort()).toEqual(
      ["createdAt", "email", "id", "name", "role", "status"].sort(),
    );
  });

  test("switching someone off signs them out and stops sign-in; it can be undone", async () => {
    const plain = (await (await request("/api/admin/users", { cookie: adminCookie })).json()) as {
      users: Row[];
    };
    const id = plain.users.find((u) => u.email === "plain@example.com")?.id ?? "";
    expect((await post("/api/auth/admin/ban-user", { userId: id }, adminCookie)).status).toBe(200);
    expect((await request("/api/me", { cookie: userCookie })).status).toBe(401);
    expect((await signIn("plain@example.com")).status).toBe(403);
    expect((await post("/api/auth/admin/unban-user", { userId: id }, adminCookie)).status).toBe(
      200,
    );
    expect((await signIn("plain@example.com")).status).toBe(200);
  });

  test("the scheduler skips switched-off accounts and invites not yet taken up", async () => {
    const { users } = (await (
      await request("/api/admin/users", { cookie: adminCookie })
    ).json()) as {
      users: Row[];
    };
    const id = (email: string) => users.find((u) => u.email === email)?.id ?? "";
    const plain = id("plain@example.com");
    await post("/api/auth/admin/ban-user", { userId: plain }, adminCookie);
    const ids = await allUserIds(db);
    expect(ids).toContain(id("boss@example.com"));
    expect(ids).toContain(id("kofi@example.com")); // set a password: active
    expect(ids).not.toContain(id("esi@example.com")); // invited only
    expect(ids).not.toContain(plain); // switched off
    await post("/api/auth/admin/unban-user", { userId: plain }, adminCookie);
    expect(await allUserIds(db)).toContain(plain);
  });

  test("admins can't impersonate, set passwords, change roles or remove themselves", async () => {
    const list = (await (await request("/api/admin/users", { cookie: adminCookie })).json()) as {
      users: Row[];
    };
    const kofi = list.users.find((u) => u.email === "kofi@example.com")?.id ?? "";
    const boss = list.users.find((u) => u.email === "boss@example.com")?.id ?? "";
    const tries = [
      post("/api/auth/admin/impersonate-user", { userId: kofi }, adminCookie),
      post(
        "/api/auth/admin/set-user-password",
        { userId: kofi, newPassword: "x".repeat(20) },
        adminCookie,
      ),
      post("/api/auth/admin/set-role", { userId: kofi, role: "admin" }, adminCookie),
      post(
        "/api/auth/admin/update-user",
        { userId: kofi, data: { email: "me@evil.test" } },
        adminCookie,
      ),
      post("/api/auth/admin/remove-user", { userId: boss }, adminCookie),
    ];
    for (const res of await Promise.all(tries)) expect([400, 403]).toContain(res.status);
    expect((await signIn("kofi@example.com")).status).toBe(200);
  });

  test("deleting someone removes their account and everything in it", async () => {
    const list = (await (await request("/api/admin/users", { cookie: adminCookie })).json()) as {
      users: Row[];
    };
    const esi = list.users.find((u) => u.email === "esi@example.com")?.id ?? "";
    expect((await post("/api/auth/admin/remove-user", { userId: esi }, adminCookie)).status).toBe(
      200,
    );
    expect(await db.select().from(circles).where(eq(circles.userId, esi))).toEqual([]);
  });
});
