import { zValidator } from "@hono/zod-validator";
import {
  DEFAULTS,
  fromLocal,
  IdParamSchema,
  localToday,
  TodoCreateSchema,
  TodoUpdateSchema,
  toLocal,
} from "@pa/shared";
import { eq, gte, isNull, or } from "drizzle-orm";
import { Hono } from "hono";
import { todos, userSettings } from "../db/schema";
import type { Scoped } from "../db/scoped";
import type { AppEnv } from "../http";

const notFound = { error: "That to-do wasn't found." } as const;

/** How long ticked-off to-dos stay in the list. */
const DONE_SHOWN_DAYS = 7;

type Todo = typeof todos.$inferSelect;

async function settingsFor(scoped: Scoped) {
  const settings = await scoped.findOne(userSettings);
  return {
    timeZone: settings?.timeZone ?? DEFAULTS.timeZone,
    remindBeforeMin: settings?.todoRemindBeforeMin ?? DEFAULTS.todoRemindBeforeMin,
  };
}

/** A to-do with its date and time in the user's zone, for grouping and editing. */
const withLocal = (t: Todo, timeZone: string) => {
  const { date, time } = toLocal(t.dueAt, timeZone);
  return { ...t, localDate: date, localTime: time.slice(0, 5) };
};

/** Under /api/todos. */
export const todoRoutes = new Hono<AppEnv>()
  /** Open to-dos (soonest first), then those ticked off in the last week (latest first). */
  .get("/", async (c) => {
    const { scoped, now } = c.var;
    const { timeZone } = await settingsFor(scoped);
    const since = new Date(now.getTime() - DONE_SHOWN_DAYS * 86_400_000);
    const rows = await scoped.findMany(todos, or(isNull(todos.doneAt), gte(todos.doneAt, since)));
    const open = rows
      .filter((t) => t.doneAt === null)
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    const done = rows
      .filter((t): t is Todo & { doneAt: Date } => t.doneAt !== null)
      .sort((a, b) => b.doneAt.getTime() - a.doneAt.getTime());
    return c.json({
      today: localToday(now, timeZone),
      todos: [...open, ...done].map((t) => withLocal(t, timeZone)),
    });
  })
  .post("/", zValidator("json", TodoCreateSchema), async (c) => {
    const { date, time, remindBeforeMin, notes, title } = c.req.valid("json");
    const settings = await settingsFor(c.var.scoped);
    const [row] = await c.var.scoped.insert(todos, {
      title,
      notes: notes ?? null,
      dueAt: fromLocal(date, time, settings.timeZone),
      remindBeforeMin: remindBeforeMin ?? settings.remindBeforeMin,
    });
    return c.json(withLocal(row as Todo, settings.timeZone), 201);
  })
  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", TodoUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { done, date, time, ...patch } = c.req.valid("json");
      const { timeZone } = await settingsFor(c.var.scoped);
      const [row] = await c.var.scoped.update(
        todos,
        {
          ...patch,
          ...(date !== undefined && time !== undefined
            ? { dueAt: fromLocal(date, time, timeZone) }
            : {}),
          ...(done === undefined ? {} : { doneAt: done ? c.var.now : null }),
        },
        eq(todos.id, id),
      );
      if (!row) return c.json(notFound, 404);
      return c.json(withLocal(row, timeZone));
    },
  )
  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const [row] = await c.var.scoped.delete(todos, eq(todos.id, id));
    if (!row) return c.json(notFound, 404);
    return c.json({ ok: true });
  });
