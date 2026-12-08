import { type ContactMode, DEFAULTS } from "./defaults";

export const CONTACT_TYPES = ["call", "text", "visit"] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];
export const CONTACT_CHANNELS = ["phone", "sms", "whatsapp", "in_person"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export const CONTACT_DIRECTIONS = ["out", "in"] as const;
export type ContactDirection = (typeof CONTACT_DIRECTIONS)[number];
export const CONTACT_OUTCOMES = ["reached", "message", "no_answer"] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];

/** Which channels go with which type: calls by phone or WhatsApp, texts by SMS or WhatsApp. */
export const CHANNELS_FOR: Record<ContactType, readonly ContactChannel[]> = {
  call: ["phone", "whatsapp"],
  text: ["sms", "whatsapp"],
  visit: ["in_person"],
};

export type ContactEvent = { type: ContactType; outcome: ContactOutcome; at: Date };

/**
 * How a contact counts against the person's clock:
 * - "full": a call or visit where you spoke (either direction), or any text to a text-mode
 *   person. The clock restarts.
 * - "partial": a text (either direction), or a call that ended in a voicemail, to a call-mode
 *   person. It takes off a share of the elapsed time (40% by default).
 * - "none": no answer. Nothing changes (the retry comes from the planner, Stage 15).
 */
export function contactEffect(
  mode: ContactMode,
  c: Pick<ContactEvent, "type" | "outcome">,
): "full" | "partial" | "none" {
  if (c.outcome === "no_answer") return "none";
  const textLike = c.type === "text" || (c.type === "call" && c.outcome === "message");
  if (!textLike) return "full";
  return mode === "text" ? "full" : "partial";
}

/**
 * The person's new `clockStartedAt` after a contact (CLAUDE.md "Due ratio"). The clock
 * never moves backwards, so logging an older contact after a newer one changes nothing.
 */
export function applyContact(
  clockStartedAt: Date,
  mode: ContactMode,
  c: ContactEvent,
  textResetPercent: number = DEFAULTS.textResetPercent,
): Date {
  const effect = contactEffect(mode, c);
  const start = clockStartedAt.getTime();
  const at = c.at.getTime();
  if (effect === "none" || at <= start) return clockStartedAt;
  if (effect === "full") return new Date(at);
  const keep = 1 - textResetPercent / 100;
  return new Date(at - keep * (at - start));
}

/** Whether a contact counts as "last spoke" for display: you reached them or they you. */
export function countsAsContact(outcome: ContactOutcome): boolean {
  return outcome !== "no_answer";
}

/** `https://wa.me/447700900123`: WhatsApp links take the number as digits only. */
export function whatsappLink(e164: string): string {
  return `https://wa.me/${e164.replace(/\D/g, "")}`;
}
