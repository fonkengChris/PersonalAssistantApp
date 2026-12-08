/// <reference lib="webworker" />
// The service worker: offline app shell, plus push notifications and what tapping them does.
// Type-checked on its own (tsconfig.sw.json) because worker and DOM types clash.
import type { PushAction, PushPayload } from "@pa/shared";
import { clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  type PrecacheEntry,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<PrecacheEntry | string>;
};

// A new version takes over straight away (registerType: "autoUpdate").
self.skipWaiting();
clientsClaim();

// App shell: the built files are cached, so the app opens without a connection.
const manifest = self.__WB_MANIFEST;
precacheAndRoute(manifest);
cleanupOutdatedCaches();

// Screens are client-side routes: any navigation gets the cached index.html, except /api.
// (In development only "/" is precached, so the fallback is limited to it.)
const hasIndex = manifest.some((e) => (typeof e === "string" ? e : e.url).endsWith("index.html"));
if (hasIndex) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: [/^\/api\//] }),
  );
}

type NotificationData = { url: string; actions: PushAction[] };

function readPayload(event: PushEvent): PushPayload {
  try {
    const data = event.data?.json() as Partial<PushPayload> | undefined;
    if (data?.title) return { body: "", ...data, title: data.title };
  } catch {
    // Not JSON: show the text as it is.
  }
  return { title: "Personal Assistant", body: event.data?.text() ?? "" };
}

self.addEventListener("push", (event) => {
  const payload = readPayload(event);
  const actions = payload.actions ?? [];
  const data: NotificationData = { url: payload.url ?? "/", actions };
  // `actions` is supported by Chrome but missing from TypeScript's NotificationOptions.
  const options: NotificationOptions & { actions?: { action: string; title: string }[] } = {
    body: payload.body,
    icon: "/pwa-192x192.png",
    tag: payload.tag,
    data,
    actions: actions.map(({ action, title }) => ({ action, title })),
  };
  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data as NotificationData | undefined;
  const chosen = event.action ? data?.actions.find((a) => a.action === event.action) : undefined;
  const target = chosen?.url ?? data?.url ?? "/";
  event.waitUntil(open(target));
});

/** Opens an app screen (reusing an open window) or an outside link such as tel: or wa.me. */
async function open(target: string) {
  const url = new URL(target, self.location.origin);
  if (url.origin !== self.location.origin) {
    await self.clients.openWindow(url.href); // tel:, sms:, https://wa.me/…
    return;
  }
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
  if (existing) {
    const focused = await existing.focus();
    await focused.navigate(url.href).catch(() => self.clients.openWindow(url.href));
    return;
  }
  await self.clients.openWindow(url.href);
}
