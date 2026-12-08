/**
 * Capacity check (Stage 12): how many minutes a week everyone's rhythms ask for, against the
 * weekly time you've given. If it doesn't fit, say by how much and suggest fixes; never let
 * the plan silently fall behind.
 */

import { addDays, type IsoDate, isoWeekday } from "./dates";
import type { ContactMode } from "./defaults";
import { overlapWithHours, PLANNER, slotWindow } from "./planner";
import { fromLocal, minutesOf, toLocal } from "./zones";

const WEEK_MIN = 7 * 1440;

export type CapacityPerson = {
  id: string;
  name: string;
  circleId: string;
  mode: ContactMode;
  rhythmDays: number;
  expectedCallMinutes: number;
  timeZone: string;
  acceptableStart: string;
  acceptableEnd: string;
};

export type CapacityCircle = { id: string; name: string; closenessWeight: number };

export type WeeklySlot = {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  weekday: number;
  /** "HH:MM" in the user's time zone. */
  startTime: string;
  lengthMin: number;
  allowedModes: readonly ContactMode[];
  active?: boolean;
};

/** Minutes one contact with this person takes. */
export const contactMinutes = (p: Pick<CapacityPerson, "mode" | "expectedCallMinutes">) =>
  p.mode === "call" ? p.expectedCallMinutes : PLANNER.textMinutes;

/** Minutes a week someone's rhythm asks for: (7 / rhythm) contacts of their usual length. */
export const weeklyMinutes = (
  p: Pick<CapacityPerson, "mode" | "expectedCallMinutes" | "rhythmDays">,
) => (7 / p.rhythmDays) * contactMinutes(p);

/** "4 h 5 min", "45 min", "2 h". */
export function formatMinutes(total: number): string {
  const m = Math.round(total);
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
}

/** Start and end of a weekly slot in minutes from Monday 00:00 (end may pass the week's end). */
function weekRange(s: WeeklySlot): [number, number] {
  const [hh = 0, mm = 0] = s.startTime.split(":").map(Number);
  const start = (s.weekday - 1) * 1440 + hh * 60 + mm;
  return [start, start + s.lengthMin];
}

/** Whether two weekly slots share any time, including a Sunday-night slot running into Monday. */
export function slotsOverlap(a: WeeklySlot, b: WeeklySlot): boolean {
  const [a1, a2] = weekRange(a);
  const [b1, b2] = weekRange(b);
  return [-WEEK_MIN, 0, WEEK_MIN].some((shift) => a1 < b2 + shift && b1 + shift < a2);
}

/** The dates of each weekday in the 7 days from `from`, so slots can be placed in real time. */
export function weekOccurrences(slots: readonly WeeklySlot[], from: IsoDate) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return slots
    .filter((s) => s.active !== false)
    .map((s) => ({
      slot: s,
      occursOn: days.find((d) => isoWeekday(d) === s.weekday) ?? from,
    }));
}

export type Reach =
  /** A call fits at least one slot within their hours. */
  | "ok"
  /** Some slot meets their hours, but none long enough for their call: texts instead. */
  | "text_only"
  /** None of your slots meet their good hours. */
  | "never";

export type Suggestion = {
  kind: "switch_to_text" | "lengthen_rhythm" | "add_time";
  text: string;
  /** Minutes a week it would free up (or add, for add_time). */
  minutes: number;
  /** On its own, enough to make everything fit. */
  closesGap: boolean;
};

export type Capacity = {
  requiredMinutes: number;
  requiredCallMinutes: number;
  availableMinutes: number;
  /** Minutes in slots that allow calls. */
  availableCallMinutes: number;
  targetMinutes: number;
  /** How far short you are: the larger of the overall and the calls-only shortfall. 0 = fits. */
  shortMinutes: number;
  fits: boolean;
  /** People some or all of whose contact can't be planned in your slots. */
  hardToReach: {
    personId: string;
    name: string;
    reach: Exclude<Reach, "ok">;
    theirHoursInYourTime: string;
  }[];
  suggestions: Suggestion[];
};

export function capacityCheck(input: {
  people: readonly CapacityPerson[];
  circles: readonly CapacityCircle[];
  slots: readonly WeeklySlot[];
  userTimeZone: string;
  /** First day of the week to test reachability against (usually today). */
  from: IsoDate;
  targetMinutes: number;
}): Capacity {
  const { people, circles, userTimeZone, from, targetMinutes } = input;
  const slots = input.slots.filter((s) => s.active !== false);

  const requiredMinutes = sum(people.map(weeklyMinutes));
  const requiredCallMinutes = sum(people.filter((p) => p.mode === "call").map(weeklyMinutes));
  const availableMinutes = sum(slots.map((s) => s.lengthMin));
  const availableCallMinutes = sum(
    slots.filter((s) => s.allowedModes.includes("call")).map((s) => s.lengthMin),
  );
  const shortMinutes = Math.max(
    0,
    requiredMinutes - availableMinutes,
    requiredCallMinutes - availableCallMinutes,
  );

  // Who can be reached in a real week of your slots.
  const windows = weekOccurrences(slots, from).map(({ slot, occursOn }) => ({
    slot,
    window: slotWindow({ ...slot, occursOn }, userTimeZone),
  }));
  const hardToReach: Capacity["hardToReach"] = [];
  for (const p of people) {
    const reach = reachOf(p, windows);
    if (reach === "ok" || slots.length === 0) continue;
    hardToReach.push({
      personId: p.id,
      name: p.name,
      reach,
      theirHoursInYourTime: hoursInYourTime(p, userTimeZone, from),
    });
  }

  const suggestions = shortMinutes > 0 ? suggest(people, circles, shortMinutes) : [];
  return {
    requiredMinutes,
    requiredCallMinutes,
    availableMinutes,
    availableCallMinutes,
    targetMinutes,
    shortMinutes,
    fits: shortMinutes === 0,
    hardToReach,
    suggestions,
  };
}

function reachOf(
  p: CapacityPerson,
  windows: { slot: WeeklySlot; window: { start: Date; end: Date } }[],
): Reach {
  let textable = false;
  for (const { slot, window } of windows) {
    const overlap = overlapWithHours(window, p);
    if (!overlap) continue;
    if (p.mode === "text") {
      if (slot.allowedModes.includes("text")) return "ok";
      continue;
    }
    if (slot.allowedModes.includes("call") && minutesOf(overlap) >= p.expectedCallMinutes) {
      return "ok";
    }
    if (slot.allowedModes.includes("text")) textable = true;
  }
  return textable ? "text_only" : "never";
}

/** Their good hours shown in your time, e.g. "08:00 to 20:00 your time" ("next day" if it wraps). */
function hoursInYourTime(p: CapacityPerson, userTimeZone: string, on: IsoDate): string {
  const start = toLocal(fromLocal(on, p.acceptableStart.slice(0, 5), p.timeZone), userTimeZone);
  const end = toLocal(fromLocal(on, p.acceptableEnd.slice(0, 5), p.timeZone), userTimeZone);
  const wraps = end.date !== start.date ? " (next day)" : "";
  return `${start.time} to ${end.time}${wraps} your time`;
}

/**
 * Fixes, biggest first, until together they'd close the gap: switch a lower circle's
 * call-mode people to messages, give a circle a longer rhythm (x 1.5), or add time.
 */
function suggest(
  people: readonly CapacityPerson[],
  circles: readonly CapacityCircle[],
  short: number,
): Suggestion[] {
  const out: Suggestion[] = [];
  const closest = Math.max(...circles.map((c) => c.closenessWeight));
  const plural = (n: number) => (n === 1 ? "1 person" : `${n} people`);

  for (const c of circles) {
    const members = people.filter((p) => p.circleId === c.id);
    const callers = members.filter((p) => p.mode === "call");
    // Your closest circle is never asked to switch to messages.
    if (callers.length > 0 && c.closenessWeight < closest) {
      const saves = sum(
        callers.map((p) => (7 / p.rhythmDays) * (p.expectedCallMinutes - PLANNER.textMinutes)),
      );
      if (saves >= 1) {
        out.push({
          kind: "switch_to_text",
          text: `Keep in touch with the ${plural(callers.length)} in ${c.name} by message instead of calls`,
          minutes: saves,
          closesGap: saves >= short,
        });
      }
    }
    if (members.length > 0) {
      const saves = sum(
        members.map(
          (p) =>
            weeklyMinutes(p) - weeklyMinutes({ ...p, rhythmDays: Math.round(p.rhythmDays * 1.5) }),
        ),
      );
      if (saves >= 1) {
        out.push({
          kind: "lengthen_rhythm",
          text: `Give ${c.name} a gentler rhythm, half as long again (e.g. every ${Math.round(typicalRhythm(members) * 1.5)} days)`,
          minutes: saves,
          closesGap: saves >= short,
        });
      }
    }
  }
  out.sort((a, b) => b.minutes - a.minutes);

  // Keep the biggest few: enough to close the gap, at most three.
  const picked: Suggestion[] = [];
  let covered = 0;
  for (const s of out) {
    if (picked.length >= 3 || covered >= short) break;
    picked.push(s);
    covered += s.minutes;
  }
  const add = Math.ceil(short / 15) * 15;
  picked.push({
    kind: "add_time",
    text: `Add about ${formatMinutes(add)} a week to your slots`,
    minutes: add,
    closesGap: true,
  });
  return picked;
}

/** The most common rhythm among some people. */
function typicalRhythm(members: readonly CapacityPerson[]): number {
  const counts = new Map<number, number>();
  for (const p of members) counts.set(p.rhythmDays, (counts.get(p.rhythmDays) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 14;
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
