import { DEFAULT_PAYDAY_RULE, DEFAULTS, type PaydayRule } from "@pa/shared";
import { boolean, jsonb, pgTable, smallint, text, time } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { createdAt, updatedAt } from "./columns";

/** App settings per user. Better Auth owns `user`; everything of ours lives here. */
export const userSettings = pgTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  timeZone: text("time_zone").notNull().default(DEFAULTS.timeZone),
  paydayRule: jsonb("payday_rule").$type<PaydayRule>().notNull().default(DEFAULT_PAYDAY_RULE),
  weeklyTargetMinutes: smallint("weekly_target_minutes")
    .notNull()
    .default(DEFAULTS.weeklyTargetMinutes),
  textResetPercent: smallint("text_reset_percent").notNull().default(DEFAULTS.textResetPercent),
  billWarningDays: smallint("bill_warning_days").notNull().default(DEFAULTS.billWarningDays),
  /** Default lead time for a new to-do's reminder, in minutes. */
  todoRemindBeforeMin: smallint("todo_remind_before_min")
    .notNull()
    .default(DEFAULTS.todoRemindBeforeMin),
  /** Local times (user's time zone) between which no push is sent. */
  quietHoursStart: time("quiet_hours_start").notNull().default("21:30"),
  quietHoursEnd: time("quiet_hours_end").notNull().default("08:00"),
  weeklyEmail: boolean("weekly_email").notNull().default(true),
  /** SHA-256 of the Tasker webhook token (rule 8). The token itself is never stored. */
  webhookTokenHash: text("webhook_token_hash").unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
