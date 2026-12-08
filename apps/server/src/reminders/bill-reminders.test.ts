import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { PushPayload } from "@pa/shared";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { bankHolidays, pushSubscriptions, remindersSent } from "../db/schema";
import { forUser } from "../db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createPusher, type SendFn } from "../push";
import { remindUser } from "./bill-reminders";

const ORIGIN = "http://localhost:5173";

// biome-ignore lint/suspicious/noExplicitAny: API responses are checked field by field below.
type Json = any;

/**
 * Stage 7's "done when", with a fixed clock: a realistic set of bills across three accounts,
 * and the payday plan and reminders for the pay cycle around Christmas 2026, checked against
 * totals worked out by hand. (28 Dec 2026 is the Boxing Day substitute, so payday is the 24th.)
 */
describe.skipIf(!url)("payday plan and bill reminders", () => {
  const { db, pool } = createDb(url ?? "");
  let now = new Date("2026-11-27T12:00:00Z");
  const sent: PushPayload[] = [];
  const send: SendFn = async (_s, body) => {
    sent.push(JSON.parse(body));
    return { statusCode: 201 };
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
  const call = async (method: string, path: string, body?: unknown, as = cookie) => {
    const headers = new Headers({ origin: ORIGIN, cookie: as });
    if (body !== undefined) headers.set("content-type", "application/json");
    const res = await app.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Json };
  };
  const at = (iso: string) => {
    now = new Date(iso);
    return now;
  };
  const remind = (iso: string) => remindUser(db, pusher, userId, at(iso));

  const ids: Record<string, string> = {};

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

    for (const name of ["Joint account", "Current account", "Bills pot"]) {
      ids[name] = (await call("POST", "/accounts", { name })).json.id;
    }
    const bill = async (name: string, account: string, body: Record<string, unknown>) => {
      const r = await call("POST", "/bills", {
        accountId: ids[account],
        name,
        frequency: "monthly",
        ...body,
      });
      expect(r.status).toBe(201);
      ids[name] = r.json.id;
    };
    // Created on 27 Nov, so events cover this pay period and the next.
    await bill("Rent", "Joint account", {
      amountPence: 95000,
      collectionDay: 1,
      startsOn: "2026-01-01",
      method: "standing_order",
    });
    await bill("Council tax", "Joint account", {
      amountPence: 16800,
      collectionDay: 15,
      startsOn: "2026-04-15",
    });
    await bill("Phone contract", "Current account", {
      amountPence: 4500,
      collectionDay: 14,
      startsOn: "2026-02-14",
    });
    await bill("Streaming", "Current account", {
      amountPence: 1099,
      collectionDay: 31,
      startsOn: "2026-01-31",
    });
    await bill("Gym", "Current account", {
      amountPence: 2999,
      collectionDay: 28,
      startsOn: "2026-12-28",
      trialEndsOn: "2026-12-27",
    });
    await bill("Car insurance", "Current account", {
      amountPence: 54300,
      collectionDay: 9,
      startsOn: "2026-03-09",
      frequency: "annual",
    });
    await bill("Energy", "Bills pot", {
      amountPence: 12000,
      collectionDay: 3,
      startsOn: "2026-01-03",
    });
    await bill("Boiler cover", "Bills pot", {
      amountPence: 3600,
      collectionDay: 5,
      startsOn: "2026-06-05",
      frequency: "custom",
      intervalMonths: 6,
      method: "manual",
    });

    await forUser(db, userId).insert(pushSubscriptions, {
      endpoint: "https://push.example.com/phone",
      p256dh: "p",
      auth: "a",
    });
  });

  beforeEach(() => {
    sent.length = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  const totals = (plan: Json) =>
    Object.fromEntries(plan.accounts.map((a: Json) => [a.name, a.totalPence]));

  test("this pay period: 27 Nov (the 28th is a Saturday) to Christmas Eve", async () => {
    at("2026-12-08T12:00:00Z");
    const { json } = await call("GET", "/payday");
    expect(json.period).toEqual({ start: "2026-11-27", end: "2026-12-24" });
    expect(totals(json)).toEqual({
      "Joint account": 95000 + 16800, // rent 1 Dec, council tax 15 Dec
      "Current account": 1099 + 4500, // streaming Mon 30 Nov, phone 14 Dec
      "Bills pot": 12000 + 3600, // energy Thu 3 Dec, boiler Mon 7 Dec (5th is a Saturday)
    });
  });

  test("next pay period: Christmas Eve to 28 Jan, with holiday-moved dates", async () => {
    at("2026-12-08T12:00:00Z");
    const { json } = await call("GET", "/payday?which=next");
    expect(json.period).toEqual({ start: "2026-12-24", end: "2027-01-28" });
    expect(totals(json)).toEqual({
      "Joint account": 95000 + 16800, // rent Fri 1 Jan (holiday) → Mon 4 Jan; council tax 15 Jan
      "Current account": 1099 + 2999 + 4500, // streaming 31 Dec, gym 28 Dec (holiday) → 29 Dec, phone 14 Jan
      "Bills pot": 12000, // energy Sun 3 Jan → Mon 4 Jan
    });
    expect(json.totalPence).toBe(111800 + 8598 + 12000);
    const gym = json.accounts
      .find((a: Json) => a.name === "Current account")
      .bills.find((b: Json) => b.name === "Gym");
    expect(gym).toMatchObject({ nominalOn: "2026-12-28", dueOn: "2026-12-29" });
  });

  test("a manual bill is nudged daily until it's marked paid", async () => {
    // Boiler cover was due Mon 7 Dec.
    expect(await remind("2026-12-08T10:00:00Z")).toBe("sent");
    expect(sent[0]).toMatchObject({
      title: "Boiler cover was due yesterday",
      body: "£36.00. If you've paid it already, mark it paid and this reminder stops.",
    });
    expect(await remind("2026-12-08T15:00:00Z")).toBe("already-sent");
    expect(await remind("2026-12-09T10:00:00Z")).toBe("sent");
    expect(sent).toHaveLength(2);

    const upcoming = await call("GET", "/bills/upcoming");
    const boiler = upcoming.json.events.find((e: Json) => e.name === "Boiler cover");
    expect(boiler).toMatchObject({ status: "upcoming", dueOn: "2026-12-07" });
    expect(
      (await call("POST", `/bills/events/${boiler.eventId}/paid`, { paid: true })).status,
    ).toBe(200);

    expect(await remind("2026-12-10T10:00:00Z")).toBe("nothing-due");
  });

  test("a changed amount is flagged in the warning", async () => {
    at("2026-12-09T12:00:00Z");
    expect(
      (await call("PATCH", `/bills/${ids["Phone contract"]}`, { amountPence: 4800 })).status,
    ).toBe(200);
    // Phone leaves Mon 14 Dec: inside the 3-day window from Fri 11 Dec.
    expect(await remind("2026-12-11T10:00:00Z")).toBe("sent");
    expect(sent[0]).toMatchObject({
      title: "Phone contract leaves on Monday",
      body: "£48.00 (up from £45.00) from Current account. Worth a quick check that it's covered.",
    });
    const list = await call("GET", "/bills");
    expect(list.json.bills.find((b: Json) => b.name === "Phone contract").previousAmountPence).toBe(
      4500,
    );
  });

  test("the trial end is mentioned once, three days ahead", async () => {
    expect(await remind("2026-12-23T10:00:00Z")).not.toBe("sent"); // too early (4 days)
    sent.length = 0;
    expect(await remind("2026-12-25T10:00:00Z")).toBe("sent");
    expect(sent).toEqual([
      {
        title: "Your Gym trial ends on Sunday",
        body: "After that it's £29.99. Cancel before then if you'd rather not keep it.",
        url: `/bills/${ids.Gym}`,
        tag: "bills",
      },
    ]);
    // Next day: the gym's first collection (Tue 29 Dec) is now warned about, but not the trial again.
    sent.length = 0;
    expect(await remind("2026-12-26T10:00:00Z")).toBe("sent");
    expect(sent.map((s) => s.title)).toEqual(["Gym leaves on Tuesday"]);
  });

  test("payday: what to move, once; covered accounts drop out and their warnings go quiet", async () => {
    // Before payday, tick the Joint account as covered for the coming period.
    at("2026-12-20T12:00:00Z");
    const cover = await call("POST", "/payday/cover", {
      accountId: ids["Joint account"],
      periodStart: "2026-12-24",
      covered: true,
    });
    expect(cover.status).toBe(200);
    const next = await call("GET", "/payday?which=next");
    expect(next.json.accounts.find((a: Json) => a.name === "Joint account").covered).toBe(true);

    await forUser(db, userId).delete(remindersSent);
    expect(await remind("2026-12-24T09:00:00Z")).toBe("sent");
    const payday = sent.find((s) => s.title === "It's payday");
    expect(payday?.body).toBe(
      // Largest first. The phone went up to £48.00 earlier: 10.99 + 29.99 + 48.00 = 88.98.
      "To cover bills until 28 January:\nBills pot: £120.00\nCurrent account: £88.98",
    );
    expect(payday?.url).toBe("/bills/payday");
    sent.length = 0;
    expect(await remind("2026-12-24T14:00:00Z")).toBe("already-sent");

    // Rent (covered) leaves Mon 4 Jan: no warning. Energy (not covered) does get one.
    expect(await remind("2027-01-01T10:00:00Z")).toBe("sent");
    expect(sent[0]?.title).toBe("Energy leaves on Monday");

    // Unticking makes the rent warnable again.
    await call("POST", "/payday/cover", {
      accountId: ids["Joint account"],
      periodStart: "2026-12-24",
      covered: false,
    });
    sent.length = 0;
    expect(await remind("2027-01-01T11:00:00Z")).toBe("sent");
    expect(sent[0]?.title).toBe("Rent leaves on Monday");
  });

  test("covering needs a real payday and your own account", async () => {
    at("2026-12-20T12:00:00Z");
    const notPayday = await call("POST", "/payday/cover", {
      accountId: ids["Joint account"],
      periodStart: "2026-12-28",
      covered: true,
    });
    expect(notPayday.status).toBe(400);
    const other = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Eve",
        email: "eve@example.com",
        password: "correct horse battery",
      }),
    });
    const eve = other.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const theirs = await call(
      "POST",
      "/payday/cover",
      { accountId: ids["Joint account"], periodStart: "2026-12-24", covered: true },
      eve,
    );
    expect(theirs.status).toBe(404);
    const markOthers = await call("GET", "/bills/upcoming", undefined, eve);
    expect(markOthers.json.events).toEqual([]);
  });

  test("an annual renewal is mentioned once, four weeks ahead", async () => {
    // Car insurance renews (next collection) on Tue 9 Mar 2027.
    await forUser(db, userId).delete(remindersSent);
    sent.length = 0;
    expect(await remind("2027-02-09T10:00:00Z")).toBe("sent");
    const renewal = sent
      .flatMap((s) => [s.title, ...s.body.split("\n")])
      .find((l) => l.includes("Car insurance"));
    expect(renewal).toContain("Car insurance renews on 9 March");
    sent.length = 0;
    await remind("2027-02-10T10:00:00Z");
    expect(sent.some((s) => `${s.title}\n${s.body}`.includes("Car insurance"))).toBe(false);
  });

  test("the payday rule is a setting", async () => {
    at("2026-12-08T12:00:00Z");
    const patch = await call("PATCH", "/settings", {
      paydayRule: { kind: "fixed_day", day: 15, adjust: "previous_working_day" },
    });
    expect(patch.status).toBe(200);
    expect((await call("GET", "/payday")).json.period).toEqual({
      start: "2026-11-13",
      end: "2026-12-15",
    });
    expect(
      (
        await call("PATCH", "/settings", {
          paydayRule: { kind: "fixed_day", day: 40, adjust: "previous_working_day" },
        })
      ).status,
    ).toBe(400);
    await call("PATCH", "/settings", {
      paydayRule: { kind: "fixed_day", day: 28, adjust: "previous_working_day" },
    });
  });
});
