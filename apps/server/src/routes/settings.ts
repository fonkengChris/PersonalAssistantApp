import { zValidator } from "@hono/zod-validator";
import { SettingsUpdateSchema } from "@pa/shared";
import { Hono } from "hono";
import { userSettings } from "../db/schema";
import type { AppEnv } from "../http";
import { generateWebhookToken, hashWebhookToken } from "../webhook-token";

type Settings = typeof userSettings.$inferSelect;

/** Settings as the app sees them: the webhook token's hash never leaves the server. */
export function publicSettings(row: Settings) {
  const { webhookTokenHash, ...rest } = row;
  return { ...rest, webhookEnabled: webhookTokenHash !== null };
}

export const settingsRoutes = new Hono<AppEnv>()
  .patch("/", zValidator("json", SettingsUpdateSchema), async (c) => {
    const [row] = await c.var.scoped.update(userSettings, c.req.valid("json"));
    if (!row) return c.json({ error: "Settings not found." }, 404);
    return c.json(publicSettings(row));
  })

  /**
   * Create or replace the Tasker token. It's returned this once; only its hash is kept, so a
   * lost token is replaced, never shown again. The old one stops working at once.
   */
  .post("/webhook-token", async (c) => {
    const token = generateWebhookToken();
    const [row] = await c.var.scoped.update(userSettings, {
      webhookTokenHash: hashWebhookToken(token),
    });
    if (!row) return c.json({ error: "Settings not found." }, 404);
    return c.json({ token }, 201);
  })

  /** Turn automatic logging off: the token stops working. */
  .delete("/webhook-token", async (c) => {
    const [row] = await c.var.scoped.update(userSettings, { webhookTokenHash: null });
    if (!row) return c.json({ error: "Settings not found." }, 404);
    return c.json({ ok: true });
  });
