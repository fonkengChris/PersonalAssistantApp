/** Changing your password, and resetting a forgotten one by email. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "./app";
import { createAuth } from "./auth";
import { createDb } from "./db/client";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "./db/test-utils";
import type { EmailMessage } from "./email/mailer";

const ORIGIN = "http://localhost:5173";
const OLD = "correct horse battery";
const NEW = "a much better passphrase";
const NEWER = "an even better passphrase";

describe.skipIf(!url)("passwords", () => {
  const { db, pool } = createDb(url ?? "");
  const outbox: EmailMessage[] = [];
  const auth = createAuth(
    db,
    {
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      BETTER_AUTH_URL: ORIGIN,
      SIGNUP_ALLOWLIST: [],
    },
    {
      sendEmail: async (m) => {
        outbox.push(m);
      },
    },
  );
  const app = createApp({ db, auth });
  const post = (path: string, body: unknown, cookie = "") =>
    app.request(`/api/auth${path}`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  const cookieFrom = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  const signIn = (password: string) =>
    post("/sign-in/email", { email: "ama@example.com", password });
  const me = (cookie: string) => app.request("/api/me", { headers: { cookie } });
  const settle = () => new Promise((r) => setTimeout(r, 20));

  let cookie = "";
  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    const res = await post("/sign-up/email", {
      name: "Ama Mensah",
      email: "ama@example.com",
      password: OLD,
    });
    cookie = cookieFrom(res);
  });
  afterAll(async () => {
    await pool.end();
  });

  test("change password: needs the current one, and the old one stops working", async () => {
    const other = cookieFrom(await signIn(OLD)); // another device
    const wrong = await post(
      "/change-password",
      { currentPassword: "not my password", newPassword: NEW },
      cookie,
    );
    expect(wrong.status).toBe(400);
    const short = await post(
      "/change-password",
      { currentPassword: OLD, newPassword: "short" },
      cookie,
    );
    expect(short.status).toBe(400);

    const res = await post(
      "/change-password",
      { currentPassword: OLD, newPassword: NEW, revokeOtherSessions: true },
      cookie,
    );
    expect(res.status).toBe(200);
    cookie = cookieFrom(res) || cookie;
    expect((await signIn(OLD)).status).toBe(401);
    expect((await signIn(NEW)).status).toBe(200);
    expect((await me(cookie)).status).toBe(200);
    expect((await me(other)).status).toBe(401); // the other device was signed out
  });

  test("forgot password: an email with a one-time link", async () => {
    const res = await post("/request-password-reset", {
      email: "ama@example.com",
      redirectTo: "/reset-password",
    });
    expect(res.status).toBe(200);
    await settle();
    expect(outbox).toHaveLength(1);
    const mail = outbox[0];
    expect(mail?.to).toBe("ama@example.com");
    expect(mail?.subject).toBe("Reset your Personal Assistant password");
    expect(mail?.text).toContain("Hi Ama,");
    const link = mail?.text.match(/https?:\/\/\S+/)?.[0] ?? "";
    expect(link).toStartWith(`${ORIGIN}/api/auth/reset-password/`);

    // The link lands on the app's reset page with the token.
    const landing = await app.request(link.replace(ORIGIN, ""));
    expect(landing.status).toBe(302);
    const location = new URL(landing.headers.get("location") ?? "", ORIGIN);
    expect(location.pathname).toBe("/reset-password");
    const token = location.searchParams.get("token") ?? "";
    expect(token).not.toBe("");

    expect((await post("/reset-password", { newPassword: NEWER, token })).status).toBe(200);
    expect((await signIn(NEW)).status).toBe(401);
    expect((await signIn(NEWER)).status).toBe(200);
    expect((await me(cookie)).status).toBe(401); // every device signed out
    // Once only.
    expect((await post("/reset-password", { newPassword: NEW, token })).status).toBe(400);
  });

  test("unknown addresses get the same answer and no email", async () => {
    const res = await post("/request-password-reset", {
      email: "nobody@example.com",
      redirectTo: "/reset-password",
    });
    expect(res.status).toBe(200);
    await settle();
    expect(outbox).toHaveLength(1);
  });
});
