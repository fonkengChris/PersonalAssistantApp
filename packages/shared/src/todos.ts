/** How far ahead a to-do's reminder can go out, in minutes. 0 = at the time. */
export const REMIND_BEFORE_OPTIONS = [0, 5, 15, 30, 60, 1440] as const;
export type RemindBefore = (typeof REMIND_BEFORE_OPTIONS)[number];

/** "At the time", "15 minutes before", "1 hour before", "The day before". */
export function remindBeforeLabel(min: number): string {
  if (min === 0) return "At the time";
  if (min === 1440) return "The day before";
  if (min % 60 === 0) return min === 60 ? "1 hour before" : `${min / 60} hours before`;
  return `${min} minutes before`;
}

const MINUTE_MS = 60_000;

/**
 * How long after a to-do's time its reminder may still go out, if the tick that should have
 * sent it was missed. After that it's simply in the list, without a late ping.
 */
export const TODO_LATE_MS = 30 * MINUTE_MS;

/** The instant a to-do's reminder is due. */
export function remindAt(dueAt: Date, remindBeforeMin: number): Date {
  return new Date(dueAt.getTime() - remindBeforeMin * MINUTE_MS);
}

/** Whether a to-do's reminder should go out now: open, reminder time reached, not long past. */
export function todoReminderDue(
  todo: { dueAt: Date; remindBeforeMin: number; doneAt: Date | null },
  now: Date,
): boolean {
  if (todo.doneAt !== null) return false;
  const t = now.getTime();
  return (
    t >= remindAt(todo.dueAt, todo.remindBeforeMin).getTime() &&
    t < todo.dueAt.getTime() + TODO_LATE_MS
  );
}
