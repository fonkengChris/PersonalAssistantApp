import { zValidator } from "@hono/zod-validator";
import {
  DEFAULTS,
  IdParamSchema,
  PeopleImportSchema,
  PeopleMoveSchema,
  PersonCreateSchema,
  PersonUpdateSchema,
  personProblem,
  staggeredClockStarts,
} from "@pa/shared";
import { eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { circles, people, userSettings } from "../db/schema";
import type { Scoped } from "../db/scoped";
import type { AppEnv } from "../http";

const notFound = { error: "Person not found." } as const;
const noCircle = { error: "That circle wasn't found. Pick one of yours." } as const;

type Person = typeof people.$inferSelect;

/** Everyone not archived, for staggering new clocks and spotting duplicates. */
const activePeople = (scoped: Scoped) => scoped.findMany(people, isNull(people.archivedAt));

/** New people start in the user's own time zone until told otherwise. */
async function userTimeZone(scoped: Scoped) {
  return (await scoped.findOne(userSettings))?.timeZone ?? DEFAULTS.timeZone;
}

/** API field names (`phone`, `whatsapp`) to column names. Undefined stays undefined. */
function numbers(input: { phone?: string | null; whatsapp?: string | null }) {
  return { phoneE164: input.phone, whatsappE164: input.whatsapp };
}

export const peopleRoutes = new Hono<AppEnv>()
  /** Everyone, by name. The web app groups them by circle. */
  .get("/", async (c) => {
    const rows = await activePeople(c.var.scoped);
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return c.json(rows);
  })

  .post("/", zValidator("json", PersonCreateSchema), async (c) => {
    const { phone, whatsapp, ...input } = c.req.valid("json");
    const { scoped, now } = c.var;
    const circle = await scoped.findOne(circles, eq(circles.id, input.circleId));
    if (!circle) return c.json(noCircle, 404);
    const rhythmDays = input.rhythmDays ?? circle.defaultRhythmDays;
    const [existing, timeZone] = await Promise.all([activePeople(scoped), userTimeZone(scoped)]);
    const [clockStartedAt] = staggeredClockStarts([rhythmDays], existing, now);
    const [row] = await scoped.insert(people, {
      timeZone,
      ...input,
      ...numbers({ phone, whatsapp }),
      rhythmDays,
      mode: input.mode ?? circle.defaultMode,
      clockStartedAt: clockStartedAt ?? now,
    });
    return c.json(row as Person, 201);
  })

  /**
   * Contacts picked on the phone (Contact Picker API), all into one circle. Anyone whose
   * number is already in the app (or appears twice in the batch) is skipped, not doubled.
   */
  .post("/import", zValidator("json", PeopleImportSchema), async (c) => {
    const { circleId, people: picked } = c.req.valid("json");
    const { scoped, now } = c.var;
    const circle = await scoped.findOne(circles, eq(circles.id, circleId));
    if (!circle) return c.json(noCircle, 404);
    const [existing, timeZone] = await Promise.all([activePeople(scoped), userTimeZone(scoped)]);

    const known = new Set(
      existing.flatMap((p) => [p.phoneE164, p.whatsappE164]).filter((n): n is string => !!n),
    );
    const fresh: typeof picked = [];
    const skipped: string[] = [];
    for (const p of picked) {
      const nums = [p.phone, p.whatsapp].filter((n): n is string => !!n);
      if (nums.some((n) => known.has(n))) {
        skipped.push(p.name);
        continue;
      }
      for (const n of nums) known.add(n);
      fresh.push(p);
    }
    if (fresh.length === 0) return c.json({ added: [] as Person[], skipped });

    const starts = staggeredClockStarts(
      fresh.map(() => circle.defaultRhythmDays),
      existing,
      now,
    );
    const added = await scoped.insert(
      people,
      fresh.map((p, i) => ({
        circleId,
        name: p.name,
        ...numbers(p),
        timeZone,
        rhythmDays: circle.defaultRhythmDays,
        mode: circle.defaultMode,
        clockStartedAt: starts[i] ?? now,
      })),
    );
    return c.json({ added, skipped }, 201);
  })

  /** Bulk-assign a circle, usually taking on its rhythm and mode too. Clocks keep running. */
  .post("/circle", zValidator("json", PeopleMoveSchema), async (c) => {
    const { ids, circleId, useCircleRhythm } = c.req.valid("json");
    const { scoped } = c.var;
    const circle = await scoped.findOne(circles, eq(circles.id, circleId));
    if (!circle) return c.json(noCircle, 404);
    const moved = await scoped.update(
      people,
      useCircleRhythm
        ? { circleId, rhythmDays: circle.defaultRhythmDays, mode: circle.defaultMode }
        : { circleId },
      inArray(people.id, ids),
    );
    return c.json({ moved: moved.length });
  })

  .get("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const person = await c.var.scoped.findOne(people, eq(people.id, id));
    if (!person) return c.json(notFound, 404);
    return c.json(person);
  })

  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", PersonUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { phone, whatsapp, ...patch } = c.req.valid("json");
      const { scoped } = c.var;
      const before = await scoped.findOne(people, eq(people.id, id));
      if (!before) return c.json(notFound, 404);
      if (patch.circleId && patch.circleId !== before.circleId) {
        const circle = await scoped.findOne(circles, eq(circles.id, patch.circleId));
        if (!circle) return c.json(noCircle, 404);
      }
      const problem = personProblem({ ...before, ...patch });
      if (problem) return c.json({ error: problem }, 400);

      // A changed rhythm doesn't restart the clock: it only changes how far along it is.
      const [row] = await scoped.update(
        people,
        { ...patch, ...numbers({ phone, whatsapp }) },
        eq(people.id, id),
      );
      if (!row) return c.json(notFound, 404);
      return c.json(row);
    },
  )

  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    // Their contact history, follow-ups and plan items go with them (on delete cascade).
    const [row] = await c.var.scoped.delete(people, eq(people.id, id));
    if (!row) return c.json(notFound, 404);
    return c.json({ ok: true });
  });
