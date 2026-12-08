import { type HolidaySet, type IsoDate, upcomingCollections } from "@pa/shared";
import { and, eq, gte, inArray } from "drizzle-orm";
import { billEvents, type bills } from "../db/schema";
import type { Scoped } from "../db/scoped";

type Bill = typeof bills.$inferSelect;

/**
 * Brings a bill's future `bill_events` in line with its schedule and amount, for the next
 * 12 months. Works by diff so event ids stay stable (later, reminders key on them):
 * missing collections are inserted, changed upcoming ones updated, and upcoming ones no longer
 * on the schedule removed. Past events, and any already covered or paid, are left alone.
 */
export async function syncBillEvents(
  scoped: Scoped,
  bill: Bill,
  holidays: HolidaySet,
  today: IsoDate,
) {
  const wanted = upcomingCollections(bill, holidays, today);
  const existing = await scoped.findMany(billEvents, eq(billEvents.billId, bill.id));
  const byNominal = new Map(existing.map((e) => [e.nominalOn, e]));
  const wantedNominal = new Set(wanted.map((c) => c.nominalOn));

  const stale = existing.filter(
    (e) => e.status === "upcoming" && e.dueOn >= today && !wantedNominal.has(e.nominalOn),
  );
  if (stale.length > 0) {
    await scoped.delete(
      billEvents,
      inArray(
        billEvents.id,
        stale.map((e) => e.id),
      ),
    );
  }

  const toInsert = [];
  for (const c of wanted) {
    const current = byNominal.get(c.nominalOn);
    if (!current) {
      toInsert.push({ billId: bill.id, ...c, amountPence: bill.amountPence });
    } else if (
      current.status === "upcoming" &&
      (current.dueOn !== c.dueOn || current.amountPence !== bill.amountPence)
    ) {
      await scoped.update(
        billEvents,
        { dueOn: c.dueOn, amountPence: bill.amountPence },
        eq(billEvents.id, current.id),
      );
    }
  }
  if (toInsert.length > 0) await scoped.insert(billEvents, toInsert);
}

/** Upcoming events for a bill from `today`, soonest first. */
export async function upcomingEvents(scoped: Scoped, billId: string, today: IsoDate) {
  const rows = await scoped.findMany(
    billEvents,
    and(eq(billEvents.billId, billId), gte(billEvents.dueOn, today)),
  );
  return rows.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
