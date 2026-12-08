import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { syncBillEvents } from "../bills/sync";
import { createDb } from "../db/client";
import { bankAccounts, bankHolidays, bills, remindersSent, userSettings } from "../db/schema";
import { forUser } from "../db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createMailer, type EmailMessage } from "../email/mailer";
import { unsubscribeToken, verifyUnsubscribeToken } from "../email/unsubscribe";
import { digestSunday, digestUser } from "./weekly-digest";

const ORIGIN = "http://localhost:5173";
const SECRET = "test-secret-test-secret-test-secret-123";

describe("when the digest goes out", () => {
  const at = (iso: string, tz = "Europe/London") => digestSunday(new Date(iso), tz);
  test("Sunday from 18:00 local time, catching up until Monday midday", () => {
    expect(at("2026-12-13T17:59:00Z")).toBeNull();
    expect(at("2026-12-13T18:00:00Z")).toBe("2026-12-13");
    expect(at("2026-12-13T23:30:00Z")).toBe("2026-12-13");
    expect(at("2026-12-14T11:59:00Z")).toBe("2026-12-13");
    expect(at("2026-12-14T12:00:00Z")).toBeNull();
    expect(at("2026-12-12T19:00:00Z")).toBeNull(); // Saturday
  });

  test("in the user's own time zone", () => {
    // 18:00 UTC Sunday is 13:00 in New York: not yet.
    expect(at("2026-12-13T18:00:00Z", "America/New_York")).toBeNull();
    expect(at("2026-12-13T23:00:00Z", "America/New_York")).toBe("2026-12-13");
  });
});

describe("unsubscribe tokens", () => {
  test("only verify for the user they were made for", () => {
    const token = unsubscribeToken(SECRET, "user-a");
    expect(verifyUnsubscribeToken(SECRET, "user-a", token)).toBe(true);
    expect(verifyUnsubscribeToken(SECRET, "user-b", token)).toBe(false);
    expect(verifyUnsubscribeToken("another-secret-another-secret-12", "user-a", token)).toBe(false);
    expect(verifyUnsubscribeToken(SECRET, "user-a", `${token}x`)).toBe(false);
  });
});

describe.skipIf(!url)("weekly digest", () => {
  const { db, pool } = createDb(url ?? "");
  const outbox: (EmailMessage & { from: string })[] = [];
  let failing = false;
  const mailer = createMailer(
    { apiKey: "re_test", from: "PA <onboarding@resend.dev>" },
    async (m) => {
      if (failing) throw new Error("Resend is down");
      outbox.push(m);
      return { id: `email-${outbox.length}` };
    },
  );
  const digest = { mailer, appUrl: ORIGIN, secret: SECRET };
  let now = new Date("2026-12-20T18:05:00Z"); // Sunday evening in London
  const auth = createAuth(db, {
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: ORIGIN,
    SIGNUP_ALLOWLIST: [],
  });
  const app = createApp({ db, auth, clock: () => now, email: { digest, secret: SECRET } });
  const appWithoutEmail = createApp({
    db,
    auth,
    clock: () => now,
    email: { digest: null, secret: SECRET },
  });

  let userId = "";
  let cookie = "";

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    await db.insert(bankHolidays).values(
      ["2026-12-25", "2026-12-28", "2027-01-01"].map((date) => ({
        division: "england-and-wales",
        date,
        title: "Holiday",
      })),
    );
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Sam Taylor",
        email: "sam@example.com",
        password: "correct horse battery",
      }),
    });
    cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    userId = ((await res.json()) as { user: { id: string } }).user.id;

    const scoped = forUser(db, userId);
    const [joint] = await scoped.insert(bankAccounts, { name: "Joint account" });
    const [current] = await scoped.insert(bankAccounts, { name: "Current account" });
    const add = async (
      accountId: string,
      name: string,
      amountPence: number,
      collectionDay: number,
      method?: "manual",
    ) => {
      const [b] = await scoped.insert(bills, {
        accountId,
        name,
        amountPence,
        frequency: "monthly",
        collectionDay,
        startsOn: "2026-11-01",
        method,
      });
      if (b)
        await syncBillEvents(
          scoped,
          b,
          new Set(["2026-12-25", "2026-12-28", "2027-01-01"]),
          "2026-12-01",
        );
    };
    await add(joint?.id ?? "", "Council tax", 16800, 22);
    await add(current?.id ?? "", "Boiler cover", 3600, 23, "manual");
    await add(current?.id ?? "", "Phone contract", 4500, 14);
  });

  beforeEach(async () => {
    outbox.length = 0;
    failing = false;
    now = new Date("2026-12-20T18:05:00Z");
    await forUser(db, userId).delete(remindersSent);
    await forUser(db, userId).update(userSettings, { weeklyEmail: true });
  });

  afterAll(async () => {
    await pool.end();
  });

  test("Sunday's email: the week's bills, and payday on Thursday with what to move", async () => {
    expect(await digestUser(db, digest, userId, now)).toBe("sent");
    expect(outbox).toHaveLength(1);
    const email = outbox[0];
    expect(email?.to).toBe("sam@example.com");
    expect(email?.from).toBe("PA <onboarding@resend.dev>");
    expect(email?.subject).toBe("Your week ahead: payday Thursday, 2 bills, £204.00");

    const text = email?.text ?? "";
    expect(text).toContain("Hi Sam, here's what's coming up from Mon 21 Dec to Sun 27 Dec.");
    expect(text).toContain("Payday is Thursday 24 December");
    expect(text).toContain("To cover your bills until Thursday 28 January, move:");
    // Next pay period: council tax 22 Jan; phone 14 Jan + boiler 23 Jan.
    expect(text).toContain("Joint account: £168.00");
    expect(text).toContain("Current account: £81.00");
    expect(text).toContain("Council tax: £168.00");
    expect(text).toContain("Tue 22 Dec from Joint account");
    expect(text).toContain("Wed 23 Dec from Current account, one you pay yourself");
    expect(text).not.toContain("Phone contract"); // 14 Jan isn't this week
    expect(text).toContain("£204.00 in all.");

    expect(email?.html).toContain("Your week ahead");
    expect(email?.headers?.["List-Unsubscribe"]).toContain("/api/email/unsubscribe?u=");
    expect(email?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  test("goes once a week, however many ticks run", async () => {
    expect(await digestUser(db, digest, userId, now)).toBe("sent");
    for (const iso of ["2026-12-20T18:10:00Z", "2026-12-20T22:00:00Z", "2026-12-21T09:00:00Z"]) {
      expect(await digestUser(db, digest, userId, new Date(iso))).toBe("already-sent");
    }
    expect(await digestUser(db, digest, userId, new Date("2026-12-22T18:00:00Z"))).toBe("not-time");
    expect(outbox).toHaveLength(1);
    // Next Sunday is a new week.
    expect(await digestUser(db, digest, userId, new Date("2026-12-27T18:00:00Z"))).toBe("sent");
  });

  test("if sending fails, the next tick tries again", async () => {
    failing = true;
    expect(await digestUser(db, digest, userId, now)).toBe("failed");
    expect(await forUser(db, userId).findMany(remindersSent)).toHaveLength(0);
    failing = false;
    expect(await digestUser(db, digest, userId, new Date("2026-12-20T18:10:00Z"))).toBe("sent");
  });

  test("a quiet week says so", async () => {
    // From Sun 3 Jan: rent-free week with nothing due (phone 14 Jan, council tax 22 Jan).
    now = new Date("2027-01-03T18:00:00Z");
    expect(await digestUser(db, digest, userId, now)).toBe("sent");
    expect(outbox[0]?.subject).toBe("Your week ahead: nothing leaving");
    expect(outbox[0]?.text).toContain("Nothing leaves your accounts this week.");
  });

  test("the unsubscribe link asks first, then stops the email", async () => {
    const u = userId;
    const t = unsubscribeToken(SECRET, u);
    const link = `/api/email/unsubscribe?u=${encodeURIComponent(u)}&t=${t}`;

    const confirm = await app.request(link);
    expect(confirm.status).toBe(200);
    expect(await confirm.text()).toContain("Stop the weekly email?");
    // Opening the link (as a mail scanner would) changes nothing.
    expect((await forUser(db, u).findOne(userSettings))?.weeklyEmail).toBe(true);

    const done = await app.request(link, { method: "POST" }); // one-click style
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("You're unsubscribed");
    expect((await forUser(db, u).findOne(userSettings))?.weeklyEmail).toBe(false);
    expect(await digestUser(db, digest, u, now)).toBe("opted-out");

    // The confirm form posts the same values in the body.
    await forUser(db, u).update(userSettings, { weeklyEmail: true });
    const form = new URLSearchParams({ u, t });
    const viaForm = await app.request("/api/email/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    expect(viaForm.status).toBe(200);
    expect((await forUser(db, u).findOne(userSettings))?.weeklyEmail).toBe(false);
  });

  test("a tampered or someone else's link does nothing", async () => {
    const bad = await app.request(`/api/email/unsubscribe?u=${userId}&t=nope`, { method: "POST" });
    expect(bad.status).toBe(400);
    const other = await app.request(
      `/api/email/unsubscribe?u=someone-else&t=${unsubscribeToken(SECRET, userId)}`,
      { method: "POST" },
    );
    expect(other.status).toBe(400);
    expect((await forUser(db, userId).findOne(userSettings))?.weeklyEmail).toBe(true);
  });

  test("'send it to me now' and the weekly email switch", async () => {
    const headers = { origin: ORIGIN, cookie, "content-type": "application/json" };
    now = new Date("2026-12-08T12:00:00Z"); // a Tuesday: send-now ignores the schedule
    const res = await app.request("/api/email/digest", { method: "POST", headers });
    expect(res.status).toBe(200);
    expect(outbox).toHaveLength(1);
    expect(await (await app.request("/api/email", { headers })).json()).toEqual({ enabled: true });

    const off = await appWithoutEmail.request("/api/email/digest", { method: "POST", headers });
    expect(off.status).toBe(503);
    expect(await (await appWithoutEmail.request("/api/email", { headers })).json()).toEqual({
      enabled: false,
    });

    const patch = await app.request("/api/settings", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ weeklyEmail: false }),
    });
    expect(patch.status).toBe(200);
    expect((await forUser(db, userId).findOne(userSettings))?.weeklyEmail).toBe(false);
    expect((await app.request("/api/email/digest", { method: "POST" })).status).toBe(401);
  });

  test("other users' accounts aren't in the email", async () => {
    const [other] = await db.select().from(bankAccounts).where(eq(bankAccounts.userId, userId));
    expect(other?.name).toBeDefined();
    await digestUser(db, digest, userId, now);
    expect(outbox[0]?.text).not.toContain("Bills pot");
  });
});
