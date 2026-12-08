import { describe, expect, test } from "bun:test";
import {
  formatPhone,
  isAbroadNumber,
  isTimeZone,
  normalisePhone,
  phoneCountry,
  staggeredClockStarts,
} from "./people";
import {
  PeopleImportSchema,
  PersonCreateSchema,
  PersonUpdateSchema,
  personProblem,
} from "./schemas";

const DAY = 86_400_000;
const NOW = new Date("2026-12-08T12:00:00Z");

describe("normalisePhone", () => {
  test("UK numbers typed the usual ways all become E.164", () => {
    for (const s of [
      "07700 900123",
      "07700900123",
      "+44 7700 900123",
      "0044 7700 900123",
      "(07700) 900-123",
    ]) {
      expect(normalisePhone(s)).toBe("+447700900123");
    }
  });

  test("numbers with a country code keep it", () => {
    expect(normalisePhone("+233 24 123 4567")).toBe("+233241234567");
    expect(normalisePhone("+1 (415) 555-2671")).toBe("+14155552671");
    expect(normalisePhone("00 61 412 345 678")).toBe("+61412345678");
  });

  test("a different default country reads local numbers as that country's", () => {
    expect(normalisePhone("024 123 4567", "GH")).toBe("+233241234567");
  });

  test("rubbish and empty input give null", () => {
    expect(normalisePhone("")).toBeNull();
    expect(normalisePhone("   ")).toBeNull();
    expect(normalisePhone("hello")).toBeNull();
    expect(normalisePhone("12")).toBeNull();
  });

  test("phoneCountry tells where a number is from", () => {
    expect(phoneCountry("+233241234567")).toBe("GH");
    expect(phoneCountry("+447400123456")).toBe("GB");
    expect(isAbroadNumber("+233241234567")).toBe(true);
    expect(isAbroadNumber("+447911123456")).toBe(false); // Guernsey shares +44
    expect(isAbroadNumber("+447700900123")).toBe(false);
    expect(formatPhone("+233241234567")).toBe("+233 24 123 4567");
  });
});

test("isTimeZone accepts IANA zones only", () => {
  expect(isTimeZone("Africa/Accra")).toBe(true);
  expect(isTimeZone("America/New_York")).toBe(true);
  expect(isTimeZone("UTC")).toBe(true);
  expect(isTimeZone("Mars/Olympus")).toBe(false);
  expect(isTimeZone("GMT+1")).toBe(false);
  expect(isTimeZone("")).toBe(false);
});

describe("staggeredClockStarts", () => {
  /** Days until due for each seed, given the rhythm. */
  const dueIn = (starts: Date[], rhythm: number) =>
    starts.map((s) => Math.round(((s.getTime() + rhythm * DAY - NOW.getTime()) / DAY) * 100) / 100);

  test("one new person is due halfway through their rhythm", () => {
    expect(dueIn(staggeredClockStarts([14], [], NOW), 14)).toEqual([7]);
  });

  test("a batch spreads evenly, nobody overdue and no two due together", () => {
    const starts = staggeredClockStarts([14, 14, 14, 14], [], NOW);
    expect(dueIn(starts, 14)).toEqual([7, 3.5, 10.5, 1.75]);
    for (const s of starts) expect(s.getTime()).toBeLessThan(NOW.getTime());
  });

  test("new people fill the gaps left by existing people with the same rhythm", () => {
    const existing = [
      // due in 2 days, and in 6 days
      { rhythmDays: 8, clockStartedAt: new Date(NOW.getTime() - 6 * DAY) },
      { rhythmDays: 8, clockStartedAt: new Date(NOW.getTime() - 2 * DAY) },
      // other rhythms and overdue people don't block the 8-day line's middle
      { rhythmDays: 90, clockStartedAt: new Date(NOW.getTime() - 45 * DAY) },
      { rhythmDays: 8, clockStartedAt: new Date(NOW.getTime() - 20 * DAY) },
    ];
    expect(dueIn(staggeredClockStarts([8], existing, NOW), 8)).toEqual([4]);
    // The 90-day line has someone due in 45 days, so a newcomer goes at 22.5 days.
    expect(dueIn(staggeredClockStarts([90], existing, NOW), 90)).toEqual([22.5]);
  });

  test("different rhythms in one batch are placed independently", () => {
    const starts = staggeredClockStarts([7, 90, 7], [], NOW);
    expect(dueIn([starts[0] as Date, starts[2] as Date], 7)).toEqual([3.5, 1.75]);
    expect(dueIn([starts[1] as Date], 90)).toEqual([45]);
  });
});

describe("person schemas", () => {
  const circleId = "6f1c5e5e-8d0b-4f7e-9a59-2f0a6a3b1c11";

  test("create normalises phone numbers and needs only name and circle", () => {
    const p = PersonCreateSchema.parse({
      name: "Ama",
      circleId,
      phone: "07700 900123",
      whatsapp: "",
    });
    expect(p).toEqual({ name: "Ama", circleId, phone: "+447700900123", whatsapp: null });
  });

  test("bad phone, time zone, hours or dates are refused", () => {
    expect(PersonCreateSchema.safeParse({ name: "A", circleId, phone: "abc" }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ name: "A", circleId, timeZone: "Nowhere" }).success).toBe(
      false,
    );
    expect(
      PersonCreateSchema.safeParse({
        name: "A",
        circleId,
        acceptableStart: "21:00",
        acceptableEnd: "09:00",
      }).success,
    ).toBe(false);
    expect(
      PersonCreateSchema.safeParse({ name: "A", circleId, birthMonth: 2, birthDay: 30 }).success,
    ).toBe(false);
    expect(PersonCreateSchema.safeParse({ name: "A", circleId, birthMonth: 2 }).success).toBe(
      false,
    );
    expect(PersonCreateSchema.safeParse({ name: "A", circleId, userId: "x" }).success).toBe(false);
  });

  test("29 February is fine without a year, and only in leap years with one", () => {
    expect(personProblem({ birthMonth: 2, birthDay: 29 })).toBeNull();
    expect(personProblem({ birthMonth: 2, birthDay: 29, birthYear: 1988 })).toBeNull();
    expect(personProblem({ birthMonth: 2, birthDay: 29, birthYear: 1987 })).not.toBeNull();
  });

  test("a PATCH that leaves the phone out doesn't clear it", () => {
    expect(PersonUpdateSchema.parse({ name: "Ama" })).toEqual({ name: "Ama" });
    expect(PersonUpdateSchema.parse({ phone: null })).toEqual({ phone: null });
    expect(PersonUpdateSchema.parse({ acceptableStart: "08:30:00" })).toEqual({
      acceptableStart: "08:30",
    });
  });

  test("import accepts picked contacts, with or without numbers", () => {
    const parsed = PeopleImportSchema.parse({
      circleId,
      people: [
        { name: "Kofi", phone: "+233 24 123 4567", whatsapp: "+233 24 123 4567" },
        { name: "Jo" },
      ],
    });
    expect(parsed.people as unknown[]).toEqual([
      { name: "Kofi", phone: "+233241234567", whatsapp: "+233241234567" },
      { name: "Jo" },
    ]);
  });
});
