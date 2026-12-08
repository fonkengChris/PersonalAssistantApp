import {
  addDays,
  DEFAULTS,
  daysBetween,
  formatPence,
  type IsoDate,
  isQuietTime,
  localTime,
  localToday,
  type PushPayload,
} from "@pa/shared";
import { eq, gte, inArray, lte } from "drizzle-orm";
import type { Executor } from "../db/client";
import {
  bankAccounts,
  billEvents,
  bills,
  pushSubscriptions,
  remindersSent,
  userSettings,
} from "../db/schema";
import { allUserIds, forUser, type Scoped } from "../db/scoped";
import type { Pusher } from "../push";

export const BILL_WARNING = "bill-warning";

export type DueBill = {
  eventId: string;
  billId: string;
  name: string;
  accountName: string;
  dueOn: IsoDate;
  amountPence: number;
  currency: string;
};

const weekday = (date: IsoDate) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** "today", "tomorrow", "on Thursday" (warnings are at most a week or so ahead). */
export function whenPhrase(dueOn: IsoDate, today: IsoDate): string {
  const days = daysBetween(today, dueOn);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return days < 7
    ? `on ${weekday(dueOn)}`
    : `on ${weekday(dueOn)} ${dueOn.slice(8, 10).replace(/^0/, "")}`;
}

const MAX_LINES = 5;

/** The notification for one or more bills leaving soon. Warm, and one notification, never a pile. */
export function billWarningPayload(due: DueBill[], today: IsoDate): PushPayload {
  const sorted = [...due].sort(
    (a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name),
  );
  const first = sorted[0];
  if (!first) throw new Error("billWarningPayload needs at least one bill");

  if (sorted.length === 1) {
    return {
      title: `${first.name} leaves ${whenPhrase(first.dueOn, today)}`,
      body: `${formatPence(first.amountPence, first.currency)} from ${first.accountName}. Worth a quick check that it's covered.`,
      url: `/bills/${first.billId}`,
      tag: BILL_WARNING,
    };
  }

  const lines = sorted
    .slice(0, MAX_LINES)
    .map(
      (b) =>
        `${b.name}: ${formatPence(b.amountPence, b.currency)} from ${b.accountName}, ${whenPhrase(b.dueOn, today)}`,
    );
  if (sorted.length > MAX_LINES) lines.push(`and ${sorted.length - MAX_LINES} more`);
  return {
    title: `${sorted.length} bills leave in the next few days`,
    body: `${lines.join("\n")}\nWorth a quick check they're covered.`,
    url: "/bills",
    tag: BILL_WARNING,
  };
}

/** Upcoming, active bill collections from `today` up to `until` (inclusive), for one user. */
export async function dueBills(scoped: Scoped, today: IsoDate, until: IsoDate): Promise<DueBill[]> {
  return scoped.db
    .select({
      eventId: billEvents.id,
      billId: bills.id,
      name: bills.name,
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
        eq(billEvents.status, "upcoming"),
        eq(bills.active, true),
        gte(billEvents.dueOn, today),
        lte(billEvents.dueOn, until),
      ),
    );
}

export type UserOutcome =
  | "sent"
  | "quiet"
  | "nothing-due"
  | "no-devices"
  | "already-sent"
  | "failed";

/**
 * Warns one user about bills leaving within their warning window (default 3 days), if it isn't
 * their quiet hours. Each collection is claimed in reminders_sent before sending (rule 3), so
 * however many ticks or servers run this, a warning goes out once. If no device could be
 * reached at all, the claims are released and the next tick tries again.
 */
export async function warnUser(
  db: Executor,
  pusher: Pusher,
  userId: string,
  now: Date,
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
  const due = await dueBills(scoped, today, addDays(today, warningDays));
  if (due.length === 0) return "nothing-due";

  // Only claim when there's somewhere to send it; otherwise it'd be marked sent and lost.
  if (!(await scoped.findOne(pushSubscriptions))) return "no-devices";

  const claimed = await scoped.insertOrSkip(
    remindersSent,
    due.map((d) => ({
      kind: BILL_WARNING,
      refId: d.eventId,
      // The collection it's about: a bill whose date moves gets a fresh warning.
      scheduledFor: new Date(`${d.dueOn}T00:00:00Z`),
    })),
  );
  if (claimed.length === 0) return "already-sent";

  const claimedEvents = new Set(claimed.map((c) => c.refId));
  const toSend = due.filter((d) => claimedEvents.has(d.eventId));
  const claimIds = claimed.map((c) => c.id);
  const result = await pusher.sendToUser(scoped, billWarningPayload(toSend, today));

  if (result.sent === 0) {
    await scoped.delete(remindersSent, inArray(remindersSent.id, claimIds));
    return "failed";
  }
  await scoped.update(remindersSent, { sentAt: new Date() }, inArray(remindersSent.id, claimIds));
  return "sent";
}

export type BillWarningStats = Record<UserOutcome, number>;

/** One pass over every user: the bill-warning part of the scheduler tick. */
export async function runBillWarnings(
  db: Executor,
  pusher: Pusher,
  now: Date,
): Promise<BillWarningStats> {
  const stats: BillWarningStats = {
    sent: 0,
    quiet: 0,
    "nothing-due": 0,
    "no-devices": 0,
    "already-sent": 0,
    failed: 0,
  };
  for (const userId of await allUserIds(db)) {
    try {
      stats[await warnUser(db, pusher, userId, now)]++;
    } catch (err) {
      // One user's problem mustn't stop everyone else's reminders.
      console.error(`Bill warnings failed for a user`, err);
      stats.failed++;
    }
  }
  return stats;
}
