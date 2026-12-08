import type { PushPayload } from "@pa/shared";
import { eq, inArray } from "drizzle-orm";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { pushSubscriptions } from "./db/schema";
import type { Scoped } from "./db/scoped";
import type { PushConfig } from "./env";

type Subscription = typeof pushSubscriptions.$inferSelect;

/** Sends one encrypted message to one subscription. Swappable so tests never hit the network. */
export type SendFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  body: string,
  options: {
    vapidDetails: { subject: string; publicKey: string; privateKey: string };
    TTL: number;
    urgency: "high" | "normal";
    timeout: number;
  },
) => Promise<{ statusCode: number }>;

export type PushResult = { sent: number; removed: number; failed: number };

/** True when the push service says this subscription no longer exists. */
const isGone = (err: unknown) => {
  const status = (err as { statusCode?: number } | null)?.statusCode;
  return status === 404 || status === 410;
};

export type Pusher = ReturnType<typeof createPusher>;

/**
 * Web Push for one server. `sendToUser` delivers to each of a user's devices, removes
 * subscriptions the push service reports gone (404/410, rule 6), and records successes.
 * Reminders (Stage 6) call it after claiming their row in reminders_sent.
 */
export function createPusher(config: PushConfig, send: SendFn = sendNotification as SendFn) {
  const vapidDetails = {
    subject: config.subject,
    publicKey: config.publicKey,
    privateKey: config.privateKey,
  };

  async function sendToUser(scoped: Scoped, payload: PushPayload): Promise<PushResult> {
    const subs = await scoped.findMany(pushSubscriptions);
    const body = JSON.stringify(payload);
    const outcomes = await Promise.all(
      subs.map(async (s: Subscription) => {
        try {
          await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
            vapidDetails,
            TTL: 24 * 60 * 60, // a reminder a day late is still worth showing
            urgency: "high",
            timeout: 15_000,
          });
          return { id: s.id, outcome: "sent" as const };
        } catch (err) {
          if (isGone(err)) return { id: s.id, outcome: "gone" as const };
          console.warn(`Push to ${new URL(s.endpoint).host} failed`, err);
          return { id: s.id, outcome: "failed" as const };
        }
      }),
    );

    const sentIds = outcomes.filter((o) => o.outcome === "sent").map((o) => o.id);
    const goneIds = outcomes.filter((o) => o.outcome === "gone").map((o) => o.id);
    if (sentIds.length > 0) {
      await scoped.update(
        pushSubscriptions,
        { lastSuccessAt: new Date() },
        inArray(pushSubscriptions.id, sentIds),
      );
    }
    if (goneIds.length > 0) {
      await scoped.delete(pushSubscriptions, inArray(pushSubscriptions.id, goneIds));
    }
    return {
      sent: sentIds.length,
      removed: goneIds.length,
      failed: outcomes.length - sentIds.length - goneIds.length,
    };
  }

  return { publicKey: config.publicKey, sendToUser };
}

/** A subscription row for this user and endpoint, if any. */
export const findSubscription = (scoped: Scoped, endpoint: string) =>
  scoped.findOne(pushSubscriptions, eq(pushSubscriptions.endpoint, endpoint));

if (import.meta.main) {
  // `bun run push:keys`: prints a fresh key pair to paste into .env (once per environment).
  const keys = generateVAPIDKeys();
  console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
  console.log("VAPID_SUBJECT=mailto:you@example.com   # your own address");
}
