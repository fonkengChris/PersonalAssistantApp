import { z } from "zod";
import { BILL_FREQUENCIES, BILL_METHODS, type BillFrequency } from "./bills";
import { isIsoDate } from "./dates";
import { CONTACT_MODES } from "./defaults";

/** PATCH /api/circles/:id. Strict: unknown keys (like userId) are rejected. */
export const CircleUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(40),
    defaultRhythmDays: z.number().int().min(1).max(730),
    defaultMode: z.enum(CONTACT_MODES),
    closenessWeight: z.number().min(0.1).max(5),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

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

/** PATCH /api/settings: the parts of settings the app lets you change so far. */
export const SettingsUpdateSchema = z
  .strictObject({
    paydayRule: z.strictObject({
      kind: z.literal("fixed_day"),
      day: z.number().int().min(1).max(31),
      adjust: z.enum(["previous_working_day", "next_working_day"]),
    }),
    billWarningDays: z.number().int().min(1).max(14),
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
