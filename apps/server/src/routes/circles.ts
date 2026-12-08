import { zValidator } from "@hono/zod-validator";
import { CircleUpdateSchema, IdParamSchema } from "@pa/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { circles } from "../db/schema";
import type { AppEnv } from "../http";

export const circleRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const rows = await c.var.scoped.findMany(circles);
    rows.sort((a, b) => a.sortOrder - b.sortOrder);
    return c.json(rows);
  })
  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", CircleUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const [row] = await c.var.scoped.update(circles, c.req.valid("json"), eq(circles.id, id));
      // Someone else's circle is indistinguishable from a missing one.
      if (!row) return c.json({ error: "Circle not found." }, 404);
      return c.json(row);
    },
  );
