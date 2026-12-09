import { index, pgTable, smallint, text } from "drizzle-orm/pg-core";
import { createdAt, id, updatedAt, userId, utc } from "./columns";

/** Things you mean to do at a set time, with a push reminder shortly before. One-off for now. */
export const todos = pgTable(
  "todos",
  {
    id: id(),
    userId: userId(),
    title: text("title").notNull(),
    notes: text("notes"),
    /** When you mean to do it (UTC; entered as a local date and time). */
    dueAt: utc("due_at").notNull(),
    /** Minutes before `dueAt` that the reminder goes out; 0 = at the time. */
    remindBeforeMin: smallint("remind_before_min").notNull(),
    doneAt: utc("done_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("todos_user_due_idx").on(t.userId, t.dueAt)],
);
