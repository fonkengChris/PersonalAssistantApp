import {
  addDays,
  DEFAULTS,
  daysUntilAnnual,
  type HolidaySet,
  type IsoDate,
  isoWeekday,
  localTime,
  localToday,
  payPeriodFor,
  previousAmount,
} from "@pa/shared";
import { render } from "@react-email/components";
import { eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { createElement } from "react";
import { loadHolidaySet } from "../bank-holidays";
import { paydayPlan, paydayRuleFor } from "../bills/payday";
import type { Executor } from "../db/client";
import {
  bankAccounts,
  billAmountChanges,
  billEvents,
  bills,
  people,
  remindersSent,
  user,
  userSettings,
} from "../db/schema";
import { allUserIds, forUser, type Scoped } from "../db/scoped";
import type { Mailer } from "../email/mailer";
import { unsubscribeUrl } from "../email/unsubscribe";
import { type DigestData, digestSubject, WeeklyDigest } from "../email/weekly-digest";
import { ensureWeekPlan, weekView } from "../planner/week";

export const WEEKLY_DIGEST = "weekly-digest";

/** Sunday from 18:00 local time; a late server can still send it until Monday midday. */
export const DIGEST_FROM = "18:00";
export const DIGEST_LATEST = "12:00";

/**
 * The Sunday this week's digest belongs to, if it should be going out at `now` in `timeZone`;
 * otherwise null. That Sunday is the digest's exactly-once key.
 */
export function digestSunday(now: Date, timeZone: string): IsoDate | null {
  const today = localToday(now, timeZone);
  const time = localTime(now, timeZone);
  const weekday = isoWeekday(today);
  if (weekday === 7 && time >= DIGEST_FROM) return today;
  if (weekday === 1 && time < DIGEST_LATEST) return addDays(today, -1);
  return null;
}

/** What goes in the email: the week ahead (tomorrow plus six days) and payday, if it's in it. */
export async function digestData(
  scoped: Scoped,
  firstName: string,
  today: IsoDate,
  holidays: HolidaySet,
  now: Date,
): Promise<DigestData> {
  const from = addDays(today, 1);
  const to = addDays(today, 7);
  const rows = await scoped.db
    .select({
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
  const digestBills = rows
    .map((r) => ({
      name: r.name,
      accountName: r.accountName,
      dueOn: r.dueOn,
      amountPence: r.amountPence,
      currency: r.currency,
      previousAmountPence: previousAmount(
        history.filter((h) => h.billId === r.billId),
        now,
      ),
      manual: r.method === "manual",
      covered: r.status === "covered",
    }))
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name));

  // Payday this week (today included): the plan for the period it starts.
  const rule = await paydayRuleFor(scoped);
  const upcoming = payPeriodFor(rule, holidays, to);
  const period = upcoming.start >= today ? upcoming : null;
  let payday: DigestData["payday"] = null;
  if (period) {
    const plan = await paydayPlan(scoped, period);
    payday = {
      on: period.start,
      until: period.end,
      accounts: plan.accounts.map((a) => ({
        name: a.name,
        totalPence: a.totalPence,
        covered: a.covered,
      })),
    };
  }

  return {
    firstName,
    today,
    from,
    to,
    bills: digestBills,
    totalPence: digestBills.reduce((n, b) => n + b.amountPence, 0),
    payday,
    people: await peopleWeek(scoped, now, from, to),
  };
}

/** The people part: the week's plan, slot by slot, and birthdays and anniversaries coming up. */
async function peopleWeek(
  scoped: Scoped,
  now: Date,
  from: IsoDate,
  to: IsoDate,
): Promise<DigestData["people"]> {
  const everyone = await scoped.findMany(people, isNull(people.archivedAt));
  if (everyone.length === 0) return null;
  await ensureWeekPlan(scoped, now);
  const view = await weekView(scoped, now);
  const slots = view.occurrences
    .filter((o) => o.state === "upcoming" && o.occursOn <= to)
    .map((o) => ({
      on: o.occursOn,
      time: localTime(new Date(o.start), view.timeZone),
      people: o.items
        .filter((i) => i.status === "planned")
        .map((i) => ({ name: i.person.name, mode: i.mode })),
    }))
    .filter((o) => o.people.length > 0);

  const occasions: NonNullable<DigestData["people"]>["occasions"] = [];
  for (const p of everyone) {
    const add = (what: "birthday" | "anniversary", m: number | null, d: number | null) => {
      if (m == null || d == null) return;
      const on = addDays(from, daysUntilAnnual(m, d, from));
      if (on <= to) occasions.push({ name: p.name, what, on });
    };
    add("birthday", p.birthMonth, p.birthDay);
    add("anniversary", p.anniversaryMonth, p.anniversaryDay);
  }
  occasions.sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name));

  const all = slots.flatMap((o) => o.people);
  const calls = all.filter((p) => p.mode === "call").length;
  return { calls, texts: all.length - calls, slots, occasions };
}

export type DigestDeps = {
  mailer: Mailer;
  /** Public origin for links in the email. */
  appUrl: string;
  /** Signs unsubscribe links. */
  secret: string;
};

/** Builds and sends one user's digest. Used by the Sunday job and "send it to me now". */
export async function sendDigest(
  db: Executor,
  deps: DigestDeps,
  userId: string,
  now: Date,
  holidays?: HolidaySet,
) {
  const scoped = forUser(db, userId);
  const [account] = await db
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, userId));
  if (!account) throw new Error("User not found");
  const settings = await scoped.findOne(userSettings);
  const today = localToday(now, settings?.timeZone ?? DEFAULTS.timeZone);
  const data = await digestData(
    scoped,
    account.name.split(" ")[0] || "there",
    today,
    holidays ?? (await loadHolidaySet(db)),
    now,
  );

  const link = (path: string) => new URL(path, deps.appUrl).toString();
  const unsubscribe = unsubscribeUrl(deps.appUrl, deps.secret, userId);
  const element = createElement(WeeklyDigest, {
    data,
    links: {
      week: link("/week"),
      bills: link("/bills"),
      payday: link("/bills/payday"),
      settings: link("/settings"),
      unsubscribe,
    },
  });
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  await deps.mailer.send({
    to: account.email,
    subject: digestSubject(data),
    html,
    text,
    // One-click unsubscribe in mail apps (RFC 8058).
    headers: {
      "List-Unsubscribe": `<${unsubscribe}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
  return data;
}

export type DigestOutcome = "sent" | "not-time" | "opted-out" | "already-sent" | "failed";

/**
 * The Sunday digest for one user: once per week (claimed in reminders_sent first, rule 3),
 * on Sunday evening in their time zone. If sending fails, the claim is released so the next
 * tick tries again.
 */
export async function digestUser(
  db: Executor,
  deps: DigestDeps,
  userId: string,
  now: Date,
  holidays?: HolidaySet,
): Promise<DigestOutcome> {
  const scoped = forUser(db, userId);
  const settings = await scoped.findOne(userSettings);
  if (settings && !settings.weeklyEmail) return "opted-out";
  const sunday = digestSunday(now, settings?.timeZone ?? DEFAULTS.timeZone);
  if (!sunday) return "not-time";

  const [claim] = await scoped.insertOrSkip(remindersSent, {
    kind: WEEKLY_DIGEST,
    refId: userId,
    scheduledFor: new Date(`${sunday}T00:00:00Z`),
  });
  if (!claim) return "already-sent";
  try {
    await sendDigest(db, deps, userId, now, holidays);
  } catch (err) {
    console.error("Weekly digest failed to send", err);
    await scoped.delete(remindersSent, eq(remindersSent.id, claim.id));
    return "failed";
  }
  await scoped.update(remindersSent, { sentAt: new Date() }, eq(remindersSent.id, claim.id));
  return "sent";
}

/** The email part of the scheduler tick. */
export async function runWeeklyDigests(db: Executor, deps: DigestDeps, now: Date) {
  const stats: Record<DigestOutcome, number> = {
    sent: 0,
    "not-time": 0,
    "opted-out": 0,
    "already-sent": 0,
    failed: 0,
  };
  const holidays = await loadHolidaySet(db);
  for (const userId of await allUserIds(db)) {
    try {
      stats[await digestUser(db, deps, userId, now, holidays)]++;
    } catch (err) {
      console.error("Weekly digest failed for a user", err);
      stats.failed++;
    }
  }
  return stats;
}
