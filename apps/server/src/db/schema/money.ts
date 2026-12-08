import { DEFAULTS } from "@pa/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, updatedAt, userId, utc } from "./columns";
import { billEventStatus, billFrequency, billMethod } from "./enums";

/** Where money leaves from. Names only: never account numbers or card details (rule 9). */
export const bankAccounts = pgTable(
  "bank_accounts",
  {
    id: id(),
    userId: userId(),
    name: text("name").notNull(),
    bank: text("bank"),
    archivedAt: utc("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.userId, t.name)],
);

export const bills = pgTable(
  "bills",
  {
    id: id(),
    userId: userId(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "no action" }),
    name: text("name").notNull(),
    /** Integer pence (rule 10). */
    amountPence: integer("amount_pence").notNull(),
    currency: char("currency", { length: 3 }).notNull().default(DEFAULTS.currency),
    frequency: billFrequency("frequency").notNull(),
    /** Only for frequency = custom: collected every N months. */
    intervalMonths: smallint("interval_months"),
    /** Usual day of the month, 1-31. 29-31 fall on the last day of shorter months (rule 2). */
    collectionDay: smallint("collection_day").notNull(),
    /** First known collection date; anchors which months quarterly/annual/custom bills fall in. */
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    method: billMethod("method").notNull().default("direct_debit"),
    renewalOn: date("renewal_on", { mode: "string" }),
    trialEndsOn: date("trial_ends_on", { mode: "string" }),
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("bills_user_account_idx").on(t.userId, t.accountId),
    check("bills_amount_nonneg", sql`${t.amountPence} >= 0`),
    check("bills_collection_day", sql`${t.collectionDay} between 1 and 31`),
    check(
      "bills_custom_interval",
      sql`(${t.frequency} = 'custom') = (${t.intervalMonths} is not null) and (${t.intervalMonths} is null or ${t.intervalMonths} > 0)`,
    ),
  ],
);

/** One collection of a bill. */
export const billEvents = pgTable(
  "bill_events",
  {
    id: id(),
    userId: userId(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    /** Date from the bill's schedule, before weekend/bank-holiday adjustment. Stable key. */
    nominalOn: date("nominal_on", { mode: "string" }).notNull(),
    /** Actual collection date after moving to the next working day. */
    dueOn: date("due_on", { mode: "string" }).notNull(),
    amountPence: integer("amount_pence").notNull(),
    status: billEventStatus("status").notNull().default("upcoming"),
    coveredAt: utc("covered_at"),
    paidAt: utc("paid_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.billId, t.nominalOn),
    index("bill_events_user_due_idx").on(t.userId, t.dueOn),
    check("bill_events_amount_nonneg", sql`${t.amountPence} >= 0`),
  ],
);

/** The "covered" tick per account per pay period. */
export const paydayCover = pgTable(
  "payday_cover",
  {
    id: id(),
    userId: userId(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "cascade" }),
    /** The payday that starts the period. */
    periodStart: date("period_start", { mode: "string" }).notNull(),
    coveredAt: utc("covered_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.accountId, t.periodStart)],
);

/** Amount history: one row when a bill is created and one each time its amount changes. */
export const billAmountChanges = pgTable(
  "bill_amount_changes",
  {
    id: id(),
    userId: userId(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    amountPence: integer("amount_pence").notNull(),
    changedAt: utc("changed_at").notNull().defaultNow(),
  },
  (t) => [
    index("bill_amount_changes_bill_idx").on(t.billId, t.changedAt),
    check("bill_amount_changes_nonneg", sql`${t.amountPence} >= 0`),
  ],
);
