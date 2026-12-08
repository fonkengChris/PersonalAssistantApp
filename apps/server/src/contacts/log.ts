/**
 * Logging a contact and undoing one. Used by the Person screen (manual) and the Tasker webhook
 * (Stage 16), so both move the clock, settle the plan and handle follow-ups the same way.
 * Call these inside a transaction.
 */
import {
  applyContact,
  type ContactChannel,
  type ContactDirection,
  type ContactOutcome,
  type ContactType,
  countsAsContact,
  DEFAULTS,
  localToday,
  WEBHOOK,
} from "@pa/shared";
import { and, desc, eq, gt, gte, inArray, isNull, lte } from "drizzle-orm";
import { contacts, followUps, people, userSettings } from "../db/schema";
import type { Scoped } from "../db/scoped";
import { markDoneForContact, reopenForContact, retryAfterNoAnswer } from "../planner/week";

type Contact = typeof contacts.$inferSelect;
type Person = typeof people.$inferSelect;

export type LogInput = {
  type: ContactType;
  channel: ContactChannel;
  direction: ContactDirection;
  outcome: ContactOutcome;
  note?: string | null;
  durationSec?: number | null;
  at: Date;
  source: "manual" | "tasker";
  /** Follow-ups talked about: ticked off with this contact. */
  followUpsDone?: string[];
  /** Something to bring up next time. */
  followUp?: { text: string; dueAfter?: string | null };
};

const MINUTE = 60_000;

/** Log a contact for `person` and apply everything that follows from it. */
export async function logContact(tx: Scoped, person: Person, input: LogInput, now: Date) {
  const { at, followUpsDone, followUp, ...fields } = input;
  const settings = await tx.findOne(userSettings);
  const percent = settings?.textResetPercent ?? DEFAULTS.textResetPercent;

  const [contact] = await tx.insert(contacts, {
    ...fields,
    personId: person.id,
    at,
    clockBefore: person.clockStartedAt,
    lastContactBefore: person.lastContactAt,
  });
  const last = person.lastContactAt;
  const [updated] = await tx.update(
    people,
    {
      clockStartedAt: applyContact(person.clockStartedAt, person.mode, { ...fields, at }, percent),
      lastContactAt: countsAsContact(fields.outcome) && (!last || at > last) ? at : last,
    },
    eq(people.id, person.id),
  );
  if (!contact || !updated) throw new Error("Logging a contact returned nothing");

  // A real exchange: their planned items this week are done.
  if (countsAsContact(fields.outcome)) {
    await markDoneForContact(
      tx,
      person.id,
      contact.id,
      localToday(now, settings?.timeZone ?? DEFAULTS.timeZone),
    );
  }
  // Follow-ups you talked about are ticked off with this contact, so undo re-opens them.
  if (followUpsDone?.length) {
    await tx.update(
      followUps,
      { doneAt: at, doneContactId: contact.id },
      and(
        inArray(followUps.id, followUpsDone),
        eq(followUps.personId, person.id),
        isNull(followUps.doneAt),
      ),
    );
  }
  if (followUp) {
    await tx.insert(followUps, {
      personId: person.id,
      text: followUp.text,
      dueAfter: followUp.dueAfter ?? null,
      sourceContactId: contact.id,
    });
  }
  // Nobody answered your call: try again in a day or two.
  const retry =
    fields.type === "call" && fields.direction === "out" && fields.outcome === "no_answer"
      ? await retryAfterNoAnswer(tx, now, person.id, contact.id)
      : null;
  return { contact, person: updated, retry };
}

/**
 * Remove a logged contact. When it's the person's latest, their clock and "last spoke" go back
 * to how they were before it; older entries just leave the history. Returns whether the clock
 * was restored.
 */
export async function undoContact(tx: Scoped, contact: Contact): Promise<boolean> {
  // Plan items it marked done are planned again; a retry it planned goes.
  await reopenForContact(tx, contact.id);
  // Follow-ups ticked off with it re-open; ones noted while logging it go.
  await tx.update(
    followUps,
    { doneAt: null, doneContactId: null },
    eq(followUps.doneContactId, contact.id),
  );
  await tx.delete(followUps, eq(followUps.sourceContactId, contact.id));
  await tx.delete(contacts, eq(contacts.id, contact.id));
  const later = await tx.findOne(
    contacts,
    and(eq(contacts.personId, contact.personId), gt(contacts.createdAt, contact.createdAt)),
  );
  if (later || !contact.clockBefore) return false;
  await tx.update(
    people,
    { clockStartedAt: contact.clockBefore, lastContactAt: contact.lastContactBefore },
    eq(people.id, contact.personId),
  );
  return true;
}

/** Call entries for one person and direction, between two instants, newest first. */
function callsBetween(
  tx: Scoped,
  personId: string,
  direction: ContactDirection,
  from: Date,
  to: Date,
) {
  return tx.db
    .select()
    .from(contacts)
    .where(
      tx.owned(
        contacts,
        eq(contacts.personId, personId),
        eq(contacts.type, "call"),
        eq(contacts.direction, direction),
        gte(contacts.at, from),
        lte(contacts.at, to),
      ),
    )
    .orderBy(desc(contacts.at));
}

/**
 * Before a manual call is logged: Tasker may already have logged the same call (you came back
 * from the dialler a few minutes after it ended). That entry is undone so yours replaces it,
 * keeping its duration. Returns the duration to carry over.
 */
export async function replaceAutoLogged(
  tx: Scoped,
  personId: string,
  direction: ContactDirection,
  at: Date,
): Promise<number | null> {
  const [auto] = (
    await callsBetween(
      tx,
      personId,
      direction,
      new Date(at.getTime() - WEBHOOK.sameCallMinutes * MINUTE),
      new Date(at.getTime() + 5 * MINUTE),
    )
  ).filter((c) => c.source === "tasker");
  if (!auto) return null;
  await undoContact(tx, auto);
  return auto.durationSec;
}

/**
 * Before Tasker logs a call: is it already there? Another post of the same call (Tasker
 * retrying) within 2 minutes, or one you logged by hand from shortly before it ended to half
 * an hour after (you log once you're back in the app). A manual entry gets the duration.
 */
export async function findSameCall(
  tx: Scoped,
  personId: string,
  direction: ContactDirection,
  endedAt: Date,
  durationSec: number | null,
): Promise<Contact | null> {
  const nearby = await callsBetween(
    tx,
    personId,
    direction,
    new Date(endedAt.getTime() - 5 * MINUTE),
    new Date(endedAt.getTime() + WEBHOOK.sameCallMinutes * MINUTE),
  );
  const repeat = nearby.find(
    (c) => c.source === "tasker" && Math.abs(c.at.getTime() - endedAt.getTime()) <= 2 * MINUTE,
  );
  if (repeat) return repeat;
  const manual = nearby.find((c) => c.source === "manual");
  if (!manual) return null;
  if (manual.durationSec === null && durationSec !== null) {
    await tx.update(contacts, { durationSec }, eq(contacts.id, manual.id));
  }
  return manual;
}
