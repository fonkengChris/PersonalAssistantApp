import { describe, expect, test } from "bun:test";
import { fromLocal, intersect, toLocal, withinDailyHours, zoneOffsetMs } from "./zones";

const iso = (d: Date) => d.toISOString().slice(0, 16);

describe("fromLocal / toLocal", () => {
  test("UK: GMT before 29 March 2026, BST after", () => {
    expect(iso(fromLocal("2026-03-28", "09:00", "Europe/London"))).toBe("2026-03-28T09:00");
    expect(iso(fromLocal("2026-03-30", "09:00", "Europe/London"))).toBe("2026-03-30T08:00");
    expect(toLocal(new Date("2026-03-30T08:00Z"), "Europe/London")).toEqual({
      date: "2026-03-30",
      time: "09:00",
    });
  });

  test("a time skipped by the clocks going forward moves forward by the gap", () => {
    // 01:30 doesn't exist in London on 29 March 2026: it becomes 02:30 BST.
    expect(iso(fromLocal("2026-03-29", "01:30", "Europe/London"))).toBe("2026-03-29T01:30");
    // 02:30 doesn't exist in New York on 8 March 2026: 03:30 EDT.
    expect(iso(fromLocal("2026-03-08", "02:30", "America/New_York"))).toBe("2026-03-08T07:30");
  });

  test("a time that happens twice when the clocks go back gives the first", () => {
    // 01:30 BST on 25 October 2026, not 01:30 GMT an hour later.
    expect(iso(fromLocal("2026-10-25", "01:30", "Europe/London"))).toBe("2026-10-25T00:30");
    // 02:30 AEDT in Sydney on 5 April 2026, not 02:30 AEST.
    expect(iso(fromLocal("2026-04-05", "02:30", "Australia/Sydney"))).toBe("2026-04-04T15:30");
  });

  test("offsets follow the season, south of the equator too", () => {
    const h = (ms: number) => ms / 3_600_000;
    expect(h(zoneOffsetMs(new Date("2026-01-15T12:00Z"), "Australia/Sydney"))).toBe(11);
    expect(h(zoneOffsetMs(new Date("2026-07-15T12:00Z"), "Australia/Sydney"))).toBe(10);
    expect(h(zoneOffsetMs(new Date("2026-07-15T12:00Z"), "America/New_York"))).toBe(-4);
    expect(h(zoneOffsetMs(new Date("2026-07-15T12:00Z"), "Asia/Kolkata"))).toBe(5.5);
  });
});

test("intersect gives the shared part or null", () => {
  const a = { start: new Date("2026-01-01T10:00Z"), end: new Date("2026-01-01T12:00Z") };
  const b = { start: new Date("2026-01-01T11:00Z"), end: new Date("2026-01-01T13:00Z") };
  expect(intersect(a, b)).toEqual({ start: b.start, end: a.end });
  expect(intersect(a, { start: a.end, end: b.end })).toBeNull();
});

test("withinDailyHours finds the hours on the person's next local day", () => {
  // 22:00-23:30 UTC on Sun 12 Apr 2026 is Mon 08:00-09:30 in Sydney (AEST).
  const window = { start: new Date("2026-04-12T22:00Z"), end: new Date("2026-04-12T23:30Z") };
  const parts = withinDailyHours(window, "09:00", "17:30", "Australia/Sydney");
  expect(parts.map((p) => [iso(p.start), iso(p.end)])).toEqual([
    ["2026-04-12T23:00", "2026-04-12T23:30"],
  ]);
});
