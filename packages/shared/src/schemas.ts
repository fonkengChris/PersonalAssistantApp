import { z } from "zod";
import { BILL_FREQUENCIES, BILL_METHODS, type BillFrequency } from "./bills";
import {
  CHANNELS_FOR,
  CONTACT_CHANNELS,
  CONTACT_DIRECTIONS,
  CONTACT_OUTCOMES,
  CONTACT_TYPES,
} from "./contact";
import { daysInMonth, isIsoDate } from "./dates";
import { CONTACT_MODES } from "./defaults";
import { isTimeZone, normalisePhone } from "./people";
import { REMIND_BEFORE_OPTIONS } from "./todos";

const circleFields = {
  name: z.string().trim().min(1, "Give the circle a name").max(40),
  defaultRhythmDays: z.number().int().min(1).max(730),
  defaultMode: z.enum(CONTACT_MODES),
  closenessWeight: z.number().min(0.1).max(5),
};

/** POST /api/circles. */
export const CircleCreateSchema = z.strictObject(circleFields);
export type CircleCreate = z.infer<typeof CircleCreateSchema>;

/** PATCH /api/circles/:id. Strict: unknown keys (like userId) are rejected. */
export const CircleUpdateSchema = z
  .strictObject({
    ...circleFields,
    /**
     * Also move the circle's people who still use the old default rhythm or mode onto the new
     * one. People with their own rhythm or mode are left alone.
     */
    applyToPeople: z.boolean(),
  })
  .partial()
  .refine(({ applyToPeople: _, ...v }) => Object.keys(v).length > 0, "Nothing to update");

export type CircleUpdate = z.infer<typeof CircleUpdateSchema>;

export const IdParamSchema = z.object({ id: z.uuid() });

const isoDateString = z.string().refine(isIsoDate, "Use a real date (YYYY-MM-DD)");
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Bank accounts are names only: never account numbers or card details (rule 9). */
export const AccountCreateSchema = z.strictObject({
  name: z.string().trim().min(1, "Give the account a name").max(60),
  bank: optionalText(60),
});
export type AccountCreate = z.infer<typeof AccountCreateSchema>;

export const AccountUpdateSchema = AccountCreateSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  "Nothing to update",
);
export type AccountUpdate = z.infer<typeof AccountUpdateSchema>;

const billFields = {
  accountId: z.uuid(),
  name: z.string().trim().min(1, "Give the bill a name").max(80),
  /** Integer pence (rule 10). */
  amountPence: z.number().int().min(0).max(100_000_000),
  frequency: z.enum(BILL_FREQUENCIES),
  /** Only for frequency = custom. */
  intervalMonths: z.number().int().min(1).max(120).nullable().optional(),
  collectionDay: z.number().int().min(1).max(31),
  startsOn: isoDateString,
  method: z.enum(BILL_METHODS).optional(),
  renewalOn: isoDateString.nullable().optional(),
  trialEndsOn: isoDateString.nullable().optional(),
  active: z.boolean().optional(),
  notes: optionalText(500),
};

/** Custom bills need an interval; other frequencies must not have one. */
export const customIntervalOk = (b: {
  frequency?: BillFrequency;
  intervalMonths?: number | null;
}) => (b.frequency === "custom") === (b.intervalMonths != null);

export const BillCreateSchema = z.strictObject(billFields).refine(customIntervalOk, {
  path: ["intervalMonths"],
  message: "Custom bills need 'every N months'; other bills don't",
});
export type BillCreate = z.infer<typeof BillCreateSchema>;

/** PATCH /api/bills/:id. The custom-interval rule is checked against the merged bill on the server. */
export const BillUpdateSchema = z
  .strictObject(billFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type BillUpdate = z.infer<typeof BillUpdateSchema>;

const isRemindBefore = (n: number) => (REMIND_BEFORE_OPTIONS as readonly number[]).includes(n);

/** PATCH /api/settings: the parts of settings the app lets you change so far. */
export const SettingsUpdateSchema = z
  .strictObject({
    paydayRule: z.strictObject({
      kind: z.literal("fixed_day"),
      day: z.number().int().min(1).max(31),
      adjust: z.enum(["previous_working_day", "next_working_day"]),
    }),
    billWarningDays: z.number().int().min(1).max(14),
    todoRemindBeforeMin: z
      .number()
      .int()
      .refine(isRemindBefore, "Pick one of the reminder options"),
    weeklyEmail: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type SettingsUpdate = z.infer<typeof SettingsUpdateSchema>;

/** POST /api/payday/cover: tick (or untick) an account as covered for a pay period. */
export const PaydayCoverSchema = z.strictObject({
  accountId: z.uuid(),
  periodStart: isoDateString,
  covered: z.boolean(),
});
export type PaydayCover = z.infer<typeof PaydayCoverSchema>;

/** POST /api/bill-events/:id/paid: mark a collection you pay yourself as paid (or not). */
export const BillEventPaidSchema = z.strictObject({ paid: z.boolean() });

// ---- People (Stage 9) ----

/**
 * A phone number as typed; normalised to E.164 on the way in (rule 8). Empty means none.
 * Left out of a PATCH, it stays undefined, so the number isn't touched.
 */
const phoneInput = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .optional()
  .transform((s, ctx) => {
    if (s === undefined) return undefined;
    if (s === null || s === "") return null;
    const e164 = normalisePhone(s);
    if (!e164) {
      ctx.addIssue({ code: "custom", message: "That doesn't look like a phone number" });
      return z.NEVER;
    }
    return e164;
  });

const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, "Use a time like 09:00")
  .transform((s) => s.slice(0, 5));

const personFields = {
  name: z.string().trim().min(1, "What do you call them?").max(80),
  circleId: z.uuid(),
  phone: phoneInput,
  whatsapp: phoneInput,
  /** Defaults to the circle's rhythm and mode when left out on create. */
  rhythmDays: z.number().int().min(1).max(730),
  mode: z.enum(CONTACT_MODES),
  expectedCallMinutes: z.number().int().min(1).max(240),
  timeZone: z.string().refine(isTimeZone, "Pick a time zone from the list"),
  acceptableStart: clockTime,
  acceptableEnd: clockTime,
  birthMonth: z.number().int().min(1).max(12).nullable(),
  birthDay: z.number().int().min(1).max(31).nullable(),
  birthYear: z.number().int().min(1900).max(2100).nullable(),
  anniversaryMonth: z.number().int().min(1).max(12).nullable(),
  anniversaryDay: z.number().int().min(1).max(31).nullable(),
  notes: optionalText(2000),
};

type PersonShape = {
  acceptableStart?: string;
  acceptableEnd?: string;
  birthMonth?: number | null;
  birthDay?: number | null;
  birthYear?: number | null;
  anniversaryMonth?: number | null;
  anniversaryDay?: number | null;
};

const dayFits = (month: number, day: number, year?: number | null) =>
  day <= daysInMonth(year ?? 2000, month); // no year: allow 29 Feb

/**
 * Checks that span fields: hours run forwards within a day, and birthday/anniversary month
 * and day come together and make a real date. Returns a friendly message, or null when fine.
 * Used on the parsed body for create, and on the merged person for PATCH.
 */
export function personProblem(p: PersonShape): string | null {
  if (
    p.acceptableStart &&
    p.acceptableEnd &&
    p.acceptableStart.slice(0, 5) >= p.acceptableEnd.slice(0, 5)
  ) {
    return "Their good hours need to end after they start.";
  }
  if ((p.birthMonth == null) !== (p.birthDay == null)) return "A birthday needs a day and a month.";
  if (
    p.birthMonth != null &&
    p.birthDay != null &&
    !dayFits(p.birthMonth, p.birthDay, p.birthYear)
  ) {
    return "That birthday isn't a real date.";
  }
  if (p.birthYear != null && p.birthMonth == null) return "A birth year needs a day and month too.";
  if ((p.anniversaryMonth == null) !== (p.anniversaryDay == null)) {
    return "An anniversary needs a day and a month.";
  }
  if (
    p.anniversaryMonth != null &&
    p.anniversaryDay != null &&
    !dayFits(p.anniversaryMonth, p.anniversaryDay)
  ) {
    return "That anniversary isn't a real date.";
  }
  return null;
}

const personRefine = <S extends z.ZodType<PersonShape>>(schema: S) =>
  schema.superRefine((v, ctx) => {
    const problem = personProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

/** POST /api/people. Only name and circle are required; the rest come from the circle or defaults. */
export const PersonCreateSchema = personRefine(
  z.strictObject({
    ...personFields,
    rhythmDays: personFields.rhythmDays.optional(),
    mode: personFields.mode.optional(),
    expectedCallMinutes: personFields.expectedCallMinutes.optional(),
    timeZone: personFields.timeZone.optional(),
    acceptableStart: personFields.acceptableStart.optional(),
    acceptableEnd: personFields.acceptableEnd.optional(),
    birthMonth: personFields.birthMonth.optional(),
    birthDay: personFields.birthDay.optional(),
    birthYear: personFields.birthYear.optional(),
    anniversaryMonth: personFields.anniversaryMonth.optional(),
    anniversaryDay: personFields.anniversaryDay.optional(),
  }),
);
export type PersonCreate = z.input<typeof PersonCreateSchema>;

/** PATCH /api/people/:id. Cross-field rules are checked against the merged person on the server. */
export const PersonUpdateSchema = z
  .strictObject(personFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type PersonUpdate = z.input<typeof PersonUpdateSchema>;

/** POST /api/people/import: contacts picked on the phone, all into one circle to start with. */
export const PeopleImportSchema = z.strictObject({
  circleId: z.uuid(),
  people: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(80),
        phone: phoneInput,
        whatsapp: phoneInput,
      }),
    )
    .min(1)
    .max(500),
});
export type PeopleImport = z.input<typeof PeopleImportSchema>;

/** POST /api/people/circle: move several people into a circle at once. */
export const PeopleMoveSchema = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(500),
  circleId: z.uuid(),
  /** Also take the new circle's rhythm and mode (the usual choice). */
  useCircleRhythm: z.boolean(),
});
export type PeopleMove = z.infer<typeof PeopleMoveSchema>;

// ---- Follow-ups (Stage 15) ----

const followUpFields = {
  /** What to bring up, e.g. "Ask how the interview went". */
  text: z.string().trim().min(1, "What would you like to follow up on?").max(200),
  /** Bring it up from this local date on; null for "next time we talk" (no boost). */
  dueAfter: isoDateString.nullable().optional(),
};

/** POST /api/people/:id/follow-ups. */
export const FollowUpCreateSchema = z.strictObject(followUpFields);
export type FollowUpCreate = z.input<typeof FollowUpCreateSchema>;

/** PATCH /api/follow-ups/:id: edit it, or tick it off (done: true) and back. */
export const FollowUpUpdateSchema = z
  .strictObject({ ...followUpFields, done: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type FollowUpUpdate = z.input<typeof FollowUpUpdateSchema>;

// ---- Contacts (Stage 10) ----

/** POST /api/people/:id/contacts: log a call, text or visit. */
export const ContactCreateSchema = z
  .strictObject({
    type: z.enum(CONTACT_TYPES),
    channel: z.enum(CONTACT_CHANNELS),
    direction: z.enum(CONTACT_DIRECTIONS),
    outcome: z.enum(CONTACT_OUTCOMES),
    note: optionalText(1000),
    /** When it happened (ISO instant); defaults to now. */
    at: z.iso.datetime({ offset: true }).optional(),
    /** Follow-ups you talked about: ticked off with this contact (Stage 15). */
    followUpsDone: z.array(z.uuid()).max(20).optional(),
    /** Something to bring up next time, noted while logging. */
    followUp: z.strictObject(followUpFields).optional(),
  })
  .refine((c) => CHANNELS_FOR[c.type].includes(c.channel), {
    path: ["channel"],
    message: "That channel doesn't go with that kind of contact",
  })
  .refine((c) => c.type !== "visit" || c.outcome === "reached", {
    path: ["outcome"],
    message: "A visit is always a meeting",
  });
export type ContactCreate = z.input<typeof ContactCreateSchema>;

// ---- Weekly time slots (Stage 12) ----

const slotFields = {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  weekday: z.number().int().min(1).max(7),
  /** Start in your time zone. */
  startTime: clockTime,
  lengthMin: z.number().int().min(5, "At least 5 minutes").max(480, "At most 8 hours"),
  allowedModes: z
    .array(z.enum(CONTACT_MODES))
    .min(1, "Choose calls, messages or both")
    .max(2)
    .refine((m) => new Set(m).size === m.length, "Each kind only once"),
  active: z.boolean(),
};

/** POST /api/slots. */
export const SlotCreateSchema = z.strictObject({
  ...slotFields,
  active: slotFields.active.optional(),
});
export type SlotCreate = z.input<typeof SlotCreateSchema>;

/** PATCH /api/slots/:id. */
export const SlotUpdateSchema = z
  .strictObject(slotFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type SlotUpdate = z.input<typeof SlotUpdateSchema>;

// ---- Weekly plan (Stage 13) ----

/** PATCH /api/plan/items/:id: move to another slot this week, and/or swap in someone else. */
export const PlanItemChangeSchema = z
  .strictObject({ slotId: z.uuid(), occursOn: isoDateString, personId: z.uuid() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change")
  .refine(
    (v) => (v.slotId === undefined) === (v.occursOn === undefined),
    "Move needs both slot and date",
  );
export type PlanItemChange = z.infer<typeof PlanItemChangeSchema>;

/** POST /api/plan/skip-slot: skip everyone in one slot occurrence. */
export const PlanSkipSlotSchema = z.strictObject({ slotId: z.uuid(), occursOn: isoDateString });

// ---- To-dos ----

const todoFields = {
  /** What to do, e.g. "Book the MOT". */
  title: z.string().trim().min(1, "What would you like to do?").max(200),
  notes: optionalText(1000),
  /** When, as a local date and time in the user's time zone. */
  date: isoDateString,
  time: clockTime,
  /** Minutes before the to-do that the reminder goes out (0 = at the time). */
  remindBeforeMin: z.number().int().refine(isRemindBefore, "Pick one of the reminder options"),
};

/** POST /api/todos. `remindBeforeMin` defaults to the user's setting. */
export const TodoCreateSchema = z.strictObject({
  ...todoFields,
  remindBeforeMin: todoFields.remindBeforeMin.optional(),
});
export type TodoCreate = z.input<typeof TodoCreateSchema>;

/** PATCH /api/todos/:id: edit it, or tick it off (done: true) and back. Date and time go together. */
export const TodoUpdateSchema = z
  .strictObject({ ...todoFields, done: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine((v) => (v.date === undefined) === (v.time === undefined), {
    path: ["time"],
    message: "Change the date and time together",
  });
export type TodoUpdate = z.input<typeof TodoUpdateSchema>;

/** An admin adds someone: they choose their own password from the link they're sent. */
export const AdminUserCreateSchema = z.strictObject({
  name: z.string().trim().min(1, "Add their name.").max(100),
  email: z.string().trim().toLowerCase().pipe(z.email("That doesn't look like an email address.")),
});
