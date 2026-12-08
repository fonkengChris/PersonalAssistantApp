import { BACS_HOLIDAY_DIVISION, isIsoDate } from "@pa/shared";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Executor } from "./db/client";
import { bankHolidays } from "./db/schema";

export const GOV_UK_BANK_HOLIDAYS_URL = "https://www.gov.uk/bank-holidays.json";

const FeedSchema = z.record(
  z.string(),
  z.object({
    division: z.string(),
    events: z.array(
      z.object({ title: z.string(), date: z.string().refine(isIsoDate, "Bad holiday date") }),
    ),
  }),
);

export type BankHoliday = { division: string; date: string; title: string };

/** Downloads and validates the GOV.UK bank holidays feed (all three UK divisions). */
export async function fetchGovUkHolidays(fetchFn: typeof fetch = fetch): Promise<BankHoliday[]> {
  const res = await fetchFn(GOV_UK_BANK_HOLIDAYS_URL, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GOV.UK bank holidays feed answered ${res.status}`);
  const feed = FeedSchema.parse(await res.json());
  return Object.values(feed).flatMap((d) =>
    d.events.map((e) => ({ division: d.division, date: e.date, title: e.title })),
  );
}

/**
 * Refreshes the cached feed (a global table, not user data). Upserts, so dates already
 * cached stay when GOV.UK drops past years. Returns how many rows were written.
 */
export async function refreshBankHolidays(db: Executor, fetchFn: typeof fetch = fetch) {
  const rows = await fetchGovUkHolidays(fetchFn);
  if (rows.length === 0) throw new Error("GOV.UK bank holidays feed was empty");
  await db
    .insert(bankHolidays)
    .values(rows)
    .onConflictDoUpdate({
      target: [bankHolidays.division, bankHolidays.date],
      set: { title: sql`excluded.title` },
    });
  return rows.length;
}

/** Bank holidays that stop direct debits (England and Wales), as a set of ISO dates. */
export async function loadHolidaySet(db: Executor): Promise<Set<string>> {
  const rows = await db
    .select({ date: bankHolidays.date })
    .from(bankHolidays)
    .where(eq(bankHolidays.division, BACS_HOLIDAY_DIVISION));
  return new Set(rows.map((r) => r.date));
}

/** Fills the cache on first start. Never throws: without it dates only skip weekends. */
export async function ensureBankHolidays(db: Executor, fetchFn: typeof fetch = fetch) {
  try {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(bankHolidays);
    if ((row?.n ?? 0) > 0) return;
    const n = await refreshBankHolidays(db, fetchFn);
    console.log(`Cached ${n} UK bank holidays from GOV.UK.`);
  } catch (err) {
    console.warn("Couldn't load UK bank holidays; run `bun run db:holidays` later.", err);
  }
}

if (import.meta.main) {
  const { createDb } = await import("./db/client");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { db, pool } = createDb(url);
  try {
    console.log(`Cached ${await refreshBankHolidays(db)} UK bank holidays from GOV.UK.`);
  } finally {
    await pool.end();
  }
}
