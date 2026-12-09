import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BACS_HOLIDAY_DIVISION } from "@pa/shared";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { fetchGovUkHolidays, loadHolidaySet, refreshBankHolidays } from "../bank-holidays";
import { createDb } from "../db/client";
import { bankHolidays } from "../db/schema";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "correct horse battery";

type Event = { id: string; nominalOn: string; dueOn: string; amountPence: number };
type BillDetail = {
  bill: { id: string; amountPence: number };
  events: Event[];
  amountHistory: { amountPence: number }[];
};

const fakeFeed = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

const FEED = {
  "england-and-wales": {
    division: "england-and-wales",
    events: [
      { title: "Christmas Day", date: "2026-12-25", notes: "", bunting: true },
      { title: "Boxing Day", date: "2026-12-28", notes: "Substitute day", bunting: true },
      { title: "New Year’s Day", date: "2027-01-01", notes: "", bunting: true },
    ],
  },
  scotland: {
    division: "scotland",
    events: [{ title: "2nd January", date: "2027-01-04", notes: "", bunting: true }],
  },
};

describe("GOV.UK bank holidays feed", () => {
  test("parses every division", async () => {
    const rows = await fetchGovUkHolidays(fakeFeed(FEED));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      division: "england-and-wales",
      date: "2026-12-25",
      title: "Christmas Day",
    });
  });

  test("rejects an error response or a malformed feed", async () => {
    await expect(fetchGovUkHolidays(fakeFeed({}, 503))).rejects.toThrow();
    await expect(
      fetchGovUkHolidays(fakeFeed({ x: { division: "x", events: "no" } })),
    ).rejects.toThrow();
  });
});

describe.skipIf(!url)("accounts and bills API", () => {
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

  const request = (path: string, cookie: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", ORIGIN);
    headers.set("cookie", cookie);
    if (init.body) headers.set("content-type", "application/json");
    return app.request(`/api${path}`, { ...init, headers });
  };
  const send = (method: string, path: string, cookie: string, body?: unknown) =>
    request(path, cookie, { method, body: body === undefined ? undefined : JSON.stringify(body) });

  const signUp = async (email: string) => {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ name: email.split("@")[0], email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };

  let alice: string;
  let bob: string;
  let accountId: string;
  let billId: string;

  const detail = async (id: string, cookie = alice) =>
    (await (await request(`/bills/${id}`, cookie)).json()) as BillDetail;

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    await refreshBankHolidays(db, fakeFeed(FEED));
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
  });

  afterAll(async () => {
    await pool.end();
  });

  test("the holiday cache holds England and Wales dates for direct debits", async () => {
    const set = await loadHolidaySet(db);
    expect([...set].sort()).toEqual(["2026-12-25", "2026-12-28", "2027-01-01"]);
    const all = await db.select().from(bankHolidays);
    expect(all.filter((h) => h.division !== BACS_HOLIDAY_DIVISION)).toHaveLength(1);
  });

  test("accounts: create, reject duplicates and account-number-ish extras", async () => {
    const res = await send("POST", "/accounts", alice, { name: "Current account", bank: "Monzo" });
    expect(res.status).toBe(201);
    accountId = ((await res.json()) as { id: string }).id;

    expect((await send("POST", "/accounts", alice, { name: "Current account" })).status).toBe(409);
    // Strict schema: nowhere to put a sort code or account number (rule 9).
    expect(
      (await send("POST", "/accounts", alice, { name: "Savings", accountNumber: "12345678" }))
        .status,
    ).toBe(400);
  });

  test("a new bill gets 12 months of collections, moved past Christmas", async () => {
    const res = await send("POST", "/bills", alice, {
      accountId,
      name: "Streaming",
      amountPence: 1099,
      frequency: "monthly",
      collectionDay: 25,
      startsOn: "2026-01-25",
    });
    expect(res.status).toBe(201);
    billId = ((await res.json()) as { id: string }).id;

    const d = await detail(billId);
    expect(d.events).toHaveLength(12);
    // Fri 25 Dec 2026 is Christmas, Mon 28 Dec the Boxing Day substitute.
    expect(d.events[0]).toMatchObject({ nominalOn: "2026-12-25", dueOn: "2026-12-29" });
    expect(d.events.every((e) => e.amountPence === 1099)).toBe(true);
    expect(d.amountHistory.map((h) => h.amountPence)).toEqual([1099]);

    const list = (await (await request("/bills", alice)).json()) as {
      bills: { id: string; accountName: string; next: { dueOn: string } | null }[];
    };
    expect(list.bills[0]).toMatchObject({
      id: billId,
      accountName: "Current account",
      next: { dueOn: "2026-12-29" },
    });
  });

  test("an amount change updates upcoming collections only and keeps their ids", async () => {
    const before = await detail(billId);
    const jan = before.events.find((e) => e.nominalOn === "2027-01-25");

    now = new Date("2027-01-10T12:00:00Z"); // December's collection is now in the past
    const res = await send("PATCH", `/bills/${billId}`, alice, { amountPence: 1299 });
    expect(res.status).toBe(200);

    const after = await detail(billId);
    expect(after.amountHistory.map((h) => h.amountPence)).toEqual([1299, 1099]);
    expect(after.events[0]).toMatchObject({
      id: jan?.id,
      nominalOn: "2027-01-25",
      amountPence: 1299,
    });
    expect(after.events).toHaveLength(12); // topped up to January 2028

    const december = await db.query.billEvents.findFirst({
      where: (e, { and, eq }) => and(eq(e.billId, billId), eq(e.nominalOn, "2026-12-25")),
    });
    expect(december?.amountPence).toBe(1099);
  });

  test("a schedule change replaces upcoming collections", async () => {
    const res = await send("PATCH", `/bills/${billId}`, alice, { collectionDay: 31 });
    expect(res.status).toBe(200);
    const d = await detail(billId);
    expect(d.events.map((e) => e.nominalOn).slice(0, 3)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
    ]);
    expect(d.events.some((e) => e.nominalOn.endsWith("-25"))).toBe(false);
    // Sun 31 Jan 2027 is collected on Mon 1 Feb.
    expect(d.events[0]?.dueOn).toBe("2027-02-01");
  });

  test("custom bills need an interval, and other bills can't have one", async () => {
    const base = { accountId, name: "Boiler", amountPence: 3600, collectionDay: 5 };
    const startsOn = "2026-06-05";
    expect(
      (await send("POST", "/bills", alice, { ...base, startsOn, frequency: "custom" })).status,
    ).toBe(400);
    expect(
      (
        await send("POST", "/bills", alice, {
          ...base,
          startsOn,
          frequency: "monthly",
          intervalMonths: 2,
        })
      ).status,
    ).toBe(400);
    expect((await send("PATCH", `/bills/${billId}`, alice, { frequency: "custom" })).status).toBe(
      400,
    );
  });

  test("a one-off payment gets a single collection, moved off a weekend", async () => {
    const res = await send("POST", "/bills", alice, {
      accountId,
      name: "Car service",
      amountPence: 24_000,
      frequency: "once",
      collectionDay: 16,
      startsOn: "2027-01-16", // a Saturday
      method: "manual",
    });
    expect(res.status).toBe(201);
    const id = ((await res.json()) as { id: string }).id;
    const d = await detail(id);
    expect(d.events).toHaveLength(1);
    expect(d.events[0]).toMatchObject({ nominalOn: "2027-01-16", dueOn: "2027-01-18" });

    // Moving the date replaces the one collection.
    expect((await send("PATCH", `/bills/${id}`, alice, { startsOn: "2027-02-12" })).status).toBe(
      200,
    );
    expect((await detail(id)).events.map((e) => e.dueOn)).toEqual(["2027-02-12"]);
    expect((await send("DELETE", `/bills/${id}`, alice)).status).toBe(200);
  });

  test("user B can't see, change, delete or attach to user A's bills and accounts", async () => {
    expect((await request(`/bills/${billId}`, bob)).status).toBe(404);
    expect((await send("PATCH", `/bills/${billId}`, bob, { amountPence: 1 })).status).toBe(404);
    expect((await send("DELETE", `/bills/${billId}`, bob)).status).toBe(404);
    expect((await send("PATCH", `/accounts/${accountId}`, bob, { name: "Mine" })).status).toBe(404);
    expect((await send("DELETE", `/accounts/${accountId}`, bob)).status).toBe(404);
    const sneaky = await send("POST", "/bills", bob, {
      accountId,
      name: "Sneaky",
      amountPence: 100,
      frequency: "monthly",
      collectionDay: 1,
      startsOn: "2026-12-01",
    });
    expect(sneaky.status).toBe(404);

    const bobs = (await (await request("/bills", bob)).json()) as { bills: unknown[] };
    expect(bobs.bills).toHaveLength(0);
    expect(await (await request("/accounts", bob)).json()).toEqual([]);
    expect((await detail(billId)).bill.amountPence).toBe(1299);
  });

  test("an account with bills can't be deleted until they're gone", async () => {
    expect((await send("DELETE", `/accounts/${accountId}`, alice)).status).toBe(409);
    expect((await send("DELETE", `/bills/${billId}`, alice)).status).toBe(200);
    expect((await send("DELETE", `/accounts/${accountId}`, alice)).status).toBe(200);
    const events = await db.query.billEvents.findMany({
      where: (e, { eq }) => eq(e.billId, billId),
    });
    expect(events).toHaveLength(0);
  });

  test("data routes need a session", async () => {
    expect((await app.request("/api/bills")).status).toBe(401);
    expect((await app.request("/api/accounts")).status).toBe(401);
  });
});
