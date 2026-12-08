/**
 * The weekly plan (Stage 13): fills each slot occurrence in the coming 7 days with people,
 * stored in plan_items, and builds the Today and This week views.
 *
 * Planning walks the occurrences in time order. Each person's clock is simulated forward as
 * they're planned (a call restarts it, a message takes its share off), so nobody is
 * double-booked and short rhythms can come up twice in a week.
 *
 * Occurrences that already have planned items are left alone (your moves and swaps stick);
 * empty ones, or ones holding only people carried over, are (re)filled each time the plan is
 * opened, so people who become due get picked up.
 * "Re-plan the rest of the week" clears planned items in upcoming occurrences first.
 *
 * Stage 15 adds context (follow-ups, the note from last time), retries after a call nobody
 * answered, and noticing a repeated shortfall.
 */
import {
  addDays,
  applyContact,
  type Boosts,
  boostsFor,
  type ContactMode,
  DEFAULTS,
  dueRatio,
  dueStatus,
  fillSlot,
  followUpDue,
  type Interval,
  type IsoDate,
  isoWeekday,
  localToday,
  minutesOf,
  needsTextInstead,
  occasionPhrase,
  overlapWithHours,
  PLANNER,
  type PlannerPerson,
  type SlotOccurrence,
  scoreCandidates,
  shortfall,
  slotWindow,
  upcomingOccasions,
} from "@pa/shared";
import { desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  circles,
  contacts,
  followUps,
  people,
  planItems,
  timeSlots,
  userSettings,
} from "../db/schema";
import { type Scoped, scopedTransaction } from "../db/scoped";

const PLAN_DAYS = 7;
/** How far ahead to look when deciding a call-mode person needs a message instead. */
const LOOKAHEAD_DAYS = 14;

type Item = typeof planItems.$inferSelect;
type PersonRow = typeof people.$inferSelect;
type SlotRow = typeof timeSlots.$inferSelect;
type FollowUpRow = typeof followUps.$inferSelect;

/** Carried over or a retry: such items don't stop the planner filling the rest of a slot. */
const isExtra = (i: Pick<Item, "carriedFromId" | "retryContactId">) =>
  i.carriedFromId !== null || i.retryContactId !== null;

export type Occurrence = {
  key: string;
  slotId: string;
  occursOn: IsoDate;
  slot: SlotOccurrence;
  window: Interval;
};

const occKey = (slotId: string, occursOn: string) => `${slotId}|${occursOn}`;

function occurrence(s: SlotRow, occursOn: IsoDate, timeZone: string): Occurrence {
  const slot: SlotOccurrence = {
    occursOn,
    startTime: s.startTime.slice(0, 5),
    lengthMin: s.lengthMin,
    allowedModes: s.allowedModes,
  };
  return {
    key: occKey(s.id, occursOn),
    slotId: s.id,
    occursOn,
    slot,
    window: slotWindow(slot, timeZone),
  };
}

/** Everything the planner needs for one user, read through their scoped access (rule 4). */
async function loadContext(scoped: Scoped, now: Date) {
  const settings = await scoped.findOne(userSettings);
  const timeZone = settings?.timeZone ?? DEFAULTS.timeZone;
  const textResetPercent = settings?.textResetPercent ?? DEFAULTS.textResetPercent;
  const today = localToday(now, timeZone);

  const [rows, circleRows, slotRows, items, lastContacts, openFollowUps, lastNotes] =
    await Promise.all([
      scoped.findMany(people, isNull(people.archivedAt)),
      scoped.findMany(circles),
      scoped.findMany(timeSlots),
      // Two weeks back: planned items whose slot has passed, and the shortfall check.
      scoped.findMany(planItems, gte(planItems.occursOn, addDays(today, -14))),
      scoped.db
        .selectDistinctOn([contacts.personId], {
          personId: contacts.personId,
          direction: contacts.direction,
          outcome: contacts.outcome,
          type: contacts.type,
          at: contacts.at,
        })
        .from(contacts)
        .where(scoped.owned(contacts))
        .orderBy(contacts.personId, desc(contacts.at), desc(contacts.createdAt)),
      scoped.findMany(followUps, isNull(followUps.doneAt)),
      // "Last time you talked about...": the newest contact with a note.
      scoped.db
        .selectDistinctOn([contacts.personId], {
          personId: contacts.personId,
          note: contacts.note,
          at: contacts.at,
        })
        .from(contacts)
        .where(scoped.owned(contacts, isNotNull(contacts.note)))
        .orderBy(contacts.personId, desc(contacts.at), desc(contacts.createdAt)),
    ]);

  const weight = new Map(circleRows.map((c) => [c.id, c.closenessWeight]));
  const circleName = new Map(circleRows.map((c) => [c.id, c.name]));
  /** Each circle's place in the user's order (0 = closest): picks its colour in the app. */
  const circleRank = new Map(
    [...circleRows]
      .sort((a, b) => a.sortOrder - b.sortOrder || b.closenessWeight - a.closenessWeight)
      .map((c, i) => [c.id, i]),
  );
  // "Missed call from them": their call is the latest thing between you, unanswered.
  const missed = new Set(
    lastContacts
      .filter((c) => c.type === "call" && c.direction === "in" && c.outcome === "no_answer")
      .map((c) => c.personId),
  );
  // "No answer": your call is the latest thing between you, unanswered. Retried from tomorrow.
  const noAnswerOn = new Map(
    lastContacts
      .filter((c) => c.type === "call" && c.direction === "out" && c.outcome === "no_answer")
      .map((c) => [c.personId, localToday(c.at, timeZone)]),
  );
  const followUpsOf = new Map<string, FollowUpRow[]>();
  for (const f of openFollowUps) {
    const list = followUpsOf.get(f.personId) ?? [];
    list.push(f);
    followUpsOf.set(f.personId, list);
  }
  for (const list of followUpsOf.values()) {
    list.sort(
      (a, b) =>
        (a.dueAfter ?? "").localeCompare(b.dueAfter ?? "") ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }
  const followUpFrom = (personId: string) =>
    followUpsOf.get(personId)?.find((f) => f.dueAfter !== null)?.dueAfter ?? null;
  const lastNote = new Map(
    lastNotes.map((n) => [n.personId, { text: n.note ?? "", at: n.at }] as const),
  );
  const planner = new Map<string, PlannerPerson>(
    rows.map((p) => [
      p.id,
      {
        id: p.id,
        mode: p.mode,
        rhythmDays: p.rhythmDays,
        clockStartedAt: p.clockStartedAt,
        closenessWeight: weight.get(p.circleId) ?? 1,
        expectedCallMinutes: p.expectedCallMinutes,
        timeZone: p.timeZone,
        acceptableStart: p.acceptableStart,
        acceptableEnd: p.acceptableEnd,
        birthMonth: p.birthMonth,
        birthDay: p.birthDay,
        anniversaryMonth: p.anniversaryMonth,
        anniversaryDay: p.anniversaryDay,
        missedCall: missed.has(p.id),
        followUpFrom: followUpFrom(p.id),
        noAnswerOn: noAnswerOn.get(p.id) ?? null,
      },
    ]),
  );

  const slotById = new Map(slotRows.map((s) => [s.id, s]));
  const occurrences: Occurrence[] = [];
  for (let d = 0; d < LOOKAHEAD_DAYS; d++) {
    const date = addDays(today, d);
    for (const s of slotRows) {
      if (s.active && s.weekday === isoWeekday(date))
        occurrences.push(occurrence(s, date, timeZone));
    }
  }
  occurrences.sort((a, b) => a.window.start.getTime() - b.window.start.getTime());
  const lastPlanDay = addDays(today, PLAN_DAYS - 1);
  const planOccurrences = occurrences.filter((o) => o.occursOn <= lastPlanDay);

  /** Any occurrence an item points at, including past ones and paused slots. */
  const occurrenceOf = (item: Pick<Item, "slotId" | "occursOn">): Occurrence | null => {
    const s = slotById.get(item.slotId);
    return s ? occurrence(s, item.occursOn, timeZone) : null;
  };

  return {
    timeZone,
    textResetPercent,
    today,
    lastPlanDay,
    rows,
    byId: new Map(rows.map((p) => [p.id, p])),
    circleName,
    circleRank,
    planner,
    occurrences,
    planOccurrences,
    items,
    occurrenceOf,
    followUpsOf,
    lastNote,
  };
}

type Context = Awaited<ReturnType<typeof loadContext>>;

/** One user's plan is built by one request at a time (Today and This week may load together). */
async function lockPlan(tx: Scoped) {
  await tx.db.execute(sql`select pg_advisory_xact_lock(hashtext(${`plan:${tx.userId}`}))`);
}

/** Whether a slot occurrence suits this person in this mode. */
function suits(o: Occurrence, p: PlannerPerson, mode: ContactMode): boolean {
  if (!o.slot.allowedModes.includes(mode)) return false;
  const overlap = overlapWithHours(o.window, p);
  if (!overlap) return false;
  return mode === "text" || minutesOf(overlap) >= p.expectedCallMinutes;
}

/**
 * Skip an item and carry the person into the next upcoming occurrence in the week that suits
 * them, unless it was already carried once, they're already planned in a later slot, or every
 * suitable slot has its backlog full
 * (PLANNER.carryCap carried people each). Uncarried, they go back in the pool: their clock
 * still brings them up again.
 */
async function skipAndCarry(tx: Scoped, ctx: Context, item: Item, now: Date) {
  const person = ctx.planner.get(item.personId);
  // Already in a slot still to come this week: no need to carry them as well.
  const alreadyPlanned = ctx.items.some((i) => {
    if (i.id === item.id || i.personId !== item.personId || i.status !== "planned") return false;
    const o = ctx.occurrenceOf(i);
    return !!o && o.window.start > now && o.occursOn <= ctx.lastPlanDay;
  });
  const target =
    item.carriedFromId || !person || alreadyPlanned
      ? undefined
      : ctx.planOccurrences.find((o) => {
          if (o.window.start <= now || o.key === occKey(item.slotId, item.occursOn)) return false;
          const here = ctx.items.filter((i) => occKey(i.slotId, i.occursOn) === o.key);
          if (here.some((i) => i.personId === item.personId)) return false;
          if (here.filter((i) => isExtra(i) && i.status === "planned").length >= PLANNER.carryCap) {
            return false;
          }
          return suits(o, person, item.mode);
        });

  if (!target) {
    await tx.update(planItems, { status: "skipped" }, eq(planItems.id, item.id));
    item.status = "skipped";
    return null;
  }
  await tx.update(planItems, { status: "carried" }, eq(planItems.id, item.id));
  item.status = "carried";
  const [carried] = await tx.insertOrSkip(planItems, {
    slotId: target.slotId,
    occursOn: target.occursOn,
    personId: item.personId,
    mode: item.mode,
    status: "planned",
    position: 100,
    carriedFromId: item.id,
  });
  if (carried) ctx.items.push(carried);
  return target;
}

/** A simulated contact: what the person's clock would be if this item happens. */
function simulate(
  ctx: Context,
  clocks: Map<string, Date>,
  item: { personId: string; mode: ContactMode },
  at: Date,
) {
  const p = ctx.planner.get(item.personId);
  if (!p) return;
  const from = clocks.get(p.id) ?? p.clockStartedAt;
  clocks.set(
    p.id,
    applyContact(from, p.mode, { type: item.mode, outcome: "reached", at }, ctx.textResetPercent),
  );
}

/**
 * Makes sure the coming week is planned: carries over people from slots that passed without
 * being done or skipped, then fills upcoming occurrences that have nothing but carried people.
 */
export async function ensureWeekPlan(scoped: Scoped, now: Date, { replan = false } = {}) {
  await scopedTransaction(scoped, async (tx) => {
    await lockPlan(tx);
    let ctx = await loadContext(tx, now);

    if (replan) {
      const upcoming = ctx.items.filter((i) => {
        const o = ctx.occurrenceOf(i);
        return i.status === "planned" && !isExtra(i) && o && o.window.start > now;
      });
      if (upcoming.length > 0) {
        await tx.delete(
          planItems,
          inArray(
            planItems.id,
            upcoming.map((i) => i.id),
          ),
        );
        ctx = await loadContext(tx, now);
      }
    }

    // Slots that ended with people still planned: treat as skipped, and carry them over first,
    // so they go to the nearest suitable slot rather than wait for a fresh plan.
    for (const i of [...ctx.items]) {
      const o = ctx.occurrenceOf(i);
      if (i.status === "planned" && o && o.window.end <= now) await skipAndCarry(tx, ctx, i, now);
    }

    const clocks = new Map<string, Date>();
    const byOcc = new Map<string, Item[]>();
    for (const i of ctx.items) {
      const list = byOcc.get(occKey(i.slotId, i.occursOn)) ?? [];
      list.push(i);
      byOcc.set(occKey(i.slotId, i.occursOn), list);
    }
    const upcomingCalls = ctx.occurrences.map((o) => ({
      window: o.window,
      allowedModes: o.slot.allowedModes,
    }));
    const minutesOfItem = (i: Item) =>
      i.mode === "call"
        ? (ctx.planner.get(i.personId)?.expectedCallMinutes ?? 0)
        : PLANNER.textMinutes;

    for (const o of ctx.planOccurrences) {
      const existing = byOcc.get(o.key) ?? [];
      for (const i of existing) {
        if (i.status === "planned" && o.window.start > now)
          simulate(ctx, clocks, i, o.window.start);
      }
      // A slot you've planned (or changed) stays as it is. One holding only people carried
      // over is still filled around them.
      if (existing.some((i) => !isExtra(i))) continue;
      if (o.window.end <= now) continue;
      const carriedMinutes = existing
        .filter((i) => i.status === "planned")
        .reduce((sum, i) => sum + minutesOfItem(i), 0);
      const lengthMin = o.slot.lengthMin - carriedMinutes;
      if (lengthMin <= 0) continue;

      const at = o.window.start > now ? o.window.start : now;
      const here = new Set(existing.map((i) => i.personId));
      const virtual = [...ctx.planner.values()]
        .filter((p) => !here.has(p.id))
        .map((p) => {
          const clock = clocks.get(p.id);
          if (!clock) return p;
          // Already planned this week: that contact covers their follow-up, retry, missed
          // call or occasion, so only their clock can bring them up again.
          return {
            ...p,
            clockStartedAt: clock,
            followUpFrom: null,
            noAnswerOn: null,
            missedCall: false,
            birthMonth: null,
            anniversaryMonth: null,
          };
        });
      const byIdVirtual = new Map(virtual.map((p) => [p.id, p]));
      const filled = fillSlot(
        { ...o.slot, lengthMin },
        o.window,
        scoreCandidates(virtual, at, o.occursOn),
        {
          textInstead: (id) => {
            const p = byIdVirtual.get(id);
            return !!p && needsTextInstead(p, upcomingCalls, at);
          },
        },
      );
      if (filled.items.length === 0) continue;
      const inserted = await tx.insertOrSkip(
        planItems,
        filled.items.map((it, position) => ({
          slotId: o.slotId,
          occursOn: o.occursOn,
          personId: it.personId,
          mode: it.mode,
          status: "planned" as const,
          position,
        })),
      );
      ctx.items.push(...inserted);
      for (const i of inserted) simulate(ctx, clocks, i, o.window.start);
    }
  });
}

/** Skip one planned item (carrying the person over if there's room). */
export async function skipItem(scoped: Scoped, now: Date, id: string) {
  return scopedTransaction(scoped, async (tx) => {
    await lockPlan(tx);
    const ctx = await loadContext(tx, now);
    const item = ctx.items.find((i) => i.id === id);
    if (item?.status !== "planned") return null;
    const carriedTo = await skipAndCarry(tx, ctx, item, now);
    return {
      carriedTo: carriedTo ? { slotId: carriedTo.slotId, occursOn: carriedTo.occursOn } : null,
    };
  });
}

/** Skip every planned item in one occurrence ("not this evening"). */
export async function skipOccurrence(scoped: Scoped, now: Date, slotId: string, occursOn: string) {
  return scopedTransaction(scoped, async (tx) => {
    await lockPlan(tx);
    const ctx = await loadContext(tx, now);
    const items = ctx.items.filter(
      (i) => i.slotId === slotId && i.occursOn === occursOn && i.status === "planned",
    );
    let carried = 0;
    for (const i of items) if (await skipAndCarry(tx, ctx, i, now)) carried++;
    return { skipped: items.length, carried };
  });
}

/**
 * Move an item to another occurrence this week, or swap in someone else. Returns an error
 * message (for a 400/404/409) or the updated item.
 */
export async function changeItem(
  scoped: Scoped,
  now: Date,
  id: string,
  change: { slotId?: string; occursOn?: string; personId?: string },
): Promise<{ error: string; status: 400 | 404 | 409 } | { item: Item }> {
  return scopedTransaction(scoped, async (tx) => {
    await lockPlan(tx);
    const ctx = await loadContext(tx, now);
    const item = ctx.items.find((i) => i.id === id);
    if (!item) return { error: "That plan item wasn't found.", status: 404 as const };
    if (item.status !== "planned") {
      return { error: "Only planned items can be changed.", status: 400 as const };
    }
    const key = occKey(change.slotId ?? item.slotId, change.occursOn ?? item.occursOn);
    const target = ctx.planOccurrences.find((o) => o.key === key);
    if (!target || target.window.end <= now) {
      return { error: "Pick a slot that's still to come this week.", status: 400 as const };
    }
    const personId = change.personId ?? item.personId;
    const person = ctx.planner.get(personId);
    if (!person) return { error: "That person wasn't found.", status: 404 as const };
    if (
      ctx.items.some(
        (i) => i.id !== id && i.personId === personId && occKey(i.slotId, i.occursOn) === key,
      )
    ) {
      return { error: "They're already in that slot.", status: 409 as const };
    }
    if (personId !== item.personId) {
      const inPlan = new Set(ctx.planOccurrences.map((o) => o.key));
      const busy = ctx.items.some(
        (i) =>
          i.personId === personId &&
          (i.status === "planned" || i.status === "done") &&
          inPlan.has(occKey(i.slotId, i.occursOn)),
      );
      if (busy) return { error: "They're already planned this week.", status: 409 as const };
    }
    // Their usual mode if the slot allows it, else a message.
    const mode: ContactMode | null = target.slot.allowedModes.includes(person.mode)
      ? person.mode
      : target.slot.allowedModes.includes("text")
        ? "text"
        : null;
    if (!mode)
      return {
        error: "That slot is for calls only, and they're down for messages.",
        status: 400 as const,
      };

    const [row] = await tx.update(
      planItems,
      { slotId: target.slotId, occursOn: target.occursOn, personId, mode },
      eq(planItems.id, id),
    );
    if (!row) return { error: "That plan item wasn't found.", status: 404 as const };
    return { item: row };
  });
}

/**
 * When a contact is logged, it settles the person's planned items up to today, or, if they're
 * only planned later in the week, the next one. Later items (someone on a short rhythm) stay.
 */
export async function markDoneForContact(
  scoped: Scoped,
  personId: string,
  contactId: string,
  today: IsoDate,
) {
  const open = await scoped.findMany(
    planItems,
    eq(planItems.personId, personId),
    eq(planItems.status, "planned"),
    gte(planItems.occursOn, addDays(today, -7)),
  );
  open.sort((a, b) => a.occursOn.localeCompare(b.occursOn));
  const upToToday = open.filter((i) => i.occursOn <= today);
  const settle = upToToday.length > 0 ? upToToday : open.slice(0, 1);
  if (settle.length === 0) return;
  await scoped.update(
    planItems,
    { status: "done", contactId },
    inArray(
      planItems.id,
      settle.map((i) => i.id),
    ),
  );
}

/**
 * After a call nobody answered (Stage 15): their planned items up to today are set aside (not
 * counted as a slip), and unless they're already planned from tomorrow on, a retry goes into
 * the first suitable slot from tomorrow, so usually in a day or two. Returns that slot, if any.
 */
export async function retryAfterNoAnswer(
  tx: Scoped,
  now: Date,
  personId: string,
  contactId: string,
): Promise<{ slotId: string; occursOn: IsoDate } | null> {
  await lockPlan(tx);
  const ctx = await loadContext(tx, now);
  const person = ctx.planner.get(personId);
  if (!person) return null;
  const inPlan = new Set(ctx.planOccurrences.map((o) => o.key));
  const mine = ctx.items.filter((i) => i.personId === personId && i.status === "planned");
  const tried = mine.filter((i) => i.occursOn <= ctx.today);
  if (tried.length > 0) {
    await tx.update(
      planItems,
      { status: "skipped", contactId },
      inArray(
        planItems.id,
        tried.map((i) => i.id),
      ),
    );
  }
  const tomorrow = addDays(ctx.today, 1);
  if (mine.some((i) => i.occursOn >= tomorrow && inPlan.has(occKey(i.slotId, i.occursOn)))) {
    return null;
  }
  const mode = tried[0]?.mode ?? person.mode;
  const target = ctx.planOccurrences.find((o) => {
    if (o.occursOn < tomorrow) return false;
    const here = ctx.items.filter((i) => occKey(i.slotId, i.occursOn) === o.key);
    if (here.some((i) => i.personId === personId)) return false;
    if (here.filter((i) => isExtra(i) && i.status === "planned").length >= PLANNER.carryCap) {
      return false;
    }
    return suits(o, person, mode);
  });
  if (!target) return null;
  const [row] = await tx.insertOrSkip(planItems, {
    slotId: target.slotId,
    occursOn: target.occursOn,
    personId,
    mode,
    status: "planned",
    position: 100,
    carriedFromId: tried[0]?.id ?? null,
    retryContactId: contactId,
  });
  return row ? { slotId: target.slotId, occursOn: target.occursOn } : null;
}

/**
 * Undoing a contact re-opens the plan items it settled (done, or set aside after no answer)
 * and removes a retry it planned, if that hasn't happened yet.
 */
export async function reopenForContact(scoped: Scoped, contactId: string) {
  await scoped.delete(
    planItems,
    eq(planItems.retryContactId, contactId),
    eq(planItems.status, "planned"),
  );
  await scoped.update(
    planItems,
    { status: "planned", contactId: null },
    eq(planItems.contactId, contactId),
  );
}

// ---- Views ----

/** A warm word on why someone's suggested. */
function reasonFor(
  p: PersonRow,
  b: Boosts,
  ratio: number,
  today: IsoDate,
  textInstead: boolean,
  {
    retry = false,
    followUp = false,
    slotDay = today,
  }: { retry?: boolean; followUp?: boolean; slotDay?: IsoDate } = {},
): string {
  const parts: string[] = [];
  if (b.missedCall) parts.push(`${p.name} tried to call you`);
  // Only an occasion still to come on the slot's day is a reason to get in touch then.
  const occasion = b.occasion
    ? upcomingOccasions(p, today).find((o) => o.on >= slotDay)
    : undefined;
  if (occasion) parts.push(occasionPhrase(occasion));
  if (b.noAnswerRetry || retry) parts.push("No answer last time, so worth another try");
  if (b.followUp || followUp) parts.push("Something to follow up on");
  if (parts.length === 0) {
    const status = dueStatus(ratio);
    parts.push(
      status === "drifting"
        ? "It's been a long while. They'd love to hear from you"
        : status === "overdue"
          ? "It's been a while"
          : status === "due"
            ? "About time for a catch-up"
            : "A nice moment to get in touch",
    );
  }
  if (textInstead) parts.push("a message for now, as there's no good time for a call this week");
  return parts.join("; ");
}

/**
 * Something to talk about: follow-ups to bring up by `on` (undated ones always), and the
 * note from the last time you spoke.
 */
function contextFor(ctx: Context, personId: string, on: IsoDate) {
  return {
    followUps: (ctx.followUpsOf.get(personId) ?? [])
      .filter((f) => f.dueAfter === null || f.dueAfter <= on)
      .map((f) => ({ id: f.id, text: f.text })),
    lastNote: ctx.lastNote.get(personId) ?? null,
  };
}

export async function weekView(scoped: Scoped, now: Date) {
  const ctx = await loadContext(scoped, now);
  const inPlan = new Set(ctx.planOccurrences.map((o) => o.key));
  const items = ctx.items.filter((i) => inPlan.has(occKey(i.slotId, i.occursOn)));

  /** Why they're suggested, judged at the slot's time (someone due by Thursday reads as due). */
  const describe = (i: Item, o: Occurrence) => {
    const p = ctx.byId.get(i.personId);
    const pp = ctx.planner.get(i.personId);
    if (!p || !pp) return null;
    const at = o.window.start > now ? o.window.start : now;
    const ratio = dueRatio(p.clockStartedAt, p.rhythmDays, at);
    const textInstead = p.mode === "call" && i.mode === "text";
    return {
      id: i.id,
      status: i.status,
      mode: i.mode,
      carried: i.carriedFromId !== null && i.retryContactId === null,
      /** Planned again after a call nobody answered. */
      retry: i.retryContactId !== null,
      minutes: i.mode === "call" ? p.expectedCallMinutes : PLANNER.textMinutes,
      reason: reasonFor(p, boostsFor(pp, ctx.today), ratio, ctx.today, textInstead, {
        retry: i.retryContactId !== null,
        // A follow-up due by the slot's day counts, even when viewed the day before.
        followUp: followUpDue(pp.followUpFrom, o.occursOn),
        slotDay: o.occursOn,
      }),
      context: contextFor(ctx, p.id, o.occursOn),
      /** How far round their clock is at the slot (1 = due), for the ring on Today. */
      dueRatio: Math.round(ratio * 100) / 100,
      person: {
        id: p.id,
        name: p.name,
        circleName: ctx.circleName.get(p.circleId) ?? "",
        circleRank: ctx.circleRank.get(p.circleId) ?? 0,
        phoneE164: p.phoneE164,
        whatsappE164: p.whatsappE164,
        timeZone: p.timeZone,
      },
    };
  };

  const occurrences = ctx.planOccurrences.map((o) => {
    const here = items
      .filter((i) => occKey(i.slotId, i.occursOn) === o.key)
      .sort((a, b) => a.position - b.position)
      .map((i) => describe(i, o))
      .filter((x) => x !== null);
    const state = o.window.end <= now ? "past" : o.window.start <= now ? "now" : "upcoming";
    return {
      key: o.key,
      slotId: o.slotId,
      occursOn: o.occursOn,
      startTime: o.slot.startTime,
      lengthMin: o.slot.lengthMin,
      allowedModes: o.slot.allowedModes,
      start: o.window.start,
      end: o.window.end,
      state,
      plannedMinutes: here
        .filter((i) => i.status === "planned" || i.status === "done")
        .reduce((s, i) => s + i.minutes, 0),
      items: here,
    };
  });

  const focus =
    occurrences.find((o) => o.state === "now") ?? occurrences.find((o) => o.state === "upcoming");

  // Bonus: people not planned this week who'd fit the focus slot's spare minutes.
  let bonus: {
    person: {
      id: string;
      name: string;
      circleName: string;
      circleRank: number;
      timeZone: string;
      phoneE164: string | null;
      whatsappE164: string | null;
    };
    mode: ContactMode;
    dueRatio: number;
    reason: string;
    context: ReturnType<typeof contextFor>;
  }[] = [];
  const focusOcc = focus && ctx.planOccurrences.find((o) => o.key === focus.key);
  if (focus && focusOcc) {
    const planned = new Set(
      items.filter((i) => i.status === "planned" || i.status === "done").map((i) => i.personId),
    );
    const at = focusOcc.window.start > now ? focusOcc.window.start : now;
    const pool = [...ctx.planner.values()].filter((p) => !planned.has(p.id));
    const spare = Math.max(0, focus.lengthMin - focus.plannedMinutes);
    const filled = fillSlot(
      { ...focusOcc.slot, lengthMin: spare },
      focusOcc.window,
      scoreCandidates(pool, at, focusOcc.occursOn, { includeBonus: true }),
    );
    bonus = [...filled.items, ...filled.bonus].slice(0, 3).flatMap((it) => {
      const p = ctx.byId.get(it.personId);
      const pp = ctx.planner.get(it.personId);
      if (!p || !pp) return [];
      return [
        {
          person: {
            id: p.id,
            name: p.name,
            circleName: ctx.circleName.get(p.circleId) ?? "",
            circleRank: ctx.circleRank.get(p.circleId) ?? 0,
            timeZone: p.timeZone,
            phoneE164: p.phoneE164,
            whatsappE164: p.whatsappE164,
          },
          mode: it.mode,
          dueRatio: Math.round(dueRatio(p.clockStartedAt, p.rhythmDays, now) * 100) / 100,
          reason: reasonFor(
            p,
            boostsFor(pp, ctx.today),
            dueRatio(p.clockStartedAt, p.rhythmDays, now),
            ctx.today,
            false,
          ),
          context: contextFor(ctx, p.id, focusOcc.occursOn),
        },
      ];
    });
  }

  return {
    today: ctx.today,
    timeZone: ctx.timeZone,
    hasSlots: ctx.occurrences.length > 0,
    hasPeople: ctx.rows.length > 0,
    focusKey: focus?.key ?? null,
    occurrences,
    bonus,
    /** Set when the plan has repeatedly asked for more time than there was: show the capacity check. */
    shortfall: shortfall(
      ctx.items.map((i) => ({
        occursOn: i.occursOn,
        status: i.status,
        original: !isExtra(i),
        noAnswer: i.status === "skipped" && i.contactId !== null,
      })),
      ctx.today,
    ),
  };
}

/** People who could take an item's place, best first. */
export async function swapOptions(scoped: Scoped, now: Date, id: string) {
  const ctx = await loadContext(scoped, now);
  const item = ctx.items.find((i) => i.id === id);
  if (!item) return null;
  const o = ctx.occurrenceOf(item);
  if (!o) return null;
  const inPlan = new Set(ctx.planOccurrences.map((x) => x.key));
  const busy = new Set(
    ctx.items
      .filter(
        (i) =>
          inPlan.has(occKey(i.slotId, i.occursOn)) &&
          (i.status === "planned" || i.status === "done"),
      )
      .map((i) => i.personId),
  );
  const at = o.window.start > now ? o.window.start : now;
  return [...ctx.planner.values()]
    .filter((p) => !busy.has(p.id) && overlapWithHours(o.window, p))
    .map((p) => ({ p, ratio: dueRatio(p.clockStartedAt, p.rhythmDays, at) }))
    .sort((a, b) => b.ratio * b.p.closenessWeight - a.ratio * a.p.closenessWeight)
    .slice(0, 12)
    .map(({ p, ratio }) => {
      const row = ctx.byId.get(p.id) as PersonRow;
      return {
        id: p.id,
        name: row.name,
        circleName: ctx.circleName.get(row.circleId) ?? "",
        status: dueStatus(ratio),
      };
    });
}
