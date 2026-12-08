/**
 * The planner maths (Stage 11): due ratios, which people fit a slot, scores and filling a
 * slot's minutes. Pure functions: the clock (`now`) is always passed in. CLAUDE.md
 * ("Due ratio", "Score", "Slot planner") is the source for every rule here.
 */
import { addDays, daysBetween, daysInMonth, type IsoDate, isoDate, parseIsoDate } from "./dates";
import type { ContactMode } from "./defaults";
import { fromLocal, type Interval, minutesOf, withinDailyHours } from "./zones";

const DAY_MS = 86_400_000;

/** Starting values; tuned in Stage 19. */
export const PLANNER = {
  /** Due-ratio thresholds. */
  dueAt: 0.8,
  overdueAbove: 1.0,
  driftingAbove: 1.5,
  /** Bonus suggestions may dip this low. */
  bonusFrom: 0.6,
  boosts: {
    /** Birthday or anniversary within `occasionDays` days. */
    occasion: 0.5,
    occasionDays: 3,
    missedCall: 0.4,
    followUp: 0.3,
    noAnswerRetry: 0.3,
    /** Up to this much for people who rarely overlap with your slots. */
    rarityMax: 0.3,
  },
  /** Minutes a text takes out of a slot. */
  textMinutes: 3,
  /** Skipped people carried into a later slot: at most this many extra per slot. */
  carryCap: 3,
  /** After a call nobody answered: try again from the next day, boosted for up to a week. */
  retry: { afterDays: 1, forDays: 7 },
} as const;

// ---- Due ratio ----

/** (now - clockStartedAt) / rhythm. 0 just after a call, 1 when due, never negative. */
export function dueRatio(clockStartedAt: Date, rhythmDays: number, now: Date): number {
  return Math.max(0, (now.getTime() - clockStartedAt.getTime()) / (rhythmDays * DAY_MS));
}

export type DueStatus = "not_due" | "due" | "overdue" | "drifting";

/** Under 0.8 not yet due; 0.8-1.0 due; over 1.0 overdue; over 1.5 drifting. */
export function dueStatus(ratio: number): DueStatus {
  if (ratio > PLANNER.driftingAbove) return "drifting";
  if (ratio > PLANNER.overdueAbove) return "overdue";
  if (ratio >= PLANNER.dueAt) return "due";
  return "not_due";
}

/** The instant someone's ratio reaches `ratio` (1 = due, just over 1 = overdue). */
export function ratioReachedAt(clockStartedAt: Date, rhythmDays: number, ratio: number): Date {
  return new Date(clockStartedAt.getTime() + ratio * rhythmDays * DAY_MS);
}

// ---- Slots and time zones ----

/** One occurrence of a weekly slot, in the user's time zone. */
export type SlotOccurrence = {
  /** Local date (user's time zone). */
  occursOn: IsoDate;
  /** Local start time, "HH:MM". */
  startTime: string;
  lengthMin: number;
  allowedModes: readonly ContactMode[];
};

/** The real instants a slot occurrence covers. Its length is real minutes, even across a clock change. */
export function slotWindow(slot: SlotOccurrence, userTimeZone: string): Interval {
  const start = fromLocal(slot.occursOn, slot.startTime, userTimeZone);
  return { start, end: new Date(start.getTime() + slot.lengthMin * 60_000) };
}

type Reachable = { timeZone: string; acceptableStart: string; acceptableEnd: string };

/**
 * The longest stretch of a slot that falls within the person's acceptable hours (their local
 * time), or null if none of it does.
 */
export function overlapWithHours(window: Interval, p: Reachable): Interval | null {
  const parts = withinDailyHours(
    window,
    p.acceptableStart.slice(0, 5),
    p.acceptableEnd.slice(0, 5),
    p.timeZone,
  );
  let best: Interval | null = null;
  for (const part of parts) if (!best || minutesOf(part) > minutesOf(best)) best = part;
  return best;
}

/**
 * Share of the given slot windows (e.g. the coming week's) that overlap the person's hours
 * at all: 1 for someone in your time zone, small for someone whose day barely meets yours.
 */
export function overlapShare(windows: readonly Interval[], p: Reachable): number {
  if (windows.length === 0) return 0;
  return windows.filter((w) => overlapWithHours(w, p)).length / windows.length;
}

// ---- Occasions ----

/**
 * Days from `today` until the next birthday or anniversary on month/day (0 = today). 29
 * February is kept on 28 February in other years.
 */
export function daysUntilAnnual(month: number, day: number, today: IsoDate): number {
  const { year } = parseIsoDate(today);
  const on = (y: number) => isoDate(y, month, Math.min(day, daysInMonth(y, month)));
  const thisYear = on(year);
  return thisYear >= today ? daysBetween(today, thisYear) : daysBetween(today, on(year + 1));
}

// ---- Scoring ----

export type PlannerPerson = Reachable & {
  id: string;
  mode: ContactMode;
  rhythmDays: number;
  clockStartedAt: Date;
  /** The person's circle's closeness weight. */
  closenessWeight: number;
  expectedCallMinutes: number;
  birthMonth?: number | null;
  birthDay?: number | null;
  anniversaryMonth?: number | null;
  anniversaryDay?: number | null;
  /** They called and you missed it, not yet returned. */
  missedCall?: boolean;
  /** Earliest "bring it up from" date of their open, dated follow-ups (Stage 15). */
  followUpFrom?: IsoDate | null;
  /** Local date of your last call to them, when nobody answered and nothing came after it. */
  noAnswerOn?: IsoDate | null;
  /** From `overlapShare`; left out means always reachable (no rarity boost). */
  overlapShare?: number;
};

export type Boosts = {
  occasion: number;
  missedCall: number;
  followUp: number;
  noAnswerRetry: number;
  rarity: number;
};

export type Candidate = {
  person: PlannerPerson;
  ratio: number;
  status: DueStatus;
  boosts: Boosts;
  score: number;
  /** Not due yet (ratio 0.6-0.8, no boosts): an optional extra if there's time. */
  bonus: boolean;
};

/** A dated follow-up is due from its date on (inclusive). */
export const followUpDue = (from: IsoDate | null | undefined, today: IsoDate) =>
  from != null && from <= today;

/** A no-answer call is worth retrying from the next day, for up to a week. */
export function noAnswerRetryDue(noAnswerOn: IsoDate | null | undefined, today: IsoDate): boolean {
  if (noAnswerOn == null) return false;
  const { afterDays, forDays } = PLANNER.retry;
  return today >= addDays(noAnswerOn, afterDays) && today <= addDays(noAnswerOn, forDays);
}

export function boostsFor(p: PlannerPerson, today: IsoDate): Boosts {
  const b = PLANNER.boosts;
  const soon = (m?: number | null, d?: number | null) =>
    m != null && d != null && daysUntilAnnual(m, d, today) <= b.occasionDays;
  return {
    occasion:
      soon(p.birthMonth, p.birthDay) || soon(p.anniversaryMonth, p.anniversaryDay) ? b.occasion : 0,
    missedCall: p.missedCall ? b.missedCall : 0,
    followUp: followUpDue(p.followUpFrom, today) ? b.followUp : 0,
    noAnswerRetry: noAnswerRetryDue(p.noAnswerOn, today) ? b.noAnswerRetry : 0,
    rarity: b.rarityMax * (1 - Math.min(1, Math.max(0, p.overlapShare ?? 1))),
  };
}

/**
 * Score = due ratio x closeness weight + boosts. Candidates are people with ratio >= 0.8 or an
 * active boost (rarity alone doesn't count: it only lifts people who are due); with
 * `includeBonus`, also those from 0.6, marked as bonus. Highest score first; ties go to the
 * longer-waiting person, then by id so the order is stable.
 */
export function scoreCandidates(
  people: readonly PlannerPerson[],
  now: Date,
  today: IsoDate,
  { includeBonus = false }: { includeBonus?: boolean } = {},
): Candidate[] {
  const out: Candidate[] = [];
  for (const person of people) {
    const ratio = dueRatio(person.clockStartedAt, person.rhythmDays, now);
    const boosts = boostsFor(person, today);
    const active = boosts.occasion + boosts.missedCall + boosts.followUp + boosts.noAnswerRetry > 0;
    const due = ratio >= PLANNER.dueAt || active;
    const bonus = !due && includeBonus && ratio >= PLANNER.bonusFrom;
    if (!due && !bonus) continue;
    const total = Object.values(boosts).reduce((s, v) => s + v, 0);
    out.push({
      person,
      ratio,
      status: dueStatus(ratio),
      boosts,
      score: ratio * person.closenessWeight + total,
      bonus,
    });
  }
  return out.sort(
    (a, b) => b.score - a.score || b.ratio - a.ratio || a.person.id.localeCompare(b.person.id),
  );
}

// ---- Filling a slot ----

export type PlannedItem = {
  personId: string;
  mode: ContactMode;
  minutes: number;
  /** The best stretch of the slot to reach them (within their hours). */
  window: Interval;
  /** A call-mode person offered a text because no call slot comes before they're overdue. */
  textInstead: boolean;
  bonus: boolean;
  score: number;
};

export type FilledSlot = {
  items: PlannedItem[];
  /** Optional extras that fit the minutes left over (not counted in usedMinutes). */
  bonus: PlannedItem[];
  /** Minutes taken by the planned items. */
  usedMinutes: number;
  /** Minutes the planned items leave free. */
  leftMinutes: number;
  /** Candidates (not bonus) this slot couldn't take: wrong hours, wrong mode or no room. */
  notFitted: string[];
};

/**
 * Fills one slot occurrence: the best mix of calls and texts that fits its minutes.
 *
 * Each candidate (highest score first) is offered:
 * - a call, if the slot allows calls, they're call-mode, and a stretch of the slot within
 *   their hours is long enough for their usual call;
 * - otherwise a text, if the slot allows texts and some of it is within their hours, and
 *   either they're text-mode or `textInstead(id)` says there's no suitable call slot before
 *   they become overdue (the weekly planner works that out, Stage 13).
 *
 * The first option that fits the minutes left is taken (so someone who needs a text instead
 * still gets one when their call won't fit); a long call that doesn't fit doesn't stop shorter
 * items further down. Bonus candidates only use minutes the due people left over.
 */
export function fillSlot(
  slot: SlotOccurrence,
  window: Interval,
  candidates: readonly Candidate[],
  { textInstead = () => false }: { textInstead?: (personId: string) => boolean } = {},
): FilledSlot {
  let left = slot.lengthMin;
  const items: PlannedItem[] = [];
  const bonus: PlannedItem[] = [];
  const notFitted: string[] = [];
  const allows = (m: ContactMode) => slot.allowedModes.includes(m);

  /** What this slot could give someone, in order of preference. */
  const options = (c: Candidate): PlannedItem[] => {
    const p = c.person;
    const overlap = overlapWithHours(window, p);
    if (!overlap) return [];
    const base = { personId: p.id, window: overlap, bonus: c.bonus, score: c.score };
    const out: PlannedItem[] = [];
    if (p.mode === "call" && allows("call") && minutesOf(overlap) >= p.expectedCallMinutes) {
      out.push({ ...base, mode: "call", minutes: p.expectedCallMinutes, textInstead: false });
    }
    if (allows("text")) {
      if (p.mode === "text") {
        out.push({ ...base, mode: "text", minutes: PLANNER.textMinutes, textInstead: false });
      } else if (textInstead(p.id)) {
        out.push({ ...base, mode: "text", minutes: PLANNER.textMinutes, textInstead: true });
      }
    }
    return out;
  };
  const firstThatFits = (c: Candidate) => options(c).find((o) => o.minutes <= left);

  for (const c of candidates.filter((c) => !c.bonus)) {
    const item = firstThatFits(c);
    if (item) {
      items.push(item);
      left -= item.minutes;
    } else {
      notFitted.push(c.person.id);
    }
  }
  const usedMinutes = slot.lengthMin - left;
  for (const c of candidates.filter((c) => c.bonus)) {
    const item = firstThatFits(c);
    if (item) {
      bonus.push(item);
      left -= item.minutes;
    }
  }
  return { items, bonus, usedMinutes, leftMinutes: slot.lengthMin - usedMinutes, notFitted };
}

/**
 * Whether a call-mode person should be offered a text instead: none of the upcoming slot
 * windows that allow calls, before they become overdue, has a stretch within their hours long
 * enough for their usual call.
 */
export function needsTextInstead(
  p: PlannerPerson,
  upcoming: readonly { window: Interval; allowedModes: readonly ContactMode[] }[],
  now: Date,
): boolean {
  if (p.mode !== "call") return false;
  const overdueAt = ratioReachedAt(p.clockStartedAt, p.rhythmDays, PLANNER.overdueAbove).getTime();
  return !upcoming.some(({ window, allowedModes }) => {
    if (!allowedModes.includes("call")) return false;
    if (window.end.getTime() <= now.getTime() || window.start.getTime() >= overdueAt) return false;
    const overlap = overlapWithHours(window, p);
    return overlap !== null && minutesOf(overlap) >= p.expectedCallMinutes;
  });
}
