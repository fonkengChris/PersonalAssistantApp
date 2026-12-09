import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { syncBillEvents } from "../bills/sync";
import { createDb } from "../db/client";
import { provisionUser } from "../db/provision";
import {
  account,
  bankAccounts,
  billAmountChanges,
  billEvents,
  bills,
  pushSubscriptions,
  remindersSent,
  schedulerRuns,
  user,
  userSettings,
} from "../db/schema";
import { forUser } from "../db/scoped";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createPusher, type SendFn } from "../push";
import {
  billRemindersPayload,
  KIND,
  type ReminderItem,
  remindUser,
  runBillReminders,
  whenPhrase,
} from "../reminders/bill-reminders";
import { JOBS, jobHandlers, startScheduler } from ".";
import { pingHealthcheck, recordRun, reportMissedTicks, schedulerHealth } from "./runs";

const CONFIG = { publicKey: "pk", privateKey: "sk", subject: "mailto:t@example.com" };

describe("reminder wording", () => {
  const item = (over: Partial<ReminderItem>): ReminderItem => ({
    kind: KIND.warning,
    refId: "e",
    keyDate: "2026-12-10",
    sortOn: "2026-12-10",
    title: "Council tax leaves on Thursday",
    body: "£168.00 from Joint account. Worth a quick check that it's covered.",
    line: "Council tax: £168.00 from Joint account, on Thursday",
    url: "/bills/b1",
    ...over,
  });

  test("when phrases", () => {
    expect(whenPhrase("2026-12-10", "2026-12-07")).toBe("on Thursday");
    expect(whenPhrase("2026-12-10", "2026-12-09")).toBe("tomorrow");
    expect(whenPhrase("2026-12-10", "2026-12-10")).toBe("today");
    expect(whenPhrase("2026-12-10", "2026-12-11")).toBe("yesterday");
    expect(whenPhrase("2026-12-14", "2026-12-07")).toBe("on Monday 14");
  });

  test("one item is its own notification", () => {
    expect(billRemindersPayload([item({})])).toEqual({
      title: "Council tax leaves on Thursday",
      body: "£168.00 from Joint account. Worth a quick check that it's covered.",
      url: "/bills/b1",
      tag: "bills",
    });
  });

  test("several warnings become one notification, soonest first", () => {
    const p = billRemindersPayload([
      item({ sortOn: "2026-12-11", line: "Rent: £950.00 from Joint account, on Friday" }),
      item({}),
    ]);
    expect(p.title).toBe("2 bills leave in the next few days");
    expect(p.body.split("\n")).toEqual([
      "Council tax: £168.00 from Joint account, on Thursday",
      "Rent: £950.00 from Joint account, on Friday",
      "Worth a quick check they're covered.",
    ]);
  });

  test("a mix of kinds, and a long list, stay one calm notification", () => {
    const mixed = billRemindersPayload([
      item({}),
      item({ kind: KIND.trialEnd, line: "Gym trial ends on Sunday" }),
    ]);
    expect(mixed.title).toBe("2 things about your bills");
    const many = Array.from({ length: 8 }, (_, i) => item({ line: `Bill ${i}` }));
    expect(billRemindersPayload(many).body).toContain("and 3 more");
  });
});

describe("healthcheck pings", () => {
  test("pings success or /fail, and never throws", async () => {
    const urls: string[] = [];
    const fake = (async (u: string) => {
      urls.push(u);
      return new Response("ok");
    }) as unknown as typeof fetch;
    await pingHealthcheck("https://hc-ping.com/abc", "success", fake);
    await pingHealthcheck("https://hc-ping.com/abc/", "fail", fake);
    await pingHealthcheck("", "success", fake);
    expect(urls).toEqual(["https://hc-ping.com/abc", "https://hc-ping.com/abc/fail"]);

    const broken = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await pingHealthcheck("https://hc-ping.com/abc", "success", broken);
  });
});

describe.skipIf(!url)("scheduler", () => {
  const { db, pool } = createDb(url ?? "");

  /** Fake push service; `mode` decides how it answers. */
  let mode: "ok" | "error" = "ok";
  const sent: { endpoint: string; title: string; body: string }[] = [];
  const send: SendFn = async (s, body) => {
    if (mode === "error") throw Object.assign(new Error("Oops"), { statusCode: 500 });
    const p = JSON.parse(body) as { title: string; body: string };
    sent.push({ endpoint: s.endpoint, title: p.title, body: p.body });
    return { statusCode: 201 };
  };
  const pusher = createPusher(CONFIG, send);

  const USER = "sched-user";
  const scoped = forUser(db, USER);
  let accountId: string;

  async function addBill(name: string, collectionDay: number, amountPence: number) {
    const [bill] = await scoped.insert(bills, {
      accountId,
      name,
      amountPence,
      frequency: "monthly",
      collectionDay,
      startsOn: "2026-11-01",
    });
    if (!bill) throw new Error("no bill");
    await scoped.insert(billAmountChanges, { billId: bill.id, amountPence });
    await syncBillEvents(scoped, bill, new Set(), "2026-12-01");
    return bill;
  }

  const addDevice = () =>
    scoped.insert(pushSubscriptions, {
      endpoint: "https://push.example.com/phone",
      p256dh: "p",
      auth: "a",
    });

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    await db
      .insert(user)
      .values({ id: USER, name: "Sam", email: "sam@example.com", emailVerified: true });
    // A sign-in method: the scheduler skips accounts that haven't set one up yet.
    await db
      .insert(account)
      .values({ id: "acc-sam", userId: USER, accountId: USER, providerId: "credential" });
    await provisionUser(db, USER);
    const [acc] = await scoped.insert(bankAccounts, { name: "Joint account" });
    accountId = acc?.id ?? "";
  });

  beforeEach(async () => {
    mode = "ok";
    sent.length = 0;
    await scoped.delete(bills);
    await scoped.delete(remindersSent);
    await scoped.delete(pushSubscriptions);
    await db.delete(schedulerRuns);
  });

  afterAll(async () => {
    await pool.end();
  });

  // Mon 7 Dec 2026, 10:00 in London.
  const MONDAY_10AM = new Date("2026-12-07T10:00:00Z");

  test("warns 3 days ahead, naming the account and amount, exactly once", async () => {
    await addDevice();
    await addBill("Council tax", 10, 16800); // Thu 10 Dec
    await addBill("Rent", 20, 95000); // not yet

    expect(await remindUser(db, pusher, USER, new Date("2026-12-06T10:00:00Z"))).toBe(
      "nothing-due",
    );
    expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("sent");
    expect(sent).toEqual([
      {
        endpoint: "https://push.example.com/phone",
        title: "Council tax leaves on Thursday",
        body: "£168.00 from Joint account. Worth a quick check that it's covered.",
      },
    ]);

    // Later ticks the same day, and the next days, send nothing more.
    for (const at of ["2026-12-07T10:05:00Z", "2026-12-08T09:00:00Z", "2026-12-10T08:30:00Z"]) {
      expect(await remindUser(db, pusher, USER, new Date(at))).toBe("already-sent");
    }
    expect(sent).toHaveLength(1);
    const ledger = await scoped.findMany(remindersSent);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.sentAt).not.toBeNull();
  });

  test("two schedulers running at once send no duplicates", async () => {
    await addDevice();
    await addBill("Council tax", 10, 16800);
    await addBill("Energy", 9, 12000);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => runBillReminders(db, pusher, MONDAY_10AM)),
    );
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.title).toBe("2 bills leave in the next few days");
    expect(await scoped.findMany(remindersSent)).toHaveLength(2);
  });

  test("waits for quiet hours to end, then sends", async () => {
    await addDevice();
    await addBill("Council tax", 10, 16800);
    // 22:00 Monday and 07:55 Tuesday in London are quiet (21:30 to 08:00).
    expect(await remindUser(db, pusher, USER, new Date("2026-12-07T22:00:00Z"))).toBe("quiet");
    expect(await remindUser(db, pusher, USER, new Date("2026-12-08T07:55:00Z"))).toBe("quiet");
    expect(await scoped.findMany(remindersSent)).toHaveLength(0);
    expect(await remindUser(db, pusher, USER, new Date("2026-12-08T08:00:00Z"))).toBe("sent");
    expect(sent[0]?.title).toBe("Council tax leaves on Thursday");
  });

  test("quiet hours follow the user's time zone", async () => {
    await addDevice();
    await addBill("Council tax", 10, 16800);
    await scoped.update(userSettings, { timeZone: "America/New_York" });
    try {
      // 10:00 UTC is 05:00 in New York: quiet.
      expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("quiet");
    } finally {
      await scoped.update(userSettings, { timeZone: "Europe/London" });
    }
  });

  test("with no devices nothing is claimed, so it sends once a device is added", async () => {
    await addBill("Council tax", 10, 16800);
    expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("no-devices");
    expect(await scoped.findMany(remindersSent)).toHaveLength(0);
    await addDevice();
    expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("sent");
  });

  test("if no device can be reached, the claim is released and the next tick retries", async () => {
    await addDevice();
    await addBill("Council tax", 10, 16800);
    mode = "error";
    expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("failed");
    expect(await scoped.findMany(remindersSent)).toHaveLength(0);
    mode = "ok";
    expect(await remindUser(db, pusher, USER, new Date("2026-12-07T10:05:00Z"))).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  test("paused bills and collections already covered aren't warned about", async () => {
    await addDevice();
    const paused = await addBill("Gym", 10, 2999);
    await scoped.update(bills, { active: false }, eq(bills.id, paused.id));
    const covered = await addBill("Council tax", 9, 16800);
    await scoped.update(billEvents, { status: "covered" }, eq(billEvents.billId, covered.id));
    expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("nothing-due");
  });

  test("the warning window follows the user's setting", async () => {
    await addDevice();
    await addBill("Council tax", 12, 16800); // Sat 12 Dec, collected Mon 14 Dec
    expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("nothing-due");
    await scoped.update(userSettings, { billWarningDays: 7 });
    try {
      expect(await remindUser(db, pusher, USER, MONDAY_10AM)).toBe("sent");
      expect(sent[0]?.title).toBe("Council tax leaves on Monday 14");
    } finally {
      await scoped.update(userSettings, { billWarningDays: 3 });
    }
  });

  test("every run is logged; failures are recorded with their error", async () => {
    await recordRun(db, "test-job", async () => "ok");
    await expect(
      recordRun(db, "test-job", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const runs = await db.select().from(schedulerRuns).where(eq(schedulerRuns.job, "test-job"));
    expect(runs.map((r) => r.status).sort()).toEqual(["failed", "succeeded"]);
    expect(runs.find((r) => r.status === "failed")?.error).toBe("boom");
    expect(runs.every((r) => r.finishedAt !== null)).toBe(true);
  });

  test("missed ticks are noticed and the status turns unhealthy", async () => {
    const at = (iso: string) => new Date(iso);
    const handlers = jobHandlers({
      connectionString: "",
      db,
      pusher,
      clock: () => at("2026-12-07T10:00:00Z"),
    });
    await handlers.tick();
    const [tick] = await db.select().from(schedulerRuns);
    expect(tick?.job).toBe(JOBS.tick);
    expect(tick?.status).toBe("succeeded");

    const lastTick = tick?.finishedAt ?? new Date();
    const soon = new Date(lastTick.getTime() + 5 * 60_000);
    const muchLater = new Date(lastTick.getTime() + 60 * 60_000);
    expect((await schedulerHealth(db, soon)).healthy).toBe(true);
    expect(await reportMissedTicks(db, soon)).toBeNull();
    expect((await schedulerHealth(db, muchLater)).healthy).toBe(false);
    expect(await reportMissedTicks(db, muchLater)).toBeGreaterThanOrEqual(59);
  });

  test("the nightly job keeps every bill's events a year ahead", async () => {
    const bill = await addBill("Council tax", 10, 16800);
    const handlers = jobHandlers({
      connectionString: "",
      db,
      pusher,
      clock: () => new Date("2027-03-01T03:15:00Z"),
    });
    const result = await handlers.nightly();
    expect(result.synced).toBeGreaterThanOrEqual(1);
    const events = await scoped.findMany(billEvents, eq(billEvents.billId, bill.id));
    const last = events
      .map((e) => e.nominalOn)
      .sort()
      .at(-1);
    expect(last).toBe("2028-02-10");
  });

  test("two pg-boss schedulers side by side run one queued tick once", async () => {
    await addDevice();
    await addBill("Council tax", 10, 16800);
    const deps = {
      connectionString: url ?? "",
      db,
      pusher,
      clock: () => MONDAY_10AM,
      pollingIntervalSeconds: 0.5,
    };
    const a = await startScheduler(deps);
    const b = await startScheduler(deps);
    try {
      await a.boss.send(JOBS.tick);
      await b.boss.send(JOBS.tick); // a second copy is dropped or runs after: still one warning
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const runs = await db.select().from(schedulerRuns).where(eq(schedulerRuns.job, JOBS.tick));
        if (runs.length > 0 && runs.every((r) => r.status !== "running")) break;
        await Bun.sleep(250);
      }
      await Bun.sleep(1500); // give any duplicate a chance to show up
      const runs = await db.select().from(schedulerRuns).where(eq(schedulerRuns.job, JOBS.tick));
      expect(runs.length).toBeGreaterThanOrEqual(1);
      expect(runs.every((r) => r.status === "succeeded")).toBe(true);
      expect(sent).toHaveLength(1);
      const schedules = await a.boss.getSchedules();
      expect(schedules.map((s) => s.name).sort()).toEqual(
        [JOBS.holidays, JOBS.nightly, JOBS.tick].sort(),
      );
    } finally {
      await Promise.all([a.stop(), b.stop()]);
    }
  }, 30_000);
});
