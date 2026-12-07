import { date, index, pgTable, primaryKey, text, unique } from "drizzle-orm/pg-core";
import { createdAt, id, userId, utc } from "./columns";
import { schedulerRunStatus } from "./enums";

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: userId(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    deviceLabel: text("device_label"),
    lastSuccessAt: utc("last_success_at"),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/**
 * Send-exactly-once ledger (rule 3): insert before sending; a conflict means it was already sent.
 * `sentAt` is set after the send succeeds.
 */
export const remindersSent = pgTable(
  "reminders_sent",
  {
    id: id(),
    userId: userId(),
    kind: text("kind").notNull(),
    refId: text("ref_id").notNull(),
    scheduledFor: utc("scheduled_for").notNull(),
    sentAt: utc("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.kind, t.refId, t.scheduledFor)],
);

/** Global: cached GOV.UK bank holidays feed. Not user-scoped. */
export const bankHolidays = pgTable(
  "bank_holidays",
  {
    division: text("division").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    title: text("title").notNull(),
  },
  (t) => [primaryKey({ columns: [t.division, t.date] })],
);

/** Global: one row per scheduler job run (rule 5). */
export const schedulerRuns = pgTable(
  "scheduler_runs",
  {
    id: id(),
    job: text("job").notNull(),
    startedAt: utc("started_at").notNull().defaultNow(),
    finishedAt: utc("finished_at"),
    status: schedulerRunStatus("status").notNull().default("running"),
    error: text("error"),
  },
  (t) => [index("scheduler_runs_job_started_idx").on(t.job, t.startedAt)],
);
