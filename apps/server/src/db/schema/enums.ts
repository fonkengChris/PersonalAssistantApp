import { pgEnum } from "drizzle-orm/pg-core";

export const contactMode = pgEnum("contact_mode", ["call", "text"]);
export const contactType = pgEnum("contact_type", ["call", "text", "visit"]);
export const contactChannel = pgEnum("contact_channel", ["phone", "sms", "whatsapp", "in_person"]);
export const contactDirection = pgEnum("contact_direction", ["out", "in"]);
export const contactOutcome = pgEnum("contact_outcome", ["reached", "message", "no_answer"]);
export const contactSource = pgEnum("contact_source", ["manual", "tasker"]);
export const planItemStatus = pgEnum("plan_item_status", ["planned", "done", "skipped", "carried"]);
export const billFrequency = pgEnum("bill_frequency", [
  "monthly",
  "quarterly",
  "annual",
  "custom",
  "once",
]);
export const billMethod = pgEnum("bill_method", ["direct_debit", "standing_order", "manual"]);
export const billEventStatus = pgEnum("bill_event_status", ["upcoming", "covered", "paid"]);
export const schedulerRunStatus = pgEnum("scheduler_run_status", [
  "running",
  "succeeded",
  "failed",
]);
