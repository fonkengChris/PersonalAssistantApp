/**
 * To-do reminders, part of the 5-minute tick. Each to-do's reminder goes out once its time
 * (due time minus the lead you chose) has come, or up to 30 minutes late after a missed tick.
 * Unlike other reminders these ignore quiet hours: you picked the time yourself.
 *
 * Each is claimed in reminders_sent (rule 3), keyed by the reminder time, so editing a to-do's
 * time gives it a fresh reminder. A claim is released if no device was reached.
 */
import {
  DEFAULTS,
  localToday,
  type PushPayload,
  remindAt,
  TODO_LATE_MS,
  todoReminderDue,
  toLocal,
} from "@pa/shared";
import { and, gte, inArray, isNull, lte } from "drizzle-orm";
import type { Executor } from "../db/client";
import { pushSubscriptions, remindersSent, todos, userSettings } from "../db/schema";
import { allUserIds, forUser } from "../db/scoped";
import type { Pusher } from "../push";
import { type UserOutcome, whenPhrase } from "./bill-reminders";

export const TODO_KIND = "todo";

/** The longest lead time offered (the day before), plus a tick's slack. */
const LOOKAHEAD_MS = (1440 + 5) * 60_000;

type Todo = typeof todos.$inferSelect;

const MAX_LINES = 5;

/** "at 14:30", "tomorrow at 09:00", "on Friday at 18:00". */
function whenText(t: Todo, now: Date, timeZone: string) {
  const { date, time } = toLocal(t.dueAt, timeZone);
  const day = whenPhrase(date, localToday(now, timeZone));
  return `${day === "today" ? "" : `${day} `}at ${time.slice(0, 5)}`;
}

/** One notification for the to-dos of a tick. */
export function todoRemindersPayload(due: Todo[], now: Date, timeZone: string): PushPayload {
  const sorted = [...due].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  const first = sorted[0];
  if (!first) throw new Error("todoRemindersPayload needs at least one to-do");
  if (sorted.length === 1) {
    return {
      title: `${first.title} ${whenText(first, now, timeZone)}`,
      body: first.notes?.trim() || "Just a gentle nudge.",
      url: "/todos",
      tag: `todo:${first.id}`,
    };
  }
  const lines = sorted.slice(0, MAX_LINES).map((t) => `${t.title} ${whenText(t, now, timeZone)}`);
  if (sorted.length > MAX_LINES) lines.push(`and ${sorted.length - MAX_LINES} more`);
  return {
    title: `${sorted.length} things you planned to do`,
    body: lines.join("\n"),
    url: "/todos",
    tag: "todos",
  };
}

export async function remindUserTodos(
  db: Executor,
  pusher: Pusher,
  userId: string,
  now: Date,
): Promise<UserOutcome> {
  const scoped = forUser(db, userId);
  const candidates = await scoped.findMany(
    todos,
    isNull(todos.doneAt),
    and(
      gte(todos.dueAt, new Date(now.getTime() - TODO_LATE_MS)),
      lte(todos.dueAt, new Date(now.getTime() + LOOKAHEAD_MS)),
    ),
  );
  const due = candidates.filter((t) => todoReminderDue(t, now));
  if (due.length === 0) return "nothing-due";

  // Only claim when there's somewhere to send it; otherwise it'd be marked sent and lost.
  if (!(await scoped.findOne(pushSubscriptions))) return "no-devices";

  const claimed = await scoped.insertOrSkip(
    remindersSent,
    due.map((t) => ({
      kind: TODO_KIND,
      refId: t.id,
      scheduledFor: remindAt(t.dueAt, t.remindBeforeMin),
    })),
  );
  if (claimed.length === 0) return "already-sent";
  const won = new Set(claimed.map((c) => c.refId));
  const toSend = due.filter((t) => won.has(t.id));
  const ids = claimed.map((c) => c.id);

  const settings = await scoped.findOne(userSettings);
  const timeZone = settings?.timeZone ?? DEFAULTS.timeZone;
  const result = await pusher.sendToUser(scoped, todoRemindersPayload(toSend, now, timeZone));
  if (result.sent === 0) {
    await scoped.delete(remindersSent, inArray(remindersSent.id, ids));
    return "failed";
  }
  await scoped.update(remindersSent, { sentAt: new Date() }, inArray(remindersSent.id, ids));
  return "sent";
}

/** One pass over every user: the to-dos part of the scheduler tick. */
export async function runTodoReminders(db: Executor, pusher: Pusher, now: Date) {
  const stats: Record<UserOutcome, number> = {
    sent: 0,
    quiet: 0,
    "nothing-due": 0,
    "no-devices": 0,
    "already-sent": 0,
    failed: 0,
  };
  for (const userId of await allUserIds(db)) {
    try {
      stats[await remindUserTodos(db, pusher, userId, now)]++;
    } catch (err) {
      // One user's problem mustn't stop everyone else's reminders.
      console.error("To-do reminders failed for a user", err);
      stats.failed++;
    }
  }
  return stats;
}
