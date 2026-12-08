import { describe, expect, test } from "bun:test";
import { addDays } from "./dates";
import {
  type Candidate,
  daysUntilAnnual,
  dueRatio,
  dueStatus,
  fillSlot,
  followUpDue,
  needsTextInstead,
  noAnswerRetryDue,
  overlapShare,
  overlapWithHours,
  type PlannerPerson,
  ratioReachedAt,
  type SlotOccurrence,
  scoreCandidates,
  slotWindow,
} from "./planner";
import type { Interval } from "./zones";

const DAY = 86_400_000;
const LONDON = "Europe/London";
const NOW = new Date("2026-12-08T12:00:00Z"); // a Tuesday
const TODAY = "2026-12-08";
const iso = (d: Date) => d.toISOString().slice(0, 16);
const mins = (i: Interval | null) => (i ? (i.end.getTime() - i.start.getTime()) / 60_000 : 0);

/** Someone whose ratio is `ratio` at NOW. */
function person(id: string, ratio: number, extra: Partial<PlannerPerson> = {}): PlannerPerson {
  const rhythmDays = extra.rhythmDays ?? 10;
  return {
    id,
    mode: "call",
    closenessWeight: 1,
    expectedCallMinutes: 15,
    timeZone: LONDON,
    acceptableStart: "09:00",
    acceptableEnd: "21:00",
    ...extra,
    rhythmDays,
    clockStartedAt: new Date(NOW.getTime() - ratio * rhythmDays * DAY),
  };
}

describe("due ratio and status", () => {
  test("ratio is elapsed over rhythm, and never negative", () => {
    expect(dueRatio(new Date(NOW.getTime() - 7 * DAY), 14, NOW)).toBeCloseTo(0.5);
    // A seed in the future (or a clock just reset) reads as 0.
    expect(dueRatio(new Date(NOW.getTime() + DAY), 14, NOW)).toBe(0);
  });

  test("thresholds: under 0.8, 0.8-1.0, over 1.0, over 1.5", () => {
    expect(dueStatus(0)).toBe("not_due");
    expect(dueStatus(0.79)).toBe("not_due");
    expect(dueStatus(0.8)).toBe("due");
    expect(dueStatus(1.0)).toBe("due");
    expect(dueStatus(1.01)).toBe("overdue");
    expect(dueStatus(1.5)).toBe("overdue");
    expect(dueStatus(1.51)).toBe("drifting");
  });

  test("ratioReachedAt is when a ratio is hit", () => {
    const start = new Date("2026-12-01T00:00Z");
    expect(iso(ratioReachedAt(start, 14, 1))).toBe("2026-12-15T00:00");
  });
});

describe("slots across clock changes", () => {
  const slot = (occursOn: string, startTime: string, lengthMin = 60): SlotOccurrence => ({
    occursOn,
    startTime,
    lengthMin,
    allowedModes: ["call", "text"],
  });

  test("UK: the same 18:00 slot is 18:00 UTC in winter and 17:00 UTC in summer", () => {
    expect(iso(slotWindow(slot("2026-03-28", "18:00"), LONDON).start)).toBe("2026-03-28T18:00");
    expect(iso(slotWindow(slot("2026-03-30", "18:00"), LONDON).start)).toBe("2026-03-30T17:00");
  });

  test("UK: a slot over the clock change lasts its real minutes", () => {
    const w = slotWindow(slot("2026-03-29", "00:30", 120), LONDON);
    expect([iso(w.start), iso(w.end)]).toEqual(["2026-03-29T00:30", "2026-03-29T02:30"]);
  });

  test("US: New York changes three weeks before London, so the overlap moves", () => {
    const ny = { timeZone: "America/New_York", acceptableStart: "09:00", acceptableEnd: "13:30" };
    const at = (d: string) => overlapWithHours(slotWindow(slot(d, "18:00"), LONDON), ny);
    expect(mins(at("2026-03-03"))).toBe(30); // 13:00 EST: 30 minutes before 13:30
    expect(at("2026-03-10")).toBeNull(); // 14:00 EDT while London is still on GMT
    expect(mins(at("2026-03-31"))).toBe(30); // both changed: 13:00 EDT again
  });

  test("Australia: Sydney's autumn change opens a Saturday-morning window", () => {
    const sydney = {
      timeZone: "Australia/Sydney",
      acceptableStart: "09:00",
      acceptableEnd: "17:30",
    };
    const at = (d: string) => overlapWithHours(slotWindow(slot(d, "08:00"), LONDON), sydney);
    expect(at("2026-03-28")).toBeNull(); // 19:00 AEDT
    expect(at("2026-04-04")).toBeNull(); // London BST, Sydney still AEDT: 18:00
    expect(mins(at("2026-04-11"))).toBe(30); // Sydney AEST: 17:00-18:00
    expect(at("2026-10-10")).toBeNull(); // Sydney AEDT again: 18:00
  });

  test("a late London slot meets a Sydney morning on their next day", () => {
    const sydney = {
      timeZone: "Australia/Sydney",
      acceptableStart: "09:00",
      acceptableEnd: "17:30",
    };
    const w = slotWindow(slot("2026-04-12", "23:00", 90), LONDON);
    const o = overlapWithHours(w, sydney);
    expect(o && [iso(o.start), mins(o)]).toEqual(["2026-04-12T23:00", 30]);
  });

  test("overlapShare is the share of slots that meet their hours", () => {
    const ny = { timeZone: "America/New_York", acceptableStart: "09:00", acceptableEnd: "13:30" };
    const windows = ["2026-03-03", "2026-03-10", "2026-03-17", "2026-03-24"].map((d) =>
      slotWindow(slot(d, "18:00"), LONDON),
    );
    expect(overlapShare(windows, ny)).toBe(0.25);
    expect(overlapShare([], ny)).toBe(0);
  });
});

describe("daysUntilAnnual", () => {
  test("counts to this year's date, or next year's once it's passed", () => {
    expect(daysUntilAnnual(12, 8, TODAY)).toBe(0);
    expect(daysUntilAnnual(12, 10, TODAY)).toBe(2);
    expect(daysUntilAnnual(1, 2, TODAY)).toBe(25);
    expect(daysUntilAnnual(12, 1, TODAY)).toBe(358);
  });

  test("29 February is marked on the 28th in other years", () => {
    expect(daysUntilAnnual(2, 29, "2027-02-26")).toBe(2);
    expect(daysUntilAnnual(2, 29, "2028-02-28")).toBe(1);
  });
});

describe("scoreCandidates", () => {
  const people = [
    person("a-due", 1.0, { closenessWeight: 1.5 }),
    person("b-birthday", 0.5, { closenessWeight: 1.25, birthMonth: 12, birthDay: 10 }),
    person("c-nearly", 0.7),
    person("d-not-due", 0.5),
    person("e-rare", 0.9, { overlapShare: 0 }),
    person("f-rare-not-due", 0.2, { overlapShare: 0 }),
    person("g-missed-call", 0, { missedCall: true }),
    person("h-anniversary", 0.1, { anniversaryMonth: 12, anniversaryDay: 11 }),
  ];

  test("ratio x closeness + boosts, due or boosted people only, best first", () => {
    const got = scoreCandidates(people, NOW, TODAY);
    expect(got.map((c) => [c.person.id, Math.round(c.score * 1000) / 1000])).toEqual([
      ["a-due", 1.5],
      ["e-rare", 1.2],
      ["b-birthday", 1.125],
      ["h-anniversary", 0.6],
      ["g-missed-call", 0.4],
    ]);
    expect(got[0]?.status).toBe("due");
    expect(got.every((c) => !c.bonus)).toBe(true);
  });

  test("with bonus on, people from 0.6 come along, marked bonus", () => {
    const got = scoreCandidates(people, NOW, TODAY, { includeBonus: true });
    const c = got.find((x) => x.person.id === "c-nearly");
    expect(c).toMatchObject({ bonus: true, status: "not_due" });
    expect(got.some((x) => x.person.id === "d-not-due")).toBe(false);
  });

  test("follow-ups and no-answer retries boost; ties go to the longer wait", () => {
    const got = scoreCandidates(
      [
        person("x", 0.2, { followUpFrom: TODAY, closenessWeight: 0.5 }),
        person("y", 0, { noAnswerOn: addDays(TODAY, -1) }),
        person("z2", 0.9),
        person("z1", 0.9),
      ],
      NOW,
      TODAY,
    );
    expect(got.map((c) => c.person.id)).toEqual(["z1", "z2", "x", "y"]);
    expect(got[2]?.score).toBeCloseTo(0.4);
  });

  test("a follow-up boosts from its date on, not before", () => {
    expect(followUpDue("2026-12-15", "2026-12-14")).toBe(false);
    expect(followUpDue("2026-12-15", "2026-12-15")).toBe(true);
    expect(followUpDue(null, TODAY)).toBe(false);
    const [c] = scoreCandidates([person("f", 0.1, { followUpFrom: "2026-12-20" })], NOW, TODAY);
    expect(c).toBeUndefined();
  });

  test("a no-answer call is retried from the next day, for up to a week", () => {
    expect(noAnswerRetryDue(TODAY, TODAY)).toBe(false);
    expect(noAnswerRetryDue(TODAY, addDays(TODAY, 1))).toBe(true);
    expect(noAnswerRetryDue(TODAY, addDays(TODAY, 7))).toBe(true);
    expect(noAnswerRetryDue(TODAY, addDays(TODAY, 8))).toBe(false);
    expect(noAnswerRetryDue(null, TODAY)).toBe(false);
  });

  test("people with no history start from their staggered seed", () => {
    const fresh = { ...person("new", 0), clockStartedAt: new Date(NOW.getTime() + DAY) };
    expect(scoreCandidates([fresh], NOW, TODAY)).toEqual([]);
  });
});

describe("fillSlot", () => {
  const evening: SlotOccurrence = {
    occursOn: TODAY,
    startTime: "19:00",
    lengthMin: 30,
    allowedModes: ["call", "text"],
  };
  const window = slotWindow(evening, LONDON);
  const cands = (list: PlannerPerson[], bonus = false): Candidate[] =>
    scoreCandidates(list, NOW, TODAY, { includeBonus: bonus });

  test("fits the best mix of calls and texts into the minutes", () => {
    const list = [
      person("a", 1.4, { expectedCallMinutes: 20 }),
      person("b", 1.3, { expectedCallMinutes: 15 }),
      person("c", 1.2, { mode: "text" }),
      person("d", 1.1),
      person("e", 0.7, { mode: "text" }),
    ];
    const got = fillSlot(evening, window, cands(list, true), { textInstead: (id) => id === "d" });
    expect(got.items.map((i) => [i.personId, i.mode, i.minutes, i.textInstead])).toEqual([
      ["a", "call", 20, false],
      ["c", "text", 3, false],
      ["d", "text", 3, true], // its 15-minute call won't fit, so a text instead
    ]);
    expect(got.notFitted).toEqual(["b"]); // a 15-minute call doesn't fit the 10 left
    expect(got.bonus.map((i) => i.personId)).toEqual(["e"]);
    expect([got.usedMinutes, got.leftMinutes]).toEqual([26, 4]);
  });

  test("a slot too short for any call still takes texts", () => {
    const short = { ...evening, lengthMin: 10 };
    const got = fillSlot(
      short,
      slotWindow(short, LONDON),
      cands([person("a", 1), person("t", 1, { mode: "text" })]),
    );
    expect(got.items.map((i) => i.personId)).toEqual(["t"]);
    expect(got.notFitted).toEqual(["a"]);
  });

  test("slot modes are respected: no texts in a call-only slot, no calls in a text-only one", () => {
    const list = [person("a", 1), person("t", 1, { mode: "text" })];
    const callOnly = { ...evening, allowedModes: ["call"] as const };
    expect(fillSlot(callOnly, window, cands(list)).items.map((i) => i.personId)).toEqual(["a"]);
    const textOnly = { ...evening, allowedModes: ["text"] as const };
    const got = fillSlot(textOnly, window, cands(list), { textInstead: () => true });
    // Equal scores: by id.
    expect(got.items.map((i) => [i.personId, i.mode])).toEqual([
      ["a", "text"],
      ["t", "text"],
    ]);
  });

  test("people outside their good hours are left for another slot", () => {
    const sleeping = person("s", 1.2, { timeZone: "Australia/Sydney" }); // 06:00 there
    const got = fillSlot(evening, window, cands([sleeping]), { textInstead: () => true });
    expect(got.items).toEqual([]);
    expect(got.notFitted).toEqual(["s"]);
  });

  test("an overlap shorter than their usual call offers a text only when needed", () => {
    // 19:00-19:30 London is 14:00-14:30 in New York; their hours end at 14:20.
    const ny = person("n", 1, {
      timeZone: "America/New_York",
      acceptableEnd: "14:20",
      expectedCallMinutes: 30,
    });
    expect(fillSlot(evening, window, cands([ny])).items).toEqual([]);
    const got = fillSlot(evening, window, cands([ny]), { textInstead: () => true });
    expect(got.items[0]).toMatchObject({ mode: "text", textInstead: true });
    expect(mins(got.items[0]?.window ?? null)).toBe(20);
  });
});

describe("needsTextInstead", () => {
  const w = (start: string, minutes: number, modes: ("call" | "text")[] = ["call", "text"]) => ({
    window: { start: new Date(start), end: new Date(new Date(start).getTime() + minutes * 60_000) },
    allowedModes: modes,
  });
  // Ratio 0.9 on a 10-day rhythm: overdue in one day (Wed 9 Dec, 12:00 UTC).
  const p = person("p", 0.9);

  test("no if a call slot within their hours comes before they're overdue", () => {
    expect(needsTextInstead(p, [w("2026-12-08T19:00Z", 30)], NOW)).toBe(false);
  });

  test("yes if the only call slots are after, too short, text-only or past", () => {
    expect(
      needsTextInstead(
        p,
        [
          w("2026-12-10T19:00Z", 30), // after they're overdue
          w("2026-12-08T19:00Z", 10), // too short for 15 minutes
          w("2026-12-08T20:00Z", 30, ["text"]), // texts only
          w("2026-12-08T09:00Z", 30), // already over
          w("2026-12-08T23:00Z", 30), // outside their hours
        ],
        NOW,
      ),
    ).toBe(true);
  });

  test("text-mode people never need it", () => {
    expect(needsTextInstead(person("t", 0.9, { mode: "text" }), [], NOW)).toBe(false);
  });
});
