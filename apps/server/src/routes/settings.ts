import { zValidator } from "@hono/zod-validator";
import { SettingsUpdateSchema } from "@pa/shared";
import { Hono } from "hono";
import { userSettings } from "../db/schema";
import type { AppEnv } from "../http";

export const settingsRoutes = new Hono<AppEnv>().patch(
  "/",
  zValidator("json", SettingsUpdateSchema),
  async (c) => {
    const [row] = await c.var.scoped.update(userSettings, c.req.valid("json"));
    if (!row) return c.json({ error: "Settings not found." }, 404);
    return c.json(row);
  },
);
