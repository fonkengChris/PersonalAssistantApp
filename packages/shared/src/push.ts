import { z } from "zod";

/** What the browser's PushSubscription.toJSON() gives us, as stored in push_subscriptions. */
export const PushSubscribeSchema = z.strictObject({
  endpoint: z.url().refine((u) => u.startsWith("https://"), "Push endpoints are always https"),
  keys: z.strictObject({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
  /** A friendly name for Settings, e.g. "Android phone". */
  deviceLabel: z.string().trim().max(60).nullable().optional(),
});
export type PushSubscribe = z.infer<typeof PushSubscribeSchema>;

export const PushUnsubscribeSchema = z.strictObject({ endpoint: z.url() });

/** A button on a notification. `url` may be an app path ("/bills/…") or a tel:/sms:/wa.me link. */
export type PushAction = { action: string; title: string; url: string };

/** The JSON the server sends and the service worker shows. Keep it small (push payloads cap at ~4 KB). */
export type PushPayload = {
  title: string;
  body: string;
  /** Opened when the notification itself is tapped. Defaults to "/". */
  url?: string;
  /** Notifications with the same tag replace each other instead of stacking. */
  tag?: string;
  actions?: PushAction[];
};
