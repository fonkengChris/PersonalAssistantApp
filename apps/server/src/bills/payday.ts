import {
  DEFAULT_PAYDAY_RULE,
  type HolidaySet,
  type IsoDate,
  nextPayPeriod,
  type PaydayRule,
  type PayPeriod,
  payPeriodFor,
} from "@pa/shared";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { bankAccounts, billEvents, bills, paydayCover, userSettings } from "../db/schema";
import type { Scoped } from "../db/scoped";

export async function paydayRuleFor(scoped: Scoped): Promise<PaydayRule> {
  return (await scoped.findOne(userSettings))?.paydayRule ?? DEFAULT_PAYDAY_RULE;
}

export type PlanBill = {
  eventId: string;
  billId: string;
  name: string;
  method: "direct_debit" | "standing_order" | "manual";
  nominalOn: IsoDate;
  dueOn: IsoDate;
  amountPence: number;
  status: "upcoming" | "covered" | "paid";
};

export type PlanAccount = {
  accountId: string;
  name: string;
  /** Everything due from this account in the period. */
  totalPence: number;
  /** Ticked as covered for this period. */
  covered: boolean;
  bills: PlanBill[];
};

export type PaydayPlan = {
  period: PayPeriod;
  totalPence: number;
  accounts: PlanAccount[];
};

/**
 * What leaves each account between a payday and the next: the money to move on payday.
 * Paused bills are left out. Accounts with nothing due are left out too.
 */
export async function paydayPlan(scoped: Scoped, period: PayPeriod): Promise<PaydayPlan> {
  const rows = await scoped.db
    .select({
      eventId: billEvents.id,
      billId: bills.id,
      name: bills.name,
      method: bills.method,
      nominalOn: billEvents.nominalOn,
      dueOn: billEvents.dueOn,
      amountPence: billEvents.amountPence,
      status: billEvents.status,
      accountId: bankAccounts.id,
      accountName: bankAccounts.name,
    })
    .from(billEvents)
    .innerJoin(bills, eq(bills.id, billEvents.billId))
    .innerJoin(bankAccounts, eq(bankAccounts.id, bills.accountId))
    .where(
      scoped.owned(
        billEvents,
        eq(bills.active, true),
        gte(billEvents.dueOn, period.start),
        lt(billEvents.dueOn, period.end),
      ),
    );

  const covers = await scoped.findMany(paydayCover, eq(paydayCover.periodStart, period.start));
  const coveredAccounts = new Set(covers.map((c) => c.accountId));

  const byAccount = new Map<string, PlanAccount>();
  for (const r of rows) {
    const account = byAccount.get(r.accountId) ?? {
      accountId: r.accountId,
      name: r.accountName,
      totalPence: 0,
      covered: coveredAccounts.has(r.accountId),
      bills: [],
    };
    account.totalPence += r.amountPence;
    account.bills.push({
      eventId: r.eventId,
      billId: r.billId,
      name: r.name,
      method: r.method,
      nominalOn: r.nominalOn,
      dueOn: r.dueOn,
      amountPence: r.amountPence,
      status: r.status,
    });
    byAccount.set(r.accountId, account);
  }

  const accounts = [...byAccount.values()].sort((a, b) => b.totalPence - a.totalPence);
  for (const a of accounts) a.bills.sort((x, y) => x.dueOn.localeCompare(y.dueOn));
  return {
    period,
    totalPence: accounts.reduce((n, a) => n + a.totalPence, 0),
    accounts,
  };
}

/** The current pay period, or the one after it. */
export async function periodFor(
  scoped: Scoped,
  holidays: HolidaySet,
  today: IsoDate,
  which: "current" | "next",
): Promise<PayPeriod> {
  const rule = await paydayRuleFor(scoped);
  const current = payPeriodFor(rule, holidays, today);
  return which === "current" ? current : nextPayPeriod(rule, holidays, current);
}

/**
 * Ticks (or unticks) an account as covered for a pay period. Ticking also marks that period's
 * upcoming collections from the account as covered, which quietens their warnings; a bill added
 * afterwards stays upcoming, so it's still flagged. Paid collections are never touched.
 */
export async function setCovered(
  scoped: Scoped,
  accountId: string,
  period: PayPeriod,
  covered: boolean,
) {
  const accountBills = await scoped.findMany(bills, eq(bills.accountId, accountId));
  const billIds = accountBills.map((b) => b.id);
  const inPeriod = and(
    gte(billEvents.dueOn, period.start),
    lt(billEvents.dueOn, period.end),
    billIds.length > 0 ? inArray(billEvents.billId, billIds) : eq(billEvents.id, ""),
  );

  if (covered) {
    await scoped.insertOrSkip(paydayCover, { accountId, periodStart: period.start });
    if (billIds.length > 0) {
      await scoped.update(
        billEvents,
        { status: "covered", coveredAt: new Date() },
        inPeriod,
        eq(billEvents.status, "upcoming"),
      );
    }
  } else {
    await scoped.delete(
      paydayCover,
      eq(paydayCover.accountId, accountId),
      eq(paydayCover.periodStart, period.start),
    );
    if (billIds.length > 0) {
      await scoped.update(
        billEvents,
        { status: "upcoming", coveredAt: null },
        inPeriod,
        eq(billEvents.status, "covered"),
      );
    }
  }
}
