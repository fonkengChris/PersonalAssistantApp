import { api, unwrap } from "./api";
import { isInstalled } from "./install";

export type PushSupport = "supported" | "needs-install" | "unsupported";

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

/** Can this browser receive push? iPhones can, but only once the app is on the Home Screen. */
export function pushSupport(): PushSupport {
  const apis = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (apis) return "supported";
  if (isIos() && !isInstalled()) return "needs-install";
  return "unsupported";
}

/** The service worker registration, or null if it doesn't become ready soon. */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

/** This browser's current push subscription, if notifications are on here. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "supported") return null;
  // No need to wait for the worker to be ready: with no registration there's no subscription
  // (waiting would hold up signing out where the worker never starts).
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** "Chrome on Android", "Firefox on Linux": helps tell devices apart in Settings. */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/.test(ua)
      ? "iPhone"
      : /Mac OS X/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "this device";
  return `${browser} on ${os}`;
}

function base64UrlToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) =>
  a !== null && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);

/**
 * Asks for permission, subscribes this browser and saves it on the server.
 * Returns "denied" when the person (or the browser) says no.
 */
export async function enablePush(publicKey: string): Promise<"enabled" | "denied"> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  const reg = await registration();
  if (!reg) throw new Error("The app's background worker isn't running. Reload and try again.");

  const key = base64UrlToBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Subscribed with an old server key (keys were rotated): start afresh.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });

  const json = sub.toJSON();
  await unwrap(
    await api.push.subscriptions.$post({
      json: {
        endpoint: sub.endpoint,
        keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
        deviceLabel: deviceLabel(),
      },
    }),
  );
  return "enabled";
}

/** Turns notifications off for this browser, here and on the server. */
export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await unwrap(await api.push.subscriptions.$delete({ json: { endpoint: sub.endpoint } }));
  await sub.unsubscribe();
}
