/**
 * Context and slips (Stage 15): something to talk about, birthday and anniversary reminders,
 * ready-made messages, and noticing gently when the plan keeps asking for more time than
 * there is. The wording lives here so notifications, the Today screen and tests agree.
 */

import { whatsappLink } from "./contact";
import { addDays, type IsoDate, isoDate, isoWeekday, parseIsoDate } from "./dates";
import { daysUntilAnnual } from "./planner";

const DAY_NAMES = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const MONTH_NAMES = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Kofi" from "Kofi Mensah". */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** Cuts text to `max` characters at a word, with an ellipsis. */
export function shorten(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[,.;:]$/, "")}…`;
}

// ---- Occasions ----

export const OCCASION = {
  /** The early reminder goes out this many days ahead (matching the planner's boost). */
  earlyDays: 3,
} as const;

export type OccasionKind = "birthday" | "anniversary";
export type Occasion = {
  kind: OccasionKind;
  /** The date it falls on this time round. */
  on: IsoDate;
  /** 0 = today. */
  daysAway: number;
  /** Age they turn, when the birth year is known (birthdays only). */
  turning: number | null;
};

type OccasionFields = {
  birthMonth?: number | null;
  birthDay?: number | null;
  birthYear?: number | null;
  anniversaryMonth?: number | null;
  anniversaryDay?: number | null;
};

/** Birthdays and anniversaries within `withinDays` days of `today`, soonest first. */
export function upcomingOccasions(
  p: OccasionFields,
  today: IsoDate,
  withinDays: number = OCCASION.earlyDays,
): Occasion[] {
  const out: Occasion[] = [];
  const add = (kind: OccasionKind, m?: number | null, d?: number | null) => {
    if (m == null || d == null) return;
    const daysAway = daysUntilAnnual(m, d, today);
    if (daysAway > withinDays) return;
    const on = addDays(today, daysAway);
    const turning = kind === "birthday" && p.birthYear ? parseIsoDate(on).year - p.birthYear : null;
    out.push({ kind, on, daysAway, turning: turning && turning > 0 ? turning : null });
  };
  add("birthday", p.birthMonth, p.birthDay);
  add("anniversary", p.anniversaryMonth, p.anniversaryDay);
  return out.sort((a, b) => a.daysAway - b.daysAway);
}

/** "today", "tomorrow", "on Friday" (within the week), "on 18 December". */
export function whenPhrase(daysAway: number, on: IsoDate): string {
  if (daysAway === 0) return "today";
  if (daysAway === 1) return "tomorrow";
  if (daysAway < 7) return `on ${DAY_NAMES[isoWeekday(on)]}`;
  const { month, day } = parseIsoDate(on);
  return `on ${day} ${MONTH_NAMES[month]}`;
}

/** The words for a birthday or anniversary reminder: a few days early, or on the day. */
export function occasionReminder(name: string, o: Occasion): { title: string; body: string } {
  const first = firstName(name);
  const when = whenPhrase(o.daysAway, o.on);
  if (o.kind === "birthday") {
    if (o.daysAway === 0) {
      return {
        title: `It's ${name}'s birthday today`,
        body: `${o.turning ? `${first} turns ${o.turning} today. ` : ""}They'd love to hear from you.`,
      };
    }
    return {
      title: `${name}'s birthday is ${when}`,
      body: `${o.turning ? `${first} turns ${o.turning}. ` : ""}A good moment to plan a call or a card.`,
    };
  }
  if (o.daysAway === 0) {
    return {
      title: `It's ${name}'s anniversary today`,
      body: "A warm message would be lovely.",
    };
  }
  return {
    title: `${name}'s anniversary is ${when}`,
    body: "A good moment to plan a message or a card.",
  };
}

/** A short phrase for the Today screen: "Their birthday is on Friday". */
export function occasionPhrase(o: Occasion): string {
  if (o.daysAway === 0) return `It's their ${o.kind} today`;
  return `Their ${o.kind} is ${whenPhrase(o.daysAway, o.on)}`;
}

// ---- Message templates ----

/** Warm, ready-to-send messages. The person can always change them before sending. */
export const MESSAGE_TEMPLATES = {
  triedToCall: (name: string) =>
    `Hi ${firstName(name)}, I tried to call. Nothing urgent, I just wanted to catch up. I'll try again soon!`,
  birthday: (name: string) => `Happy birthday, ${firstName(name)}! I hope you have a lovely day.`,
  anniversary: (name: string) =>
    `Happy anniversary, ${firstName(name)}! I hope you have a lovely day.`,
} as const;

/**
 * A link that opens a message to them with `text` filled in: WhatsApp when they have it,
 * otherwise SMS. Null with no number.
 */
export function messageLink(
  p: { phoneE164: string | null; whatsappE164: string | null },
  text: string,
): string | null {
  const body = encodeURIComponent(text);
  if (p.whatsappE164) return `${whatsappLink(p.whatsappE164)}?text=${body}`;
  if (p.phoneE164) return `sms:${p.phoneE164}?body=${body}`;
  return null;
}

// ---- Last time ----

/** "Last time: the new allotment and Ama's exams" from the note on your last chat. */
export const lastTimeLine = (note: string, max = 120) => `Last time: ${shorten(note, max)}`;

// ---- Slips ----

export const SHORTFALL = {
  /** Look back this many days (two weeks, so one bad week doesn't count as "repeated"). */
  days: 14,
  minPlanned: 5,
  minMissed: 4,
  /** Share of planned contacts that slipped. */
  minShare: 0.3,
} as const;

export type ShortfallItem = {
  occursOn: IsoDate;
  status: "planned" | "done" | "skipped" | "carried";
  /** Planned fresh (not a carry-over or a retry). */
  original: boolean;
  /** Skipped because nobody answered: not a shortage of time. */
  noAnswer: boolean;
};

/**
 * Whether the plan has repeatedly asked for more than there was time for: over the last two
 * weeks, enough planned contacts ended skipped (not moved, not unanswered), in both weeks.
 * When it has, the capacity check comes back on Today; there's no extra nagging.
 */
export function shortfall(
  items: readonly ShortfallItem[],
  today: IsoDate,
): { planned: number; missed: number } | null {
  const from = addDays(today, -SHORTFALL.days);
  const midweek = addDays(today, -7);
  const past = items.filter((i) => i.occursOn >= from && i.occursOn < today);
  const planned = past.filter((i) => i.original).length;
  const missedItems = past.filter((i) => i.status === "skipped" && !i.noAnswer);
  const missed = missedItems.length;
  const bothWeeks =
    missedItems.some((i) => i.occursOn < midweek) && missedItems.some((i) => i.occursOn >= midweek);
  if (
    planned >= SHORTFALL.minPlanned &&
    missed >= SHORTFALL.minMissed &&
    missed / planned >= SHORTFALL.minShare &&
    bothWeeks
  ) {
    return { planned, missed };
  }
  return null;
}

// ---- Monthly summary ----

/** The month before `today`'s: its first day, the first day of `today`'s month, and its name. */
export function previousMonth(today: IsoDate): { start: IsoDate; end: IsoDate; name: string } {
  const { year, month } = parseIsoDate(today);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return {
    start: isoDate(prevYear, prevMonth, 1),
    end: isoDate(year, month, 1),
    name: MONTH_NAMES[prevMonth] ?? "",
  };
}

/** "You spoke to 9 of your people in November." Nothing when it was none: no guilt. */
export function monthlySummary(
  spokeTo: number,
  monthName: string,
): { title: string; body: string } | null {
  if (spokeTo <= 0) return null;
  return {
    title: `Your ${monthName}`,
    body: `You spoke to ${spokeTo} of your people in ${monthName}. Lovely to look back on.`,
  };
}
