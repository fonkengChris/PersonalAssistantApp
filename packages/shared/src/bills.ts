import {
  addDays,
  addMonthsClamped,
  type HolidaySet,
  type IsoDate,
  nextWorkingDay,
  parseIsoDate,
} from "./dates";

export const BILL_FREQUENCIES = ["monthly", "quarterly", "annual", "custom", "once"] as const;
export type BillFrequency = (typeof BILL_FREQUENCIES)[number];

export const BILL_METHODS = ["direct_debit", "standing_order", "manual"] as const;
export type BillMethod = (typeof BILL_METHODS)[number];

/**
 * Bacs doesn't process on England and Wales bank holidays, wherever you live, so direct debits
 * move by that calendar.
 */
export const BACS_HOLIDAY_DIVISION = "england-and-wales";

/** How far ahead bill events are generated: long enough that an annual bill always has one. */
export const BILL_EVENT_HORIZON_MONTHS = 12;

/** The parts of a bill that decide when it's collected. */
export type BillSchedule = {
  frequency: BillFrequency;
  intervalMonths?: number | null;
  /** Usual day of the month, 1-31. */
  collectionDay: number;
  /** First known collection date; anchors which months the bill falls in. */
  startsOn: IsoDate;
  active?: boolean;
};

export type Collection = {
  /** Date from the schedule, before moving for weekends and bank holidays. */
  nominalOn: IsoDate;
  /** Date the money actually leaves. */
  dueOn: IsoDate;
};

/** Months between collections. Null for a one-off payment, which is collected only once. */
export function billIntervalMonths(
  bill: Pick<BillSchedule, "frequency" | "intervalMonths">,
): number | null {
  switch (bill.frequency) {
    case "once":
      return null;
    case "monthly":
      return 1;
    case "quarterly":
      return 3;
    case "annual":
      return 12;
    case "custom": {
      const n = bill.intervalMonths;
      if (!n || n < 1) throw new Error("A custom bill needs intervalMonths of at least 1");
      return n;
    }
  }
}

/**
 * Scheduled (unadjusted) dates within [from, to], stepping from `startsOn`'s month. Days past
 * a month's end fall on its last day (rule 2). Never before `startsOn`.
 */
export function nominalDates(bill: BillSchedule, from: IsoDate, to: IsoDate): IsoDate[] {
  const step = billIntervalMonths(bill);
  // A one-off payment is collected once, on its date.
  if (step === null) return bill.startsOn >= from && bill.startsOn <= to ? [bill.startsOn] : [];
  const start = parseIsoDate(bill.startsOn);
  const anchor = `${String(start.year).padStart(4, "0")}-${String(start.month).padStart(2, "0")}-01`;

  // Jump close to `from` instead of walking from a start date years ago.
  const f = parseIsoDate(from);
  const monthsToFrom = (f.year - start.year) * 12 + (f.month - start.month);
  let k = Math.max(0, Math.floor(monthsToFrom / step) - 1);

  const out: IsoDate[] = [];
  for (;;) {
    const date = addMonthsClamped(anchor, k * step, bill.collectionDay);
    if (date > to) break;
    if (date >= from && date >= bill.startsOn) out.push(date);
    k++;
  }
  return out;
}

/**
 * Collections whose actual date falls within [from, to]. Looks back a few days so a nominal
 * date just before `from` that moves onto or after it (e.g. a Saturday) is included.
 */
export function collections(
  bill: BillSchedule,
  holidays: HolidaySet,
  from: IsoDate,
  to: IsoDate,
): Collection[] {
  if (bill.active === false) return [];
  return nominalDates(bill, addDays(from, -10), to)
    .map((nominalOn) => ({ nominalOn, dueOn: nextWorkingDay(nominalOn, holidays) }))
    .filter((c) => c.dueOn >= from && c.dueOn <= to);
}

/** The next date money leaves for this bill, counting today. Null when paused or finished. */
export function nextCollectionDate(
  bill: BillSchedule,
  holidays: HolidaySet,
  today: IsoDate,
): Collection | null {
  // A year past the horizon covers the longest sensible custom interval; a one-off is
  // found however far ahead it is.
  const step = billIntervalMonths(bill);
  const to =
    step === null
      ? addDays(bill.startsOn > today ? bill.startsOn : today, 10)
      : addMonthsClamped(today, Math.max(24, step + 1));
  return collections(bill, holidays, today, to)[0] ?? null;
}

/**
 * Collections from `today` to the event horizon: what `bill_events` should hold. A one-off
 * payment further ahead than the horizon is still included, so it's never missed.
 */
export function upcomingCollections(
  bill: BillSchedule,
  holidays: HolidaySet,
  today: IsoDate,
  months = BILL_EVENT_HORIZON_MONTHS,
): Collection[] {
  const horizon = addMonthsClamped(today, months);
  const to =
    bill.frequency === "once" && bill.startsOn > horizon ? addDays(bill.startsOn, 10) : horizon;
  return collections(bill, holidays, today, to);
}

/**
 * A rough monthly figure in whole pence: annual bills count a twelfth each month, and
 * one-off payments don't count at all.
 */
export function monthlyPence(
  bill: Pick<BillSchedule, "frequency" | "intervalMonths"> & {
    amountPence: number;
  },
): number {
  const step = billIntervalMonths(bill);
  return step === null ? 0 : Math.round(bill.amountPence / step);
}

/** How long a changed amount stays flagged. */
export const AMOUNT_CHANGE_FLAG_DAYS = 90;

/**
 * The amount a bill had before its latest change, if that change was recent and actually
 * changed the amount. Drives "up from £10.99" flags. History rows can be in any order.
 */
export function previousAmount(
  history: { amountPence: number; changedAt: Date | string }[],
  now: Date,
  withinDays = AMOUNT_CHANGE_FLAG_DAYS,
): number | null {
  const sorted = [...history].sort(
    (a, b) => new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime(),
  );
  const [latest, before] = sorted;
  if (!latest || !before || latest.amountPence === before.amountPence) return null;
  const age = now.getTime() - new Date(latest.changedAt).getTime();
  return age <= withinDays * 86_400_000 ? before.amountPence : null;
}

/** "up from £10.99" / "down from £50.00". */
export function changePhrase(amountPence: number, previousPence: number, currency = "GBP") {
  const fmt = new Intl.NumberFormat("en-GB", { style: "currency", currency });
  return `${amountPence > previousPence ? "up" : "down"} from ${fmt.format(previousPence / 100)}`;
}
