import { zValidator } from "@hono/zod-validator";
import { CircleCreateSchema, CircleUpdateSchema, IdParamSchema } from "@pa/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { circles, people } from "../db/schema";
import { scopedTransaction } from "../db/scoped";
import { type AppEnv, isUniqueViolation } from "../http";

const notFound = { error: "Circle not found." } as const;
const taken = { error: "You already have a circle with that name." } as const;

export const circleRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const rows = await c.var.scoped.findMany(circles);
    rows.sort((a, b) => a.sortOrder - b.sortOrder);
    return c.json(rows);
  })
  /** A new circle goes after the others. */
  .post("/", zValidator("json", CircleCreateSchema), async (c) => {
    const { scoped } = c.var;
    const existing = await scoped.findMany(circles);
    const sortOrder = Math.max(-1, ...existing.map((r) => r.sortOrder)) + 1;
    try {
      const [row] = await scoped.insert(circles, { ...c.req.valid("json"), sortOrder });
      if (!row) throw new Error("Circle insert returned nothing");
      return c.json(row, 201);
    } catch (err) {
      if (isUniqueViolation(err)) return c.json(taken, 409);
      throw err;
    }
  })

  /** Only an empty circle can go; people have to be moved out first. */
  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const { scoped } = c.var;
    const circle = await scoped.findOne(circles, eq(circles.id, id));
    if (!circle) return c.json(notFound, 404);
    if (await scoped.findOne(people, eq(people.circleId, id))) {
      return c.json(
        { error: `There are still people in ${circle.name}. Move them to another circle first.` },
        409,
      );
    }
    await scoped.delete(circles, eq(circles.id, id));
    return c.json({ ok: true });
  })

  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", CircleUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { applyToPeople, ...patch } = c.req.valid("json");
      try {
        const result = await scopedTransaction(c.var.scoped, async (tx) => {
          const before = await tx.findOne(circles, eq(circles.id, id));
          // Someone else's circle is indistinguishable from a missing one.
          if (!before) return null;
          const [row] = await tx.update(circles, patch, eq(circles.id, id));
          if (!row) return null;
          const changed = new Set<string>();
          if (applyToPeople) {
            // Rhythm and mode follow separately: someone with their own rhythm but the
            // circle's mode still takes the new mode.
            if (row.defaultRhythmDays !== before.defaultRhythmDays) {
              const moved = await tx.update(
                people,
                { rhythmDays: row.defaultRhythmDays },
                and(eq(people.circleId, id), eq(people.rhythmDays, before.defaultRhythmDays)),
              );
              for (const p of moved) changed.add(p.id);
            }
            if (row.defaultMode !== before.defaultMode) {
              const moved = await tx.update(
                people,
                { mode: row.defaultMode },
                and(eq(people.circleId, id), eq(people.mode, before.defaultMode)),
              );
              for (const p of moved) changed.add(p.id);
            }
          }
          return { ...row, peopleUpdated: changed.size };
        });
        if (!result) return c.json(notFound, 404);
        return c.json(result);
      } catch (err) {
        if (isUniqueViolation(err)) {
          return c.json(taken, 409);
        }
        throw err;
      }
    },
  );
