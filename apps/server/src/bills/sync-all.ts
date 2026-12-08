import { DEFAULTS, localToday } from "@pa/shared";
import { loadHolidaySet } from "../bank-holidays";
import type { Executor } from "../db/client";
import { bills, userSettings } from "../db/schema";
import { allUserIds, forUser, scopedTransaction } from "../db/scoped";
import { syncBillEvents } from "./sync";

/**
 * Brings every user's bill_events up to date: rolls the 12-month window forward and picks up
 * newly published bank holidays. Runs nightly and after each holiday refresh.
 */
export async function syncAllBillEvents(db: Executor, now: Date) {
  const holidays = await loadHolidaySet(db);
  let synced = 0;
  for (const userId of await allUserIds(db)) {
    const scoped = forUser(db, userId);
    const settings = await scoped.findOne(userSettings);
    const today = localToday(now, settings?.timeZone ?? DEFAULTS.timeZone);
    for (const bill of await scoped.findMany(bills)) {
      await scopedTransaction(scoped, (tx) => syncBillEvents(tx, bill, holidays, today));
      synced++;
    }
  }
  return { synced };
}
