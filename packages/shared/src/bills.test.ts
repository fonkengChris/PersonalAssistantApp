import { describe, expect, test } from "bun:test";
import {
  type BillSchedule,
  billIntervalMonths,
  changePhrase,
  collections,
  monthlyPence,
  nextCollectionDate,
  nominalDates,
  previousAmount,
  upcomingCollections,
} from "./bills";

/** England and Wales bank holidays, from the GOV.UK feed. */
const HOLIDAYS = new Set([
  "2026-01-01",
  "2026-04-03", // Good Friday
  "2026-04-06", // Easter Monday
  "2026-05-04",
  "2026-05-25",
  "2026-08-31",
  "2026-12-25",
  "2026-12-28", // Boxing Day (substitute)
  "2027-01-01",
  "2027-03-26",
  "2027-03-29",
  "2027-05-03",
  "2027-05-31",
  "2027-08-30",
  "2027-12-27", // Christmas (substitute)
  "2027-12-28", // Boxing Day (substitute)
  "2028-01-03", // New Year's Day (substitute)
]);

const monthly = (collectionDay: number, startsOn = "2026-01-01"): BillSchedule => ({
  frequency: "monthly",
  collectionDay,
  startsOn,
});

const next = (bill: BillSchedule, today: string) =>
  nextCollectionDate(bill, HOLIDAYS, today)?.dueOn ?? null;

describe("collection days 29-31 in shorter months (rule 2)", () => {
  test("the 31st falls on the last day of each month", () => {
    expect(nominalDates(monthly(31), "2026-01-01", "2026-06-30")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
  });

  test("February in a leap year has a 29th", () => {
    expect(nominalDates(monthly(31), "2028-02-01", "2028-02-29")).toEqual(["2028-02-29"]);
    expect(nominalDates(monthly(29), "2027-02-01", "2027-02-28")).toEqual(["2027-02-28"]);
    expect(nominalDates(monthly(30), "2028-02-01", "2028-02-29")).toEqual(["2028-02-29"]);
  });

  test("a clamped date that lands on a weekend moves into the next month", () => {
    // 28 Feb 2026 is a Saturday. (31 Jan 2026 is too: it moved to Mon 2 Feb.)
    expect(next(monthly(31), "2026-02-03")).toBe("2026-03-02");
  });

  test("the day clamps each month and doesn't drift down after February", () => {
    const dates = nominalDates(monthly(30, "2026-01-30"), "2026-02-01", "2026-03-31");
    expect(dates).toEqual(["2026-02-28", "2026-03-30"]);
  });
});

describe("weekends and bank holidays move to the next working day", () => {
  test("Saturday and Sunday move to Monday", () => {
    expect(next(monthly(14), "2026-03-01")).toBe("2026-03-16"); // Sat 14 Mar
    expect(next(monthly(15), "2026-03-01")).toBe("2026-03-16"); // Sun 15 Mar
  });

  test("Good Friday through Easter Monday", () => {
    expect(next(monthly(3), "2026-04-01")).toBe("2026-04-07");
  });

  test("Christmas, the Boxing Day substitute and a weekend", () => {
    expect(next(monthly(25), "2026-12-08")).toBe("2026-12-29"); // Fri 25 Dec 2026
    expect(next(monthly(25), "2027-12-01")).toBe("2027-12-29"); // Sat 25 Dec 2027
  });

  test("New Year's Day on a Saturday moves past its substitute Monday", () => {
    expect(next(monthly(1), "2027-12-30")).toBe("2028-01-04");
  });

  test("a collection on a working day stays put", () => {
    expect(next(monthly(8), "2026-12-01")).toBe("2026-12-08");
  });
});

describe("next collection", () => {
  test("a collection today counts as the next one", () => {
    expect(next(monthly(8), "2026-12-08")).toBe("2026-12-08");
    expect(next(monthly(7), "2026-12-08")).toBe("2027-01-07");
  });

  test("a weekend date just before today that moved onto today is still next", () => {
    // Sat 14 Mar 2026 is collected Mon 16 Mar.
    expect(nextCollectionDate(monthly(14), HOLIDAYS, "2026-03-16")).toEqual({
      nominalOn: "2026-03-14",
      dueOn: "2026-03-16",
    });
  });

  test("a bill starting in the future starts on its start date", () => {
    // Mon 28 Dec 2026 is the Boxing Day substitute.
    expect(next(monthly(28, "2026-12-28"), "2026-12-08")).toBe("2026-12-29");
    expect(nominalDates(monthly(28, "2026-12-28"), "2026-01-01", "2027-01-31")).toEqual([
      "2026-12-28",
      "2027-01-28",
    ]);
  });

  test("a paused bill has no next collection", () => {
    expect(nextCollectionDate({ ...monthly(8), active: false }, HOLIDAYS, "2026-12-01")).toBe(null);
  });
});

describe("quarterly, annual and custom bills keep to their anchor months", () => {
  test("quarterly from 20 January", () => {
    const water: BillSchedule = {
      frequency: "quarterly",
      collectionDay: 20,
      startsOn: "2026-01-20",
    };
    expect(nominalDates(water, "2026-12-08", "2027-12-31")).toEqual([
      "2027-01-20",
      "2027-04-20",
      "2027-07-20",
      "2027-10-20",
    ]);
  });

  test("annual from 9 March", () => {
    const insurance: BillSchedule = {
      frequency: "annual",
      collectionDay: 9,
      startsOn: "2026-03-09",
    };
    expect(next(insurance, "2026-12-08")).toBe("2027-03-09");
  });

  test("annual on 29 February falls on the 28th in other years", () => {
    const leap: BillSchedule = { frequency: "annual", collectionDay: 29, startsOn: "2028-02-29" };
    expect(nominalDates(leap, "2028-01-01", "2030-12-31")).toEqual([
      "2028-02-29",
      "2029-02-28",
      "2030-02-28",
    ]);
  });

  test("custom every 6 months", () => {
    const boiler: BillSchedule = {
      frequency: "custom",
      intervalMonths: 6,
      collectionDay: 5,
      startsOn: "2026-06-05",
    };
    // Sat 5 Dec 2026 moved to Mon 7 Dec, which is before today, so the next is June.
    expect(next(boiler, "2026-12-08")).toBe("2027-06-07"); // Sat 5 Jun 2027
  });

  test("a start date years ago still lands on the right months", () => {
    const old: BillSchedule = { frequency: "quarterly", collectionDay: 1, startsOn: "2019-02-01" };
    expect(nominalDates(old, "2026-12-08", "2027-06-30")).toEqual(["2027-02-01", "2027-05-01"]);
  });

  test("custom without an interval is an error", () => {
    expect(() => billIntervalMonths({ frequency: "custom", intervalMonths: null })).toThrow();
  });
});

describe("upcoming collections", () => {
  test("a monthly bill has 12 in the next year", () => {
    const rows = upcomingCollections(monthly(15), HOLIDAYS, "2026-12-08");
    expect(rows).toHaveLength(12);
    expect(rows[0]).toEqual({ nominalOn: "2026-12-15", dueOn: "2026-12-15" });
    expect(rows.at(-1)?.nominalOn).toBe("2027-11-15");
  });

  test("an annual bill always has one", () => {
    const rows = upcomingCollections(
      { frequency: "annual", collectionDay: 9, startsOn: "2026-03-09" },
      HOLIDAYS,
      "2026-12-08",
    );
    expect(rows).toEqual([{ nominalOn: "2027-03-09", dueOn: "2027-03-09" }]);
  });

  test("windows include the end date and exclude what's before the start", () => {
    expect(collections(monthly(10), HOLIDAYS, "2026-11-11", "2026-12-10")).toEqual([
      { nominalOn: "2026-12-10", dueOn: "2026-12-10" },
    ]);
  });
});

describe("changed amounts", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  test("flags a recent change with the amount before it", () => {
    const history = [
      { amountPence: 1299, changedAt: "2026-11-20T10:00:00Z" },
      { amountPence: 1099, changedAt: "2026-01-05T10:00:00Z" },
    ];
    expect(previousAmount(history, now)).toBe(1099);
    expect(changePhrase(1299, 1099)).toBe("up from £10.99");
    expect(changePhrase(900, 1099)).toBe("down from £10.99");
  });

  test("no flag for a new bill, an old change, or a change back to the same amount", () => {
    expect(
      previousAmount([{ amountPence: 1099, changedAt: "2026-12-01T00:00:00Z" }], now),
    ).toBeNull();
    expect(
      previousAmount(
        [
          { amountPence: 1299, changedAt: "2026-06-01T00:00:00Z" },
          { amountPence: 1099, changedAt: "2026-01-01T00:00:00Z" },
        ],
        now,
      ),
    ).toBeNull();
    expect(
      previousAmount(
        [
          { amountPence: 1099, changedAt: "2026-12-01T00:00:00Z" },
          { amountPence: 1099, changedAt: "2026-01-01T00:00:00Z" },
        ],
        now,
      ),
    ).toBeNull();
  });
});

describe("one-off payments", () => {
  const once = (startsOn: string): BillSchedule => ({
    frequency: "once",
    collectionDay: Number(startsOn.slice(8, 10)),
    startsOn,
  });

  test("collected once, on its date", () => {
    expect(upcomingCollections(once("2027-02-10"), HOLIDAYS, "2026-12-08")).toEqual([
      { nominalOn: "2027-02-10", dueOn: "2027-02-10" },
    ]);
  });

  test("moves off a bank holiday like any other", () => {
    expect(nextCollectionDate(once("2027-03-26"), HOLIDAYS, "2026-12-08")).toEqual({
      nominalOn: "2027-03-26",
      dueOn: "2027-03-30",
    });
  });

  test("nothing once it has gone", () => {
    expect(nextCollectionDate(once("2026-11-20"), HOLIDAYS, "2026-12-08")).toBeNull();
    expect(upcomingCollections(once("2026-11-20"), HOLIDAYS, "2026-12-08")).toEqual([]);
  });

  test("planned even beyond the 12-month horizon", () => {
    expect(upcomingCollections(once("2028-06-01"), HOLIDAYS, "2026-12-08")).toHaveLength(1);
    expect(nextCollectionDate(once("2028-06-01"), HOLIDAYS, "2026-12-08")?.dueOn).toBe(
      "2028-06-01",
    );
  });

  test("doesn't count towards the monthly figure", () => {
    expect(monthlyPence({ frequency: "once", amountPence: 50_000 })).toBe(0);
    expect(monthlyPence({ frequency: "annual", amountPence: 12_000 })).toBe(1_000);
  });
});
