import { zValidator } from "@hono/zod-validator";
import { IdParamSchema, PlanItemChangeSchema, PlanSkipSlotSchema } from "@pa/shared";
import { Hono } from "hono";
import type { AppEnv } from "../http";
import {
  changeItem,
  ensureWeekPlan,
  skipItem,
  skipOccurrence,
  swapOptions,
  weekView,
} from "../planner/week";

/** The weekly plan: Today and This week. Opening it fills any empty upcoming slots. */
export const planRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    await ensureWeekPlan(c.var.scoped, c.var.now);
    return c.json(await weekView(c.var.scoped, c.var.now));
  })

  /** Clear what's planned in upcoming slots and plan them afresh (carried people stay). */
  .post("/replan", async (c) => {
    await ensureWeekPlan(c.var.scoped, c.var.now, { replan: true });
    return c.json(await weekView(c.var.scoped, c.var.now));
  })

  .post("/skip-slot", zValidator("json", PlanSkipSlotSchema), async (c) => {
    const { slotId, occursOn } = c.req.valid("json");
    return c.json(await skipOccurrence(c.var.scoped, c.var.now, slotId, occursOn));
  })

  .post("/items/:id/skip", zValidator("param", IdParamSchema), async (c) => {
    const result = await skipItem(c.var.scoped, c.var.now, c.req.valid("param").id);
    if (!result) return c.json({ error: "That isn't planned any more." }, 404);
    return c.json(result);
  })

  .get("/items/:id/swaps", zValidator("param", IdParamSchema), async (c) => {
    const options = await swapOptions(c.var.scoped, c.var.now, c.req.valid("param").id);
    if (!options) return c.json({ error: "That plan item wasn't found." }, 404);
    return c.json(options);
  })

  .patch(
    "/items/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", PlanItemChangeSchema),
    async (c) => {
      const result = await changeItem(
        c.var.scoped,
        c.var.now,
        c.req.valid("param").id,
        c.req.valid("json"),
      );
      if ("error" in result) return c.json({ error: result.error }, result.status);
      return c.json(result.item);
    },
  );
