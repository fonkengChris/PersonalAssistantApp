import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createDb } from "./client";
import { runMigrations } from "./migrate";
import { bankAccounts, bills, people, remindersSent, user } from "./schema";
import { SEED_USER, seed } from "./seed";

const url = process.env.TEST_DATABASE_URL;

/** Postgres error code from a failed query (Drizzle wraps the driver error in `cause`). */
async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code;
  }
}

describe.skipIf(!url)("database (TEST_DATABASE_URL)", () => {
  const { db, pool } = createDb(url ?? "");

  beforeAll(async () => {
    // Start from an empty database so we prove migrations apply cleanly from scratch.
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(url ?? "");
    await seed(url ?? "");
  });

  afterAll(async () => {
    await pool.end();
  });

  test("seed fills the database", async () => {
    const rows = await db.select().from(people).where(eq(people.userId, SEED_USER.id));
    expect(rows.length).toBe(24);
  });

  test("seed can run again without duplicating", async () => {
    await seed(url ?? "");
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(people);
    expect(row?.n).toBe(24);
  });

  test("reminders_sent rejects a second send of the same reminder (rule 3)", async () => {
    const reminder = {
      userId: SEED_USER.id,
      kind: "bill_warning",
      refId: "bill-123",
      scheduledFor: new Date("2027-01-04T09:00:00Z"),
    };
    await db.insert(remindersSent).values(reminder);
    const inserted = await db
      .insert(remindersSent)
      .values(reminder)
      .onConflictDoNothing()
      .returning();
    expect(inserted).toHaveLength(0);
  });

  test("phone numbers must be E.164 (rule 8)", async () => {
    const [p] = await db.select().from(people).limit(1);
    const code = await pgErrorCode(
      db
        .update(people)
        .set({ phoneE164: "07700 900123" })
        .where(eq(people.id, p?.id ?? "")),
    );
    expect(code).toBe("23514"); // check_violation
  });

  test("custom bills need an interval, others must not have one", async () => {
    const [account] = await db.select().from(bankAccounts).limit(1);
    const code = await pgErrorCode(
      db.insert(bills).values({
        userId: SEED_USER.id,
        accountId: account?.id ?? "",
        name: "Bad custom bill",
        amountPence: 100,
        frequency: "custom",
        collectionDay: 1,
        startsOn: "2027-01-01",
      }),
    );
    expect(code).toBe("23514");
  });

  test("timestamps round-trip in UTC (rule 1)", async () => {
    const at = new Date("2027-03-28T00:30:00Z"); // UK clocks change this morning
    const [p] = await db.select().from(people).limit(1);
    await db
      .update(people)
      .set({ lastContactAt: at })
      .where(eq(people.id, p?.id ?? ""));
    const [back] = await db
      .select()
      .from(people)
      .where(eq(people.id, p?.id ?? ""));
    expect(back?.lastContactAt?.toISOString()).toBe(at.toISOString());
  });

  test("deleting a user removes all their data", async () => {
    await db.delete(user).where(eq(user.id, SEED_USER.id));
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(bills);
    expect(row?.n).toBe(0);
  });
});
