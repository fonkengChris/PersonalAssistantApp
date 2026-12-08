import {
  addDays,
  changePhrase,
  DEFAULTS,
  daysBetween,
  formatPence,
  type HolidaySet,
  type IsoDate,
  isQuietTime,
  localTime,
  localToday,
  type PushPayload,
  payPeriodStarting,
  previousAmount,
} from "@pa/shared";
import { and, eq, gte, inArray, isNotNull, lte, ne, or } from "drizzle-orm";
import { loadHolidaySet } from "../bank-holidays";
import { paydayPlan, paydayRuleFor } from "../bills/payday";
import type { Executor } from "../db/client";
import {
  bankAccounts,
  billAmountChanges,
  billEvents,
  bills,
  pushSubscriptions,
  remindersSent,
  userSettings,
} from "../db/schema";
import { allUserIds, forUser, type Scoped } from "../db/scoped";
import type { Pusher } from "../push";

/** Reminder kinds, as stored in reminders_sent.kind. */
export const KIND = {
  /** Direct debit / standing order leaving soon. Once per collection. */
  warning: "bill-warning",
  /** A bill you pay yourself. Once a day until it's marked paid. */
  manual: "bill-manual",
  /** An annual bill or contract renewing in 2-4 weeks. Once per renewal. */
  renewal: "renewal",
  /** A free trial ending in a few days. Once per trial. */
  trialEnd: "trial-end",
  /** Payday: what to move into each account. Once per payday. */
  payday: "payday",
} as const;

/** How long a manual bill keeps being mentioned after its due date if it isn't marked paid. */
export const MANUAL_OVERDUE_DAYS = 7;
/** Renewals are mentioned once, about four weeks ahead. */
export const RENEWAL_NOTICE_DAYS = 28;
/** Trial ends are mentioned once, three days ahead. */
export const TRIAL_NOTICE_DAYS = 3;

/** One thing to tell the user, with its exactly-once key. */
export type ReminderItem = {
  kind: (typeof KIND)[keyof typeof KIND];
  refId: string;
  /** The date this reminder is for: part of the exactly-once key. */
  keyDate: IsoDate;
  /** For ordering within a combined notification. */
  sortOn: IsoDate;
  /** Title and body when it's the only thing to say. */
  title: string;
  body: string;
  /** Its line when combined with others. */
  line: string;
  url: string;
};

const weekday = (date: IsoDate) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
const dayMonth = (date: IsoDate) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** "today", "tomorrow", "on Thursday"; "on Monday 14" a week or more out. */
export function whenPhrase(date: IsoDate, today: IsoDate): string {
  const days = daysBetween(today, date);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  if (days < 0) return `on ${weekday(date)} ${dayMonth(date)}`;
  return days < 7
    ? `on ${weekday(date)}`
    : `on ${weekday(date)} ${date.slice(8, 10).replace(/^0/, "")}`;
}

// ---------- gathering what's due ----------

type EventRow = {
  eventId: string;
  billId: string;
  name: string;
  method: "direct_debit" | "standing_order" | "manual";
  status: "upcoming" | "covered" | "paid";
  accountName: string;
  dueOn: IsoDate;
  amountPence: number;
  currency: string;
  previousPence: number | null;
};

async function eventsBetween(
  scoped: Scoped,
  from: IsoDate,
  to: IsoDate,
  now: Date,
): Promise<EventRow[]> {
  const rows = await scoped.db
    .select({
      eventId: billEvents.id,
      billId: bills.id,
      name: bills.name,
      method: bills.method,
      status: billEvents.status,
      accountName: bankAccounts.name,
      dueOn: billEvents.dueOn,
      amountPence: billEvents.amountPence,
      currency: bills.currency,
    })
    .from(billEvents)
    .innerJoin(bills, eq(bills.id, billEvents.billId))
    .innerJoin(bankAccounts, eq(bankAccounts.id, bills.accountId))
    .where(
      scoped.owned(
        billEvents,
        eq(bills.active, true),
        ne(billEvents.status, "paid"),
        gte(billEvents.dueOn, from),
        lte(billEvents.dueOn, to),
      ),
    );
  const history = rows.length
    ? await scoped.findMany(
        billAmountChanges,
        inArray(
          billAmountChanges.billId,
          rows.map((r) => r.billId),
        ),
      )
    : [];
  return rows.map((r) => ({
    ...r,
    previousPence: previousAmount(
      history.filter((h) => h.billId === r.billId),
      now,
    ),
  }));
}

const amountText = (e: EventRow) =>
  e.previousPence !== null && e.previousPence !== e.amountPence
    ? `${formatPence(e.amountPence, e.currency)} (${changePhrase(e.amountPence, e.previousPence, e.currency)})`
    : formatPence(e.amountPence, e.currency);

function warningItem(e: EventRow, today: IsoDate): ReminderItem {
  const when = whenPhrase(e.dueOn, today);
  return {
    kind: KIND.warning,
    refId: e.eventId,
    // The collection it's about: a bill whose date moves gets a fresh warning.
    keyDate: e.dueOn,
    sortOn: e.dueOn,
    title: `${e.name} leaves ${when}`,
    body: `${amountText(e)} from ${e.accountName}. Worth a quick check that it's covered.`,
    line: `${e.name}: ${amountText(e)} from ${e.accountName}, ${when}`,
    url: `/bills/${e.billId}`,
  };
}

function manualItem(e: EventRow, today: IsoDate): ReminderItem {
  const when = whenPhrase(e.dueOn, today);
  const overdue = e.dueOn < today;
  return {
    kind: KIND.manual,
    refId: e.eventId,
    keyDate: today, // once a day, until it's marked paid
    sortOn: e.dueOn,
    title: overdue ? `${e.name} was due ${when}` : `${e.name} is due ${when}`,
    body: overdue
      ? `${amountText(e)}. If you've paid it already, mark it paid and this reminder stops.`
      : `${amountText(e)}, and it's one you pay yourself. Mark it paid once it's done.`,
    line: `${e.name}: ${amountText(e)}, ${overdue ? "was due" : "due"} ${when} (you pay this one)`,
    url: `/bills/${e.billId}`,
  };
}

async function billItems(scoped: Scoped, today: IsoDate, warningDays: number, now: Date) {
  const until = addDays(today, warningDays);
  const events = await eventsBetween(scoped, addDays(today, -MANUAL_OVERDUE_DAYS), until, now);
  const items: ReminderItem[] = [];
  for (const e of events) {
    if (e.method === "manual") items.push(manualItem(e, today));
    // Covered collections (ticked on the payday plan) don't need a warning.
    else if (e.dueOn >= today && e.status === "upcoming") {
      items.push(warningItem(e, today));
    }
  }

  // Renewals: a set renewal date, or an annual bill's next collection.
  const activeBills = await scoped.findMany(
    bills,
    eq(bills.active, true),
    or(isNotNull(bills.renewalOn), eq(bills.frequency, "annual"), isNotNull(bills.trialEndsOn)),
  );
  for (const b of activeBills) {
    let renewsOn = b.renewalOn;
    if (!renewsOn && b.frequency === "annual") {
      const [next] = (
        await scoped.findMany(billEvents, eq(billEvents.billId, b.id), gte(billEvents.dueOn, today))
      ).sort((x, y) => x.dueOn.localeCompare(y.dueOn));
      renewsOn = next?.nominalOn ?? null;
    }
    if (renewsOn && renewsOn > today && daysBetween(today, renewsOn) <= RENEWAL_NOTICE_DAYS) {
      const yearly = b.frequency === "annual" ? " a year" : "";
      items.push({
        kind: KIND.renewal,
        refId: b.id,
        keyDate: renewsOn,
        sortOn: renewsOn,
        title: `${b.name} renews on ${dayMonth(renewsOn)}`,
        body: `${formatPence(b.amountPence, b.currency)}${yearly} at the moment. A good time to compare prices, if you'd like to.`,
        line: `${b.name} renews on ${dayMonth(renewsOn)} (${formatPence(b.amountPence, b.currency)}${yearly})`,
        url: `/bills/${b.id}`,
      });
    }

    const trial = b.trialEndsOn;
    if (trial && trial >= today && daysBetween(today, trial) <= TRIAL_NOTICE_DAYS) {
      const when = whenPhrase(trial, today);
      items.push({
        kind: KIND.trialEnd,
        refId: b.id,
        keyDate: trial,
        sortOn: trial,
        title: `Your ${b.name} trial ends ${when}`,
        body: `After that it's ${formatPence(b.amountPence, b.currency)}. Cancel before then if you'd rather not keep it.`,
        line: `${b.name} trial ends ${when}, then ${formatPence(b.amountPence, b.currency)}`,
        url: `/bills/${b.id}`,
      });
    }
  }
  return items;
}

/** Payday: the totals to move into each account, for collections not yet covered. */
async function paydayItem(
  scoped: Scoped,
  holidays: HolidaySet,
  today: IsoDate,
): Promise<{ item: ReminderItem; payload: PushPayload } | null> {
  const rule = await paydayRuleFor(scoped);
  const period = payPeriodStarting(rule, holidays, today);
  if (!period) return null;
  const plan = await paydayPlan(scoped, period);
  const toMove = plan.accounts
    .map((a) => ({
      name: a.name,
      pence: a.bills.filter((b) => b.status === "upcoming").reduce((n, b) => n + b.amountPence, 0),
    }))
    .filter((a) => a.pence > 0);
  if (toMove.length === 0) return null;

  const lines = toMove.map((a) => `${a.name}: ${formatPence(a.pence)}`);
  const item: ReminderItem = {
    kind: KIND.payday,
    refId: "payday",
    keyDate: today,
    sortOn: today,
    title: "It's payday",
    body: "",
    line: "",
    url: "/bills/payday",
  };
  return {
    item,
    payload: {
      title: "It's payday",
      body: `To cover bills until ${dayMonth(period.end)}:\n${lines.join("\n")}`,
      url: "/bills/payday",
      tag: KIND.payday,
    },
  };
}

const MAX_LINES = 5;

/** One notification for the bill items of a tick: never a pile. */
export function billRemindersPayload(items: ReminderItem[]): PushPayload {
  const sorted = [...items].sort(
    (a, b) => a.sortOn.localeCompare(b.sortOn) || a.line.localeCompare(b.line),
  );
  const first = sorted[0];
  if (!first) throw new Error("billRemindersPayload needs at least one item");
  if (sorted.length === 1) {
    return { title: first.title, body: first.body, url: first.url, tag: "bills" };
  }
  const lines = sorted.slice(0, MAX_LINES).map((i) => i.line);
  if (sorted.length > MAX_LINES) lines.push(`and ${sorted.length - MAX_LINES} more`);
  const allWarnings = sorted.every((i) => i.kind === KIND.warning);
  return {
    title: allWarnings
      ? `${sorted.length} bills leave in the next few days`
      : `${sorted.length} things about your bills`,
    body: allWarnings
      ? `${lines.join("\n")}\nWorth a quick check they're covered.`
      : lines.join("\n"),
    url: "/bills",
    tag: "bills",
  };
}

// ---------- sending, exactly once ----------

export type UserOutcome =
  | "sent"
  | "quiet"
  | "nothing-due"
  | "no-devices"
  | "already-sent"
  | "failed";

const keyTime = (date: IsoDate) => new Date(`${date}T00:00:00Z`);

/**
 * Claims items in reminders_sent (rule 3), sends one notification for the claimed ones, and
 * releases the claims if no device was reached, so the next tick tries again.
 */
async function claimAndSend(
  scoped: Scoped,
  pusher: Pusher,
  items: ReminderItem[],
  payloadFor: (claimed: ReminderItem[]) => PushPayload,
): Promise<"sent" | "already-sent" | "failed"> {
  const claimed = await scoped.insertOrSkip(
    remindersSent,
    items.map((i) => ({ kind: i.kind, refId: i.refId, scheduledFor: keyTime(i.keyDate) })),
  );
  if (claimed.length === 0) return "already-sent";
  const won = new Set(claimed.map((c) => `${c.kind}|${c.refId}|${c.scheduledFor.toISOString()}`));
  const toSend = items.filter((i) =>
    won.has(`${i.kind}|${i.refId}|${keyTime(i.keyDate).toISOString()}`),
  );
  const ids = claimed.map((c) => c.id);
  const result = await pusher.sendToUser(scoped, payloadFor(toSend));
  if (result.sent === 0) {
    await scoped.delete(remindersSent, inArray(remindersSent.id, ids));
    return "failed";
  }
  await scoped.update(remindersSent, { sentAt: new Date() }, inArray(remindersSent.id, ids));
  return "sent";
}

/**
 * Everything about bills one user should hear this tick: warnings, manual-bill nudges, renewals,
 * trial ends (one combined notification) and, on payday, the payday plan (its own notification).
 * Nothing during quiet hours, in the user's time zone.
 */
export async function remindUser(
  db: Executor,
  pusher: Pusher,
  userId: string,
  now: Date,
  holidays?: HolidaySet,
): Promise<UserOutcome> {
  const scoped = forUser(db, userId);
  const settings = await scoped.findOne(userSettings);
  const timeZone = settings?.timeZone ?? DEFAULTS.timeZone;
  if (
    settings &&
    isQuietTime(localTime(now, timeZone), settings.quietHoursStart, settings.quietHoursEnd)
  ) {
    return "quiet";
  }

  const today = localToday(now, timeZone);
  const warningDays = settings?.billWarningDays ?? DEFAULTS.billWarningDays;
  const items = await billItems(scoped, today, warningDays, now);
  const payday = await paydayItem(scoped, holidays ?? (await loadHolidaySet(db)), today);
  if (items.length === 0 && !payday) return "nothing-due";

  // Only claim when there's somewhere to send it; otherwise it'd be marked sent and lost.
  if (!(await scoped.findOne(pushSubscriptions))) return "no-devices";

  const outcomes: ("sent" | "already-sent" | "failed")[] = [];
  if (payday)
    outcomes.push(await claimAndSend(scoped, pusher, [payday.item], () => payday.payload));
  if (items.length > 0)
    outcomes.push(await claimAndSend(scoped, pusher, items, billRemindersPayload));

  if (outcomes.includes("sent")) return "sent";
  if (outcomes.includes("failed")) return "failed";
  return "already-sent";
}

export type ReminderStats = Record<UserOutcome, number>;

/** One pass over every user: the bills part of the scheduler tick. */
export async function runBillReminders(
  db: Executor,
  pusher: Pusher,
  now: Date,
): Promise<ReminderStats> {
  const stats: ReminderStats = {
    sent: 0,
    quiet: 0,
    "nothing-due": 0,
    "no-devices": 0,
    "already-sent": 0,
    failed: 0,
  };
  const holidays = await loadHolidaySet(db);
  for (const userId of await allUserIds(db)) {
    try {
      stats[await remindUser(db, pusher, userId, now, holidays)]++;
    } catch (err) {
      // One user's problem mustn't stop everyone else's reminders.
      console.error("Bill reminders failed for a user", err);
      stats.failed++;
    }
  }
  return stats;
}

/** Bills leaving soon, for the Today screen: the next `days` days, plus unpaid manual bills. */
export async function leavingSoon(scoped: Scoped, today: IsoDate, days: number, now: Date) {
  const rows = await scoped.db
    .select({
      eventId: billEvents.id,
      billId: bills.id,
      name: bills.name,
      method: bills.method,
      status: billEvents.status,
      accountName: bankAccounts.name,
      nominalOn: billEvents.nominalOn,
      dueOn: billEvents.dueOn,
      amountPence: billEvents.amountPence,
      currency: bills.currency,
    })
    .from(billEvents)
    .innerJoin(bills, eq(bills.id, billEvents.billId))
    .innerJoin(bankAccounts, eq(bankAccounts.id, bills.accountId))
    .where(
      scoped.owned(
        billEvents,
        eq(bills.active, true),
        lte(billEvents.dueOn, addDays(today, days)),
        or(
          gte(billEvents.dueOn, today),
          and(
            eq(bills.method, "manual"),
            ne(billEvents.status, "paid"),
            gte(billEvents.dueOn, addDays(today, -MANUAL_OVERDUE_DAYS)),
          ),
        ),
      ),
    );
  const history = rows.length
    ? await scoped.findMany(
        billAmountChanges,
        inArray(
          billAmountChanges.billId,
          rows.map((r) => r.billId),
        ),
      )
    : [];
  return rows
    .map((r) => ({
      ...r,
      previousAmountPence: previousAmount(
        history.filter((h) => h.billId === r.billId),
        now,
      ),
    }))
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name));
}
