import { zValidator } from "@hono/zod-validator";
import { FollowUpCreateSchema, FollowUpUpdateSchema, IdParamSchema } from "@pa/shared";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { followUps, people } from "../db/schema";
import type { Scoped } from "../db/scoped";
import type { AppEnv } from "../http";

const notFound = { error: "That follow-up wasn't found." } as const;

type FollowUp = typeof followUps.$inferSelect;

/** Open ones first (soonest date first, undated last), then the latest few ticked off. */
export async function followUpsFor(scoped: Scoped, personId: string) {
  const rows = await scoped.db
    .select()
    .from(followUps)
    .where(scoped.owned(followUps, eq(followUps.personId, personId)))
    .orderBy(desc(followUps.createdAt));
  const open = rows
    .filter((f) => f.doneAt === null)
    .sort((a, b) => (a.dueAfter ?? "9999").localeCompare(b.dueAfter ?? "9999"));
  const done = rows
    .filter((f): f is FollowUp & { doneAt: Date } => f.doneAt !== null)
    .sort((a, b) => b.doneAt.getTime() - a.doneAt.getTime())
    .slice(0, 5);
  return [...open, ...done];
}

/** Under /api/people/:id/follow-ups. */
export const personFollowUpRoutes = new Hono<AppEnv>()
  .get("/:id/follow-ups", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const person = await c.var.scoped.findOne(people, eq(people.id, id));
    if (!person) return c.json({ error: "Person not found." }, 404);
    return c.json(await followUpsFor(c.var.scoped, id));
  })
  .post(
    "/:id/follow-ups",
    zValidator("param", IdParamSchema),
    zValidator("json", FollowUpCreateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { text, dueAfter } = c.req.valid("json");
      const person = await c.var.scoped.findOne(people, eq(people.id, id));
      if (!person) return c.json({ error: "Person not found." }, 404);
      const [row] = await c.var.scoped.insert(followUps, {
        personId: id,
        text,
        dueAfter: dueAfter ?? null,
      });
      return c.json(row as FollowUp, 201);
    },
  );

/** Under /api/follow-ups: edit, tick off or remove one. */
export const followUpRoutes = new Hono<AppEnv>()
  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", FollowUpUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { done, ...patch } = c.req.valid("json");
      const [row] = await c.var.scoped.update(
        followUps,
        {
          ...patch,
          ...(done === undefined ? {} : { doneAt: done ? c.var.now : null, doneContactId: null }),
        },
        eq(followUps.id, id),
      );
      if (!row) return c.json(notFound, 404);
      return c.json(row);
    },
  )
  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const [row] = await c.var.scoped.delete(followUps, eq(followUps.id, id));
    if (!row) return c.json(notFound, 404);
    return c.json({ ok: true });
  });
