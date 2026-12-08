import { zValidator } from "@hono/zod-validator";
import {
  capacityCheck,
  DEFAULTS,
  IdParamSchema,
  SlotCreateSchema,
  SlotUpdateSchema,
  slotsOverlap,
  type WeeklySlot,
} from "@pa/shared";
import { eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { circles, people, timeSlots, userSettings } from "../db/schema";
import type { AppEnv } from "../http";
import { userToday } from "../http";

const notFound = { error: "Slot not found." } as const;
const clash = {
  error: "That overlaps another of your slots. Change the time or the length.",
} as const;

type Slot = typeof timeSlots.$inferSelect;
const DAY_NAMES = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** Postgres gives "19:00:00"; the app works in "HH:MM". */
const tidy = (s: Slot) => ({ ...s, startTime: s.startTime.slice(0, 5) });

/** An active slot that would overlap `candidate`, ignoring the slot being edited. */
const overlapping = (all: Slot[], candidate: WeeklySlot, exceptId?: string) =>
  all.find(
    (s) =>
      s.id !== exceptId &&
      s.active &&
      candidate.active !== false &&
      slotsOverlap(tidy(s), candidate),
  );

/** Your weekly time for calls and messages (in your time zone). */
export const slotRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const rows = (await c.var.scoped.findMany(timeSlots)).map(tidy);
    rows.sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
    return c.json(rows);
  })

  .post("/", zValidator("json", SlotCreateSchema), async (c) => {
    const input = c.req.valid("json");
    const all = await c.var.scoped.findMany(timeSlots);
    const other = overlapping(all, input);
    if (other) return c.json({ ...clash, with: DAY_NAMES[other.weekday] }, 409);
    const [row] = await c.var.scoped.insert(timeSlots, input);
    if (!row) throw new Error("Slot insert returned nothing");
    return c.json(tidy(row), 201);
  })

  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", SlotUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const patch = c.req.valid("json");
      const all = await c.var.scoped.findMany(timeSlots);
      const before = all.find((s) => s.id === id);
      if (!before) return c.json(notFound, 404);
      const other = overlapping(all, { ...tidy(before), ...patch }, id);
      if (other) return c.json({ ...clash, with: DAY_NAMES[other.weekday] }, 409);
      const [row] = await c.var.scoped.update(timeSlots, patch, eq(timeSlots.id, id));
      if (!row) return c.json(notFound, 404);
      return c.json(tidy(row));
    },
  )

  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    // Its planned items go with it (on delete cascade).
    const [row] = await c.var.scoped.delete(timeSlots, eq(timeSlots.id, id));
    if (!row) return c.json(notFound, 404);
    return c.json({ ok: true });
  });

/** GET /api/capacity: what everyone's rhythms need a week against the time you've given. */
export const capacityRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const { scoped } = c.var;
  const [rows, circleRows, slots, settings, today] = await Promise.all([
    scoped.findMany(people, isNull(people.archivedAt)),
    scoped.findMany(circles),
    scoped.findMany(timeSlots),
    scoped.findOne(userSettings),
    userToday(c),
  ]);
  return c.json(
    capacityCheck({
      people: rows,
      circles: circleRows,
      slots: slots.map(tidy),
      userTimeZone: settings?.timeZone ?? DEFAULTS.timeZone,
      from: today,
      targetMinutes: settings?.weeklyTargetMinutes ?? DEFAULTS.weeklyTargetMinutes,
    }),
  );
});
