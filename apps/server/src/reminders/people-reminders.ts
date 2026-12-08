/**
 * People reminders (Stages 14 and 15), part of the 5-minute tick:
 * - at the start of each slot, one notification naming its people, their local time, and
 *   a call/message button for the first two, with something to talk about;
 * - on Sunday evening (your time), the week's plan in one line ("6 calls and 9 messages");
 * - birthdays and anniversaries a few days early, and again on the day;
 * - early each month, a quiet summary ("You spoke to 9 of your people in November").
 * Each is claimed in reminders_sent before sending (rule 3), and released if no device was
 * reached so the next tick tries again.
 */
import {
  DEFAULTS,
  firstName,
  fromLocal,
  isQuietTime,
  lastTimeLine,
  localTime,
  localToday,
  MESSAGE_TEMPLATES,
  messageLink,
  monthlySummary,
  type Occasion,
  occasionReminder,
  type PushAction,
  type PushPayload,
  parseIsoDate,
  previousMonth,
  shorten,
  upcomingOccasions,
  whatsappLink,
} from "@pa/shared";
import { eq, gte, isNull, lt, ne } from "drizzle-orm";
import type { Executor } from "../db/client";
import { contacts, people, pushSubscriptions, remindersSent, userSettings } from "../db/schema";
import { allUserIds, forUser, type Scoped } from "../db/scoped";
import { ensureWeekPlan, weekView } from "../planner/week";
import type { Pusher } from "../push";
import { digestSunday } from "./weekly-digest";

export const PEOPLE_KIND = {
  /** One per slot occurrence, keyed by slot id + date and its start time. */
  slot: "slot-start",
  /** One per week, keyed by the Sunday. */
  weeklyPlan: "weekly-plan",
  /** Birthdays and anniversaries: ref "<person>:<kind>:early|day", keyed by the date. */
  occasion: "occasion",
  /** One per month, keyed by its first day. */
  monthly: "monthly-summary",
} as const;

/** The monthly summary goes out in the first few days of the month, outside quiet hours. */
export const MONTHLY_WITHIN_DAYS = 3;

/** A slot's notification goes out from 5 minutes before it starts, or late (up to 30 minutes in) after a missed tick. */
export const SLOT_LEAD_MS = 5 * 60_000;
export const SLOT_LATE_MS = 30 * 60_000;

type View = Awaited<ReturnType<typeof weekView>>;
type Occ = View["occurrences"][number];
type Item = Occ["items"][number];

const hhmm = (d: Date | string, timeZone: string) => localTime(new Date(d), timeZone);
const list = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The tel:, sms: or wa.me link for an item, matching how the app's buttons choose. */
function actionFor(item: Item): PushAction | null {
  const { phoneE164: phone, whatsappE164: wa, name } = item.person;
  const first = name.split(" ")[0] ?? name;
  if (item.mode === "call") {
    if (phone) return { action: item.id, title: `Call ${first}`, url: `tel:${phone}` };
    if (wa) return { action: item.id, title: `WhatsApp ${first}`, url: whatsappLink(wa) };
    return null;
  }
  if (wa) return { action: item.id, title: `Message ${first}`, url: whatsappLink(wa) };
  if (phone) return { action: item.id, title: `Message ${first}`, url: `sms:${phone}` };
  return null;
}

/** The notification for a slot that's starting. */
export function slotPayload(o: Occ, userTimeZone: string): PushPayload {
  const items = o.items.filter((i) => i.status === "planned");
  const first = items[0];
  if (!first) throw new Error("slotPayload needs a planned item");
  const there = (i: Item) =>
    i.person.timeZone !== userTimeZone ? `, ${hhmm(o.start, i.person.timeZone)} there` : "";
  const verb = (i: Item) => (i.mode === "call" ? "a call" : "a message");

  if (items.length === 1) {
    const { followUps, lastNote } = first.context;
    const body = [
      `${first.reason}${there(first)}.`,
      followUps[0] &&
        `${shorten(followUps[0].text, 80)}${followUps.length > 1 ? ` (and ${followUps.length - 1} more)` : ""}`,
      lastNote && lastTimeLine(lastNote.text, 80),
    ];
    return {
      title:
        first.mode === "call"
          ? `Time to call ${first.person.name}`
          : `Time to message ${first.person.name}`,
      body: body.filter(Boolean).join("\n"),
      url: "/",
      tag: `slot-${o.key}`,
      actions: [actionFor(first)].filter((a): a is PushAction => a !== null),
    };
  }
  const lines = items.slice(0, 5).map((i) => {
    const topic = i.context.followUps[0];
    return `${i.person.name}: ${verb(i)}${there(i)}${topic ? ` · ${shorten(topic.text, 40)}` : ""}`;
  });
  if (items.length > 5) lines.push(`and ${items.length - 5} more`);
  return {
    title: `Your ${hhmm(o.start, userTimeZone)} slot: ${list(items.slice(0, 3).map((i) => i.person.name))}${items.length > 3 ? " and others" : ""}`,
    body: lines.join("\n"),
    url: "/",
    tag: `slot-${o.key}`,
    actions: items
      .slice(0, 2)
      .map(actionFor)
      .filter((a): a is PushAction => a !== null),
  };
}

const DAY = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/** "6 calls and 9 messages across 5 slots. First up: Monday 19:00 with Mum and Kofi." */
export function weekSummary(view: View) {
  const upcoming = view.occurrences.filter((o) => o.state !== "past");
  const planned = upcoming.flatMap((o) => o.items.filter((i) => i.status === "planned"));
  const calls = planned.filter((i) => i.mode === "call").length;
  const texts = planned.length - calls;
  const slots = upcoming.filter((o) => o.items.some((i) => i.status === "planned"));
  const firstSlot = slots[0];
  return { calls, texts, slots: slots.length, firstSlot };
}

export function weeklyPlanPayload(view: View): PushPayload | null {
  const { calls, texts, slots, firstSlot } = weekSummary(view);
  if (!firstSlot) return null;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    calls ? count(calls, "call", "calls") : "",
    texts ? count(texts, "message", "messages") : "",
  ]
    .filter(Boolean)
    .join(" and ");
  const names = firstSlot.items.filter((i) => i.status === "planned").map((i) => i.person.name);
  return {
    title: "Your week ahead",
    body: `${parts} across ${count(slots, "slot", "slots")}. First up: ${DAY(firstSlot.occursOn)} ${hhmm(firstSlot.start, view.timeZone)} with ${list(names.slice(0, 3))}${names.length > 3 ? " and others" : ""}.`,
    url: "/week",
    tag: PEOPLE_KIND.weeklyPlan,
  };
}

type OccasionPerson = {
  id: string;
  name: string;
  phoneE164: string | null;
  whatsappE164: string | null;
};

/** A birthday or anniversary reminder: a few days early, or on the day with a ready message. */
export function occasionPayload(p: OccasionPerson, o: Occasion): PushPayload {
  const { title, body } = occasionReminder(p.name, o);
  const actions: PushAction[] = [];
  if (o.daysAway === 0) {
    const text =
      o.kind === "birthday"
        ? MESSAGE_TEMPLATES.birthday(p.name)
        : MESSAGE_TEMPLATES.anniversary(p.name);
    const link = messageLink(p, text);
    if (link) actions.push({ action: "message", title: `Message ${firstName(p.name)}`, url: link });
    if (p.phoneE164) {
      actions.push({
        action: "call",
        title: `Call ${firstName(p.name)}`,
        url: `tel:${p.phoneE164}`,
      });
    }
  }
  return { title, body, url: `/people/${p.id}`, tag: `occasion-${p.id}-${o.kind}`, actions };
}

/** The occasion reminders due today for these people, with their ledger keys. */
export function occasionReminders(
  list: readonly (OccasionPerson & Parameters<typeof upcomingOccasions>[0])[],
  today: string,
) {
  return list.flatMap((p) =>
    upcomingOccasions(p, today).map((o) => ({
      key: {
        kind: PEOPLE_KIND.occasion,
        refId: `${p.id}:${o.kind}:${o.daysAway === 0 ? "day" : "early"}`,
        scheduledFor: new Date(`${o.on}T00:00:00Z`),
      },
      payload: occasionPayload(p, o),
    })),
  );
}

/** How many people you reached last month (by your calendar), for the monthly summary. */
async function monthlyReminder(scoped: Scoped, today: string, timeZone: string) {
  if (parseIsoDate(today).day > MONTHLY_WITHIN_DAYS) return null;
  const month = previousMonth(today);
  const rows = await scoped.db
    .selectDistinct({ personId: contacts.personId })
    .from(contacts)
    .where(
      scoped.owned(
        contacts,
        gte(contacts.at, fromLocal(month.start, "00:00", timeZone)),
        lt(contacts.at, fromLocal(month.end, "00:00", timeZone)),
        ne(contacts.outcome, "no_answer"),
      ),
    );
  const words = monthlySummary(rows.length, month.name);
  if (!words) return null;
  return {
    key: {
      kind: PEOPLE_KIND.monthly,
      refId: scoped.userId,
      scheduledFor: new Date(`${month.end}T00:00:00Z`),
    },
    payload: { ...words, url: "/people", tag: PEOPLE_KIND.monthly } satisfies PushPayload,
  };
}

/** Claim a reminder, send it, and release the claim if no device got it. */
async function claimAndSend(
  scoped: Scoped,
  pusher: Pusher,
  key: { kind: string; refId: string; scheduledFor: Date },
  payload: PushPayload,
): Promise<"sent" | "already-sent" | "failed"> {
  const [claim] = await scoped.insertOrSkip(remindersSent, key);
  if (!claim) return "already-sent";
  const result = await pusher.sendToUser(scoped, payload);
  if (result.sent === 0) {
    await scoped.delete(remindersSent, eq(remindersSent.id, claim.id));
    return "failed";
  }
  await scoped.update(remindersSent, { sentAt: new Date() }, eq(remindersSent.id, claim.id));
  return "sent";
}

export type PeopleOutcome = "sent" | "nothing-due" | "no-devices" | "already-sent" | "failed";

export async function remindUserAboutPeople(
  db: Executor,
  pusher: Pusher,
  userId: string,
  now: Date,
): Promise<PeopleOutcome> {
  const scoped = forUser(db, userId);
  const settings = await scoped.findOne(userSettings);
  const timeZone = settings?.timeZone ?? DEFAULTS.timeZone;

  // Keep the plan filled (and carry over slots that passed) even when nothing is sent.
  await ensureWeekPlan(scoped, now);
  const view = await weekView(scoped, now);

  const starting = view.occurrences.filter((o) => {
    const start = new Date(o.start).getTime();
    return (
      start <= now.getTime() + SLOT_LEAD_MS &&
      start > now.getTime() - SLOT_LATE_MS &&
      new Date(o.end).getTime() > now.getTime() &&
      o.items.some((i) => i.status === "planned")
    );
  });
  // Your slots are times you chose, so they ring even in quiet hours; everything else waits.
  const sunday = digestSunday(now, timeZone);
  const quiet =
    settings &&
    isQuietTime(localTime(now, timeZone), settings.quietHoursStart, settings.quietHoursEnd);
  const summary = sunday && !quiet ? weeklyPlanPayload(view) : null;

  type Reminder = {
    key: { kind: string; refId: string; scheduledFor: Date };
    payload: PushPayload;
  };
  const due: Reminder[] = starting.map((o) => ({
    key: { kind: PEOPLE_KIND.slot, refId: o.key, scheduledFor: new Date(o.start) },
    payload: slotPayload(o, timeZone),
  }));
  if (summary && sunday) {
    due.push({
      key: {
        kind: PEOPLE_KIND.weeklyPlan,
        refId: userId,
        scheduledFor: new Date(`${sunday}T00:00:00Z`),
      },
      payload: summary,
    });
  }
  if (!quiet) {
    const today = localToday(now, timeZone);
    due.push(...occasionReminders(await scoped.findMany(people, isNull(people.archivedAt)), today));
    const monthly = await monthlyReminder(scoped, today, timeZone);
    if (monthly) due.push(monthly);
  }
  if (due.length === 0) return "nothing-due";
  if (!(await scoped.findOne(pushSubscriptions))) return "no-devices";

  const outcomes: ("sent" | "already-sent" | "failed")[] = [];
  for (const r of due) outcomes.push(await claimAndSend(scoped, pusher, r.key, r.payload));
  if (outcomes.includes("sent")) return "sent";
  if (outcomes.includes("failed")) return "failed";
  return "already-sent";
}

/** The people part of the scheduler tick, for every user. */
export async function runPeopleReminders(db: Executor, pusher: Pusher, now: Date) {
  const stats: Record<PeopleOutcome, number> = {
    sent: 0,
    "nothing-due": 0,
    "no-devices": 0,
    "already-sent": 0,
    failed: 0,
  };
  for (const userId of await allUserIds(db)) {
    try {
      stats[await remindUserAboutPeople(db, pusher, userId, now)]++;
    } catch (err) {
      console.error("People reminders failed for a user", err);
      stats.failed++;
    }
  }
  return stats;
}
