import { DEFAULTS } from "@pa/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  real,
  smallint,
  text,
  time,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, updatedAt, userId, utc } from "./columns";
import {
  contactChannel,
  contactDirection,
  contactMode,
  contactOutcome,
  contactSource,
  contactType,
  planItemStatus,
} from "./enums";

export const circles = pgTable(
  "circles",
  {
    id: id(),
    userId: userId(),
    name: text("name").notNull(),
    defaultRhythmDays: smallint("default_rhythm_days").notNull(),
    defaultMode: contactMode("default_mode").notNull(),
    closenessWeight: real("closeness_weight").notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.userId, t.name),
    check("circles_rhythm_positive", sql`${t.defaultRhythmDays} > 0`),
  ],
);

export const people = pgTable(
  "people",
  {
    id: id(),
    userId: userId(),
    circleId: uuid("circle_id")
      .notNull()
      .references(() => circles.id, { onDelete: "no action" }),
    name: text("name").notNull(),
    /** E.164, e.g. +447700900123 (rule 8). */
    phoneE164: text("phone_e164"),
    whatsappE164: text("whatsapp_e164"),
    timeZone: text("time_zone").notNull().default(DEFAULTS.timeZone),
    /** Acceptable hours in the person's local time. */
    acceptableStart: time("acceptable_start").notNull().default(DEFAULTS.acceptableHours.start),
    acceptableEnd: time("acceptable_end").notNull().default(DEFAULTS.acceptableHours.end),
    rhythmDays: smallint("rhythm_days").notNull(),
    mode: contactMode("mode").notNull(),
    expectedCallMinutes: smallint("expected_call_minutes")
      .notNull()
      .default(DEFAULTS.expectedCallMinutes),
    /** Birthdays and anniversaries often come without a year, so month and day are separate. */
    birthMonth: smallint("birth_month"),
    birthDay: smallint("birth_day"),
    birthYear: smallint("birth_year"),
    anniversaryMonth: smallint("anniversary_month"),
    anniversaryDay: smallint("anniversary_day"),
    notes: text("notes"),
    /** The one clock: due ratio = (now - clockStartedAt) / rhythmDays. */
    clockStartedAt: utc("clock_started_at").notNull(),
    /** Display only; the planner uses clockStartedAt. */
    lastContactAt: utc("last_contact_at"),
    archivedAt: utc("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("people_user_circle_idx").on(t.userId, t.circleId),
    index("people_user_phone_idx").on(t.userId, t.phoneE164),
    check("people_rhythm_positive", sql`${t.rhythmDays} > 0`),
    check(
      "people_phone_e164",
      sql`${t.phoneE164} is null or ${t.phoneE164} ~ '^\\+[1-9][0-9]{6,14}$'`,
    ),
    check(
      "people_whatsapp_e164",
      sql`${t.whatsappE164} is null or ${t.whatsappE164} ~ '^\\+[1-9][0-9]{6,14}$'`,
    ),
    check(
      "people_birthday_valid",
      sql`(${t.birthMonth} is null) = (${t.birthDay} is null) and (${t.birthMonth} is null or (${t.birthMonth} between 1 and 12 and ${t.birthDay} between 1 and 31))`,
    ),
    check(
      "people_anniversary_valid",
      sql`(${t.anniversaryMonth} is null) = (${t.anniversaryDay} is null) and (${t.anniversaryMonth} is null or (${t.anniversaryMonth} between 1 and 12 and ${t.anniversaryDay} between 1 and 31))`,
    ),
  ],
);

export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    userId: userId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    type: contactType("type").notNull(),
    channel: contactChannel("channel").notNull(),
    direction: contactDirection("direction").notNull(),
    outcome: contactOutcome("outcome").notNull(),
    durationSec: integer("duration_sec"),
    note: text("note"),
    at: utc("at").notNull(),
    source: contactSource("source").notNull().default("manual"),
    /** The person's clock and "last spoke" before this contact, so it can be undone. */
    clockBefore: utc("clock_before"),
    lastContactBefore: utc("last_contact_before"),
    createdAt: createdAt(),
  },
  (t) => [
    index("contacts_user_person_at_idx").on(t.userId, t.personId, t.at),
    check("contacts_duration_nonneg", sql`${t.durationSec} is null or ${t.durationSec} >= 0`),
  ],
);

export const followUps = pgTable(
  "follow_ups",
  {
    id: id(),
    userId: userId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** Local date after which the follow-up boosts the person. */
    dueAfter: date("due_after", { mode: "string" }),
    doneAt: utc("done_at"),
    /** The contact it was noted while logging; undoing that contact removes it. */
    sourceContactId: uuid("source_contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    /** The contact it was ticked off with; undoing that contact re-opens it. */
    doneContactId: uuid("done_contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [index("follow_ups_user_person_idx").on(t.userId, t.personId)],
);

export const timeSlots = pgTable(
  "time_slots",
  {
    id: id(),
    userId: userId(),
    /** ISO weekday: 1 = Monday ... 7 = Sunday. */
    weekday: smallint("weekday").notNull(),
    /** Start time in the user's time zone. */
    startTime: time("start_time").notNull(),
    lengthMin: smallint("length_min").notNull(),
    allowedModes: contactMode("allowed_modes").array().notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("time_slots_user_idx").on(t.userId),
    check("time_slots_weekday", sql`${t.weekday} between 1 and 7`),
    check("time_slots_length_positive", sql`${t.lengthMin} > 0`),
  ],
);

export const planItems = pgTable(
  "plan_items",
  {
    id: id(),
    userId: userId(),
    slotId: uuid("slot_id")
      .notNull()
      .references(() => timeSlots.id, { onDelete: "cascade" }),
    /** Local date (user's time zone) of this slot occurrence. */
    occursOn: date("occurs_on", { mode: "string" }).notNull(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    mode: contactMode("mode").notNull(),
    status: planItemStatus("status").notNull().default("planned"),
    position: smallint("position").notNull().default(0),
    /** Set when this item was carried over from a skipped one. */
    carriedFromId: uuid("carried_from_id"),
    /** The logged contact that marked this item done; undoing the contact re-opens it. */
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    /**
     * Set on a retry planned after a call nobody answered (Stage 15). Like a carry-over, it
     * doesn't stop the planner filling the rest of its slot; undoing that call removes it.
     */
    retryContactId: uuid("retry_contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.slotId, t.occursOn, t.personId),
    index("plan_items_user_occurs_idx").on(t.userId, t.occursOn),
  ],
);
