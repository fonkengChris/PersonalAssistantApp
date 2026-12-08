import { describe, expect, test } from "bun:test";
import {
  type CapacityCircle,
  type CapacityPerson,
  capacityCheck,
  formatMinutes,
  slotsOverlap,
  type WeeklySlot,
  weekOccurrences,
} from "./capacity";
import { DEFAULT_CIRCLES } from "./defaults";

const LONDON = "Europe/London";
const FROM = "2026-12-07"; // a Monday

const circles: CapacityCircle[] = DEFAULT_CIRCLES.map((c) => ({
  id: c.name,
  name: c.name,
  closenessWeight: c.closenessWeight,
}));

function crowd(counts: Record<string, number>, extra: Partial<CapacityPerson> = {}) {
  const out: CapacityPerson[] = [];
  for (const c of DEFAULT_CIRCLES) {
    for (let i = 0; i < (counts[c.name] ?? 0); i++) {
      out.push({
        id: `${c.name}-${i}`,
        name: `${c.name} ${i}`,
        circleId: c.name,
        mode: c.defaultMode,
        rhythmDays: c.defaultRhythmDays,
        expectedCallMinutes: 15,
        timeZone: LONDON,
        acceptableStart: "09:00",
        acceptableEnd: "21:00",
        ...extra,
      });
    }
  }
  return out;
}

const evenings = (
  count: number,
  lengthMin = 60,
  modes: WeeklySlot["allowedModes"] = ["call", "text"],
) =>
  Array.from({ length: count }, (_, i) => ({
    weekday: i + 1,
    startTime: "19:00",
    lengthMin,
    allowedModes: modes,
  }));

const check = (people: CapacityPerson[], slots: WeeklySlot[]) =>
  capacityCheck({ people, circles, slots, userTimeZone: LONDON, from: FROM, targetMinutes: 240 });

describe("capacityCheck", () => {
  const people = crowd({ Inner: 6, Close: 15, Wider: 30, "Keep in touch": 24 });

  test("CLAUDE.md's 75 people at default rhythms need about 4 hours a week", () => {
    const got = check(people, evenings(5, 60));
    expect(got.requiredMinutes).toBeCloseTo(243.1, 1);
    expect(formatMinutes(got.requiredMinutes)).toBe("4 h 3 min");
    expect(got.availableMinutes).toBe(300);
    expect(got).toMatchObject({ fits: true, shortMinutes: 0, suggestions: [], hardToReach: [] });
  });

  test("a little short: the biggest fix first, plus adding time", () => {
    const got = check(people, evenings(4, 60));
    expect(got.fits).toBe(false);
    expect(got.shortMinutes).toBeCloseTo(3.1, 1);
    expect(got.suggestions.map((s) => [s.kind, Math.round(s.minutes), s.closesGap])).toEqual([
      ["switch_to_text", 90, true],
      ["add_time", 15, true],
    ]);
    expect(got.suggestions[0]?.text).toBe(
      "Keep in touch with the 15 people in Close by message instead of calls",
    );
  });

  test("well short: several fixes, and the closest circle is never asked to switch", () => {
    const got = check(people, evenings(1, 60));
    const kinds = got.suggestions.map((s) => s.text);
    expect(kinds).toHaveLength(4);
    expect(kinds.some((t) => t.includes("Inner") && t.includes("message"))).toBe(false);
    expect(kinds).toContain("Give Close a gentler rhythm, half as long again (e.g. every 21 days)");
    expect(got.suggestions.at(-1)).toMatchObject({ kind: "add_time", minutes: 195 });
  });

  test("text-only slots don't count towards calls", () => {
    const got = check(crowd({ Inner: 2 }), evenings(3, 60, ["text"]));
    expect(got.availableCallMinutes).toBe(0);
    expect(got.shortMinutes).toBe(30);
    expect(got.hardToReach.map((h) => h.reach)).toEqual(["text_only", "text_only"]);
  });

  test("people whose hours never meet your slots, or only too briefly for a call", () => {
    const sydney = crowd(
      { Close: 1 },
      { name: "Mia", timeZone: "Australia/Sydney", acceptableEnd: "17:30" },
    );
    const ny = crowd(
      { Inner: 1 },
      {
        name: "Sam",
        timeZone: "America/New_York",
        acceptableEnd: "14:20",
        expectedCallMinutes: 45,
      },
    );
    const textMode = crowd({ "Keep in touch": 1 }, { name: "Jo" });
    const got = check([...sydney, ...ny, ...textMode], evenings(7, 60));
    expect(got.hardToReach).toEqual([
      {
        personId: "Close-0",
        name: "Mia",
        reach: "never",
        theirHoursInYourTime: "22:00 to 06:30 (next day) your time",
      },
      {
        personId: "Inner-0",
        name: "Sam",
        reach: "text_only",
        theirHoursInYourTime: "14:00 to 19:20 your time",
      },
    ]);
  });

  test("a text-mode person with only call slots can't be reached", () => {
    const got = check(crowd({ "Keep in touch": 1 }), evenings(2, 30, ["call"]));
    expect(got.hardToReach.map((h) => h.reach)).toEqual(["never"]);
  });

  test("no slots yet: nothing is reported as hard to reach", () => {
    const got = check(people.slice(0, 3), []);
    expect(got.availableMinutes).toBe(0);
    expect(got.hardToReach).toEqual([]);
  });
});

test("formatMinutes", () => {
  expect(formatMinutes(45)).toBe("45 min");
  expect(formatMinutes(120)).toBe("2 h");
  expect(formatMinutes(245.4)).toBe("4 h 5 min");
});

test("slotsOverlap, including Sunday night into Monday", () => {
  const s = (weekday: number, startTime: string, lengthMin: number): WeeklySlot => ({
    weekday,
    startTime,
    lengthMin,
    allowedModes: ["call"],
  });
  expect(slotsOverlap(s(1, "19:00", 60), s(1, "19:30", 30))).toBe(true);
  expect(slotsOverlap(s(1, "19:00", 30), s(1, "19:30", 30))).toBe(false);
  expect(slotsOverlap(s(1, "19:00", 30), s(2, "19:00", 30))).toBe(false);
  expect(slotsOverlap(s(7, "23:30", 60), s(1, "00:00", 15))).toBe(true);
});

test("weekOccurrences places each active slot on its date in the coming week", () => {
  const got = weekOccurrences(
    [
      { weekday: 3, startTime: "19:00", lengthMin: 30, allowedModes: ["call"] },
      { weekday: 1, startTime: "19:00", lengthMin: 30, allowedModes: ["call"], active: false },
      { weekday: 2, startTime: "19:00", lengthMin: 30, allowedModes: ["call"] },
    ],
    "2026-12-09", // a Wednesday
  );
  expect(got.map((o) => o.occursOn)).toEqual(["2026-12-09", "2026-12-15"]);
});

test("slot schemas", async () => {
  const { SlotCreateSchema, SlotUpdateSchema } = await import("./schemas");
  const slot = { weekday: 2, startTime: "19:00", lengthMin: 45, allowedModes: ["call", "text"] };
  expect(SlotCreateSchema.safeParse(slot).success).toBe(true);
  expect(SlotCreateSchema.safeParse({ ...slot, allowedModes: [] }).success).toBe(false);
  expect(SlotCreateSchema.safeParse({ ...slot, allowedModes: ["call", "call"] }).success).toBe(
    false,
  );
  expect(SlotCreateSchema.safeParse({ ...slot, weekday: 8 }).success).toBe(false);
  expect(SlotUpdateSchema.safeParse({}).success).toBe(false);
  expect(SlotUpdateSchema.safeParse({ active: false }).success).toBe(true);
});
