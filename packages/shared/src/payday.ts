import {
  addMonthsClamped,
  daysInMonth,
  type HolidaySet,
  type IsoDate,
  isoDate,
  nextWorkingDay,
  parseIsoDate,
  previousWorkingDay,
} from "./dates";
import type { PaydayRule } from "./defaults";

/** The payday in a given month (1-12), after moving off weekends and UK bank holidays. */
export function paydayInMonth(
  rule: PaydayRule,
  year: number,
  month: number,
  holidays: HolidaySet,
): IsoDate {
  const nominal = isoDate(year, month, Math.min(rule.day, daysInMonth(year, month)));
  return rule.adjust === "previous_working_day"
    ? previousWorkingDay(nominal, holidays)
    : nextWorkingDay(nominal, holidays);
}

export type PayPeriod = {
  /** The payday that starts the period (inclusive). */
  start: IsoDate;
  /** The next payday, which ends it (exclusive). */
  end: IsoDate;
};

/** Paydays in the months around `date`, in order (adjustment can cross a month boundary). */
function paydaysAround(rule: PaydayRule, holidays: HolidaySet, date: IsoDate, span = 2) {
  const out: IsoDate[] = [];
  for (let k = -span; k <= span; k++) {
    const { year, month } = parseIsoDate(addMonthsClamped(date, k, 1));
    out.push(paydayInMonth(rule, year, month, holidays));
  }
  return [...new Set(out)].sort();
}

/** The pay period `today` falls in: from the latest payday on or before it to the next one. */
export function payPeriodFor(rule: PaydayRule, holidays: HolidaySet, today: IsoDate): PayPeriod {
  const days = paydaysAround(rule, holidays, today);
  const start = days.filter((d) => d <= today).at(-1);
  const end = days.find((d) => d > today);
  if (!start || !end) throw new Error(`No pay period found around ${today}`);
  return { start, end };
}

/** The period after `period`. */
export function nextPayPeriod(
  rule: PaydayRule,
  holidays: HolidaySet,
  period: PayPeriod,
): PayPeriod {
  return payPeriodFor(rule, holidays, period.end);
}

/** The pay period that starts on `payday`, or null if `payday` isn't a payday under `rule`. */
export function payPeriodStarting(
  rule: PaydayRule,
  holidays: HolidaySet,
  payday: IsoDate,
): PayPeriod | null {
  const period = payPeriodFor(rule, holidays, payday);
  return period.start === payday ? period : null;
}
