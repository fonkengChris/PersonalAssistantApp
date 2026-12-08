/**
 * Automatic call logging (Stage 16): what Tasker or MacroDroid posts when a call ends, and how
 * that becomes a logged contact. Automation apps fill in variables as text, so numbers and
 * booleans are accepted as strings too.
 */
import { z } from "zod";
import type { ContactOutcome } from "./contact";

export const WEBHOOK = {
  /** Calls shorter than this (seconds) count as "didn't get through" (ringing, a quick hang-up). */
  minTalkSec: 15,
  /** A call ending further back than this is refused (a stale queue on the phone). */
  maxAgeDays: 7,
  /** Manual and automatic entries this close together (minutes) are the same call. */
  sameCallMinutes: 30,
} as const;

/** "true"/"false"/"1"/"0" (as automation apps send them) or a real boolean. */
const looseBoolean = z.union([
  z.boolean(),
  z
    .enum(["true", "false", "1", "0", "yes", "no"])
    .transform((v) => ["true", "1", "yes"].includes(v)),
]);

/** Whole seconds, as a number or a numeric string ("123"). */
const looseSeconds = z.union([
  z.number().int().min(0).max(86_400),
  z
    .string()
    .trim()
    .regex(/^\d+$/, "Use whole seconds, e.g. 125")
    .transform(Number)
    .pipe(z.number().max(86_400)),
]);

/**
 * When the call ended: an ISO instant ("2026-12-08T19:05:00Z"), or Unix time in seconds (Tasker's
 * %TIMES) or milliseconds, as a number or a string.
 */
const endedAt = z.union([z.number(), z.string().trim()]).transform((v, ctx) => {
  const raw = typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : v;
  const date =
    typeof raw === "number"
      ? new Date(raw > 1e12 ? raw : raw * 1000)
      : /\d{4}-\d{2}-\d{2}T/.test(raw)
        ? new Date(raw)
        : new Date(Number.NaN);
  if (Number.isNaN(date.getTime())) {
    ctx.addIssue({ code: "custom", message: "Use an ISO time or Unix seconds" });
    return z.NEVER;
  }
  return date;
});

/** POST /api/hooks/call-ended. */
export const CallEndedSchema = z
  .object({
    /** The other person's number, in any format ("07700 900123", "+233 24 123 4567"). */
    number: z.string().trim().min(3).max(40),
    direction: z.enum(["in", "out"]),
    /** Seconds you were connected. The best way to tell a real call from no answer. */
    durationSec: looseSeconds.optional(),
    /** Whether the call was picked up, when the duration isn't available. */
    answered: looseBoolean.optional(),
    /** An incoming call you missed. */
    missed: looseBoolean.optional(),
    endedAt: endedAt.optional(),
    channel: z.enum(["phone", "whatsapp"]).default("phone"),
  })
  .refine((v) => v.durationSec !== undefined || v.answered !== undefined || v.missed === true, {
    message: "Send durationSec (or answered, or missed) so the app can tell if you talked",
    path: ["durationSec"],
  });
export type CallEnded = z.output<typeof CallEndedSchema>;
export type CallEndedInput = z.input<typeof CallEndedSchema>;

/** Talked, or nobody got through (a missed incoming call, no answer, a quick hang-up). */
export function callOutcome(
  c: Pick<CallEnded, "durationSec" | "answered" | "missed">,
): ContactOutcome {
  if (c.missed) return "no_answer";
  if (c.durationSec !== undefined) {
    return c.durationSec >= WEBHOOK.minTalkSec ? "reached" : "no_answer";
  }
  return c.answered ? "reached" : "no_answer";
}
