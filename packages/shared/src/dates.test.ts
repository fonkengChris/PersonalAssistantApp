import { describe, expect, test } from "bun:test";
import {
  addDays,
  addMonthsClamped,
  daysBetween,
  isIsoDate,
  isoWeekday,
  isQuietTime,
  localTime,
  localToday,
  nextWorkingDay,
} from "./dates";
import { formatPence, parsePence, penceToInput } from "./money";

describe("dates", () => {
  test("addDays crosses months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  test("addMonthsClamped keeps to the month's last day", () => {
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2026-11-30", 3, 31)).toBe("2027-02-28");
    expect(addMonthsClamped("2026-03-15", -3)).toBe("2025-12-15");
  });

  test("isoWeekday is Monday 1 to Sunday 7", () => {
    expect(isoWeekday("2026-12-07")).toBe(1);
    expect(isoWeekday("2026-12-13")).toBe(7);
  });

  test("isIsoDate rejects impossible dates", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("28/02/2026")).toBe(false);
  });

  test("nextWorkingDay leaves working days alone", () => {
    expect(nextWorkingDay("2026-12-08", new Set())).toBe("2026-12-08");
    expect(nextWorkingDay("2026-12-12", new Set())).toBe("2026-12-14");
  });

  test("localToday uses the given time zone, not the machine's", () => {
    const lateEvening = new Date("2026-12-08T23:30:00Z");
    expect(localToday(lateEvening, "Europe/London")).toBe("2026-12-08");
    expect(localToday(lateEvening, "Africa/Douala")).toBe("2026-12-09");
    expect(localToday(lateEvening, "America/Toronto")).toBe("2026-12-08");
    // British Summer Time: 23:30 UTC is already tomorrow in London.
    expect(localToday(new Date("2026-07-01T23:30:00Z"), "Europe/London")).toBe("2026-07-02");
  });

  test("daysBetween", () => {
    expect(daysBetween("2026-12-08", "2026-12-11")).toBe(3);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2); // across the clock change
  });
});

describe("money (integer pence, rule 10)", () => {
  test("parsePence reads what people type", () => {
    expect(parsePence("10.99")).toBe(1099);
    expect(parsePence("£1,234.5")).toBe(123450);
    expect(parsePence(" 45 ")).toBe(4500);
    expect(parsePence(".5")).toBe(50);
    expect(parsePence("0.10")).toBe(10);
    // 0.1 + 0.2 style float errors can't happen: it's digit arithmetic.
    expect(parsePence("19.99")).toBe(1999);
  });

  test("parsePence rejects anything else", () => {
    for (const bad of ["", "abc", "-5", "1.999", "1.2.3", "£", "1e3"]) {
      expect(parsePence(bad)).toBeNull();
    }
  });

  test("formatPence and penceToInput", () => {
    expect(formatPence(1099)).toBe("£10.99");
    expect(formatPence(4500)).toBe("£45.00");
    expect(formatPence(123450)).toBe("£1,234.50");
    expect(penceToInput(1099)).toBe("10.99");
    expect(penceToInput(5)).toBe("0.05");
  });
});

describe("quiet hours", () => {
  test("localTime follows the zone and summer time", () => {
    expect(localTime(new Date("2026-12-08T07:59:00Z"), "Europe/London")).toBe("07:59");
    expect(localTime(new Date("2026-07-08T07:59:00Z"), "Europe/London")).toBe("08:59");
    expect(localTime(new Date("2026-12-08T23:05:00Z"), "Africa/Douala")).toBe("00:05");
  });

  test("overnight quiet hours wrap past midnight", () => {
    const quiet = (t: string) => isQuietTime(t, "21:30:00", "08:00:00");
    expect(quiet("21:29")).toBe(false);
    expect(quiet("21:30")).toBe(true);
    expect(quiet("03:00")).toBe(true);
    expect(quiet("07:59")).toBe(true);
    expect(quiet("08:00")).toBe(false);
    expect(quiet("12:00")).toBe(false);
  });

  test("daytime quiet hours, and none at all", () => {
    expect(isQuietTime("13:00", "12:00", "14:00")).toBe(true);
    expect(isQuietTime("14:00", "12:00", "14:00")).toBe(false);
    expect(isQuietTime("03:00", "00:00", "00:00")).toBe(false);
  });
});
