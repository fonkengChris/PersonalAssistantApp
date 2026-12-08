import { describe, expect, test } from "bun:test";
import type { PaydayRule } from "./defaults";
import { DEFAULT_PAYDAY_RULE } from "./defaults";
import { nextPayPeriod, paydayInMonth, payPeriodFor, payPeriodStarting } from "./payday";

/** England and Wales bank holidays (GOV.UK). */
const HOLIDAYS = new Set([
  "2026-04-03",
  "2026-04-06",
  "2026-05-04",
  "2026-05-25",
  "2026-08-31",
  "2026-12-25",
  "2026-12-28",
  "2027-01-01",
  "2027-03-26",
  "2027-03-29",
  "2027-05-03",
  "2027-05-31",
  "2027-08-30",
  "2027-12-27",
  "2027-12-28",
]);

const rule = DEFAULT_PAYDAY_RULE; // the 28th, previous working day
const payday = (year: number, month: number, r: PaydayRule = rule) =>
  paydayInMonth(r, year, month, HOLIDAYS);

describe("paydays: the 28th, or the working day before", () => {
  test("a weekday 28th is payday", () => {
    expect(payday(2026, 1)).toBe("2026-01-28"); // Wednesday
    expect(payday(2027, 1)).toBe("2027-01-28"); // Thursday
  });

  test("a weekend 28th moves back to Friday", () => {
    expect(payday(2026, 2)).toBe("2026-02-27"); // Sat 28 Feb
    expect(payday(2026, 11)).toBe("2026-11-27"); // Sat 28 Nov
  });

  test("Easter 2027: Sun 28 Mar steps back past Good Friday to Thursday", () => {
    expect(payday(2027, 3)).toBe("2027-03-25");
  });

  test("Christmas 2026: the 28th is the Boxing Day holiday, so pay comes on Christmas Eve", () => {
    expect(payday(2026, 12)).toBe("2026-12-24");
  });

  test("Christmas 2027: the 28th is a substitute holiday too", () => {
    expect(payday(2027, 12)).toBe("2027-12-24");
  });

  test("the next-working-day rule moves forward instead", () => {
    const forward: PaydayRule = { ...rule, adjust: "next_working_day" };
    expect(payday(2026, 2, forward)).toBe("2026-03-02");
    expect(payday(2026, 12, forward)).toBe("2026-12-29");
  });

  test("day 31 is the month's last working day", () => {
    const last: PaydayRule = { ...rule, day: 31 };
    expect(payday(2026, 2, last)).toBe("2026-02-27"); // 28 Feb is a Saturday
    expect(payday(2026, 4, last)).toBe("2026-04-30");
    expect(payday(2026, 5, last)).toBe("2026-05-29"); // Sun 31 May
  });
});

describe("pay periods", () => {
  test("today falls between the last payday and the next", () => {
    expect(payPeriodFor(rule, HOLIDAYS, "2026-12-08")).toEqual({
      start: "2026-11-27",
      end: "2026-12-24",
    });
  });

  test("payday itself starts a new period", () => {
    expect(payPeriodFor(rule, HOLIDAYS, "2026-12-24")).toEqual({
      start: "2026-12-24",
      end: "2027-01-28",
    });
    expect(payPeriodFor(rule, HOLIDAYS, "2026-12-23").end).toBe("2026-12-24");
  });

  test("the next period follows on", () => {
    const now = payPeriodFor(rule, HOLIDAYS, "2026-12-08");
    expect(nextPayPeriod(rule, HOLIDAYS, now)).toEqual({ start: "2026-12-24", end: "2027-01-28" });
  });

  test("an adjusted payday that crosses into the previous month still works", () => {
    const first: PaydayRule = { ...rule, day: 1 };
    // Sat 1 Aug 2026 → Fri 31 Jul.
    expect(payday(2026, 8, first)).toBe("2026-07-31");
    expect(payPeriodFor(first, HOLIDAYS, "2026-07-31")).toEqual({
      start: "2026-07-31",
      end: "2026-09-01",
    });
    expect(payPeriodFor(first, HOLIDAYS, "2026-07-30").end).toBe("2026-07-31");
  });

  test("payPeriodStarting only accepts real paydays", () => {
    expect(payPeriodStarting(rule, HOLIDAYS, "2026-12-24")?.end).toBe("2027-01-28");
    expect(payPeriodStarting(rule, HOLIDAYS, "2026-12-28")).toBeNull();
  });
});
