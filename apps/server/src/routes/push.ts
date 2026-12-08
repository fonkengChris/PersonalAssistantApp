import { zValidator } from "@hono/zod-validator";
import { PushSubscribeSchema, PushUnsubscribeSchema } from "@pa/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { pushSubscriptions } from "../db/schema";
import { type AppEnv, isUniqueViolation } from "../http";
import { findSubscription } from "../push";

const off = { error: "Notifications aren't set up on the server yet." } as const;

export const pushRoutes = new Hono<AppEnv>()
  /** Whether push is on, the key browsers subscribe with, and this user's devices. */
  .get("/", async (c) => {
    const rows = await c.var.scoped.findMany(pushSubscriptions);
    rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return c.json({
      enabled: c.var.pusher !== null,
      publicKey: c.var.pusher?.publicKey ?? null,
      devices: rows.map((r) => ({
        id: r.id,
        endpoint: r.endpoint,
        deviceLabel: r.deviceLabel,
        createdAt: r.createdAt,
        lastSuccessAt: r.lastSuccessAt,
      })),
    });
  })

  /** Saves this browser's subscription (or refreshes its keys). */
  .post("/subscriptions", zValidator("json", PushSubscribeSchema), async (c) => {
    if (!c.var.pusher) return c.json(off, 503);
    const { endpoint, keys, deviceLabel } = c.req.valid("json");
    const { scoped } = c.var;
    const values = { p256dh: keys.p256dh, auth: keys.auth, deviceLabel: deviceLabel ?? null };

    const existing = await findSubscription(scoped, endpoint);
    if (existing) {
      await scoped.update(pushSubscriptions, values, eq(pushSubscriptions.id, existing.id));
      return c.json({ ok: true });
    }
    try {
      await scoped.insert(pushSubscriptions, { endpoint, ...values });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // This browser was subscribed under another account (signed out without turning
      // notifications off). The endpoint is a secret only this browser holds, so holding it
      // proves the device: it moves to the account that's signed in now.
      await scoped.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
      await scoped.insert(pushSubscriptions, { endpoint, ...values });
    }
    return c.json({ ok: true }, 201);
  })

  /** Forgets this browser's subscription (turning notifications off, or signing out). */
  .delete("/subscriptions", zValidator("json", PushUnsubscribeSchema), async (c) => {
    const { endpoint } = c.req.valid("json");
    await c.var.scoped.delete(pushSubscriptions, eq(pushSubscriptions.endpoint, endpoint));
    return c.json({ ok: true });
  })

  /** Sends a test notification to every device this user has turned notifications on for. */
  .post("/test", async (c) => {
    if (!c.var.pusher) return c.json(off, 503);
    const result = await c.var.pusher.sendToUser(c.var.scoped, {
      title: "Notifications are working",
      body: "This is how bill reminders will reach you. Nothing else to do.",
      url: "/settings",
      tag: "test",
    });
    return c.json(result);
  });
