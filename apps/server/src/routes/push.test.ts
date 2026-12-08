import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../app";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { pushSubscriptions } from "../db/schema";
import { resetTestDatabase, TEST_DATABASE_URL as url } from "../db/test-utils";
import { createPusher, type SendFn } from "../push";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "correct horse battery";
const CONFIG = {
  publicKey: "test-public-key",
  privateKey: "test-private-key",
  subject: "mailto:t@example.com",
};

const sub = (name: string) => ({
  endpoint: `https://push.example.com/${name}`,
  keys: { p256dh: `p256dh-${name}`, auth: `auth-${name}` },
});

describe.skipIf(!url)("push notifications", () => {
  const { db, pool } = createDb(url ?? "");
  const auth = createAuth(db, {
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-123",
    BETTER_AUTH_URL: ORIGIN,
    SIGNUP_ALLOWLIST: [],
  });

  /** Fake push service: "gone" endpoints answer 410, "broken" ones fail, the rest succeed. */
  const calls: { endpoint: string; body: string; subject: string }[] = [];
  const send: SendFn = async (s, body, options) => {
    calls.push({ endpoint: s.endpoint, body, subject: options.vapidDetails.subject });
    if (s.endpoint.includes("gone")) throw Object.assign(new Error("Gone"), { statusCode: 410 });
    if (s.endpoint.includes("expired"))
      throw Object.assign(new Error("Not found"), { statusCode: 404 });
    if (s.endpoint.includes("broken")) throw Object.assign(new Error("Oops"), { statusCode: 500 });
    return { statusCode: 201 };
  };
  const app = createApp({ db, auth, pusher: createPusher(CONFIG, send) });
  const appWithoutPush = createApp({ db, auth });

  const call = (
    target: typeof app,
    method: string,
    path: string,
    cookie: string,
    body?: unknown,
  ) => {
    const headers = new Headers({ origin: ORIGIN, cookie });
    if (body !== undefined) headers.set("content-type", "application/json");
    return target.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const send_ = (method: string, path: string, cookie: string, body?: unknown) =>
    call(app, method, path, cookie, body);

  const signUp = async (email: string) => {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ name: "x", email, password: PASSWORD }),
    });
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };

  let alice: string;
  let bob: string;

  beforeAll(async () => {
    await resetTestDatabase(url ?? "");
    alice = await signUp("alice@example.com");
    bob = await signUp("bob@example.com");
  });
  afterAll(async () => {
    await pool.end();
  });

  test("reports the public key and starts with no devices", async () => {
    const res = await send_("GET", "/push", alice);
    expect(await res.json()).toEqual({ enabled: true, publicKey: "test-public-key", devices: [] });
  });

  test("subscribing saves the device; subscribing again just refreshes it", async () => {
    expect(
      (
        await send_("POST", "/push/subscriptions", alice, {
          ...sub("phone"),
          deviceLabel: "Android phone",
        })
      ).status,
    ).toBe(201);
    const again = await send_("POST", "/push/subscriptions", alice, {
      endpoint: sub("phone").endpoint,
      keys: { p256dh: "new-p256dh", auth: "new-auth" },
      deviceLabel: "Android phone",
    });
    expect(again.status).toBe(200);
    const rows = await db.select().from(pushSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.p256dh).toBe("new-p256dh");
  });

  test("rejects a non-https endpoint or unknown fields", async () => {
    expect(
      (
        await send_("POST", "/push/subscriptions", alice, {
          ...sub("x"),
          endpoint: "http://push.example.com/x",
        })
      ).status,
    ).toBe(400);
    expect(
      (await send_("POST", "/push/subscriptions", alice, { ...sub("x"), userId: "bob" })).status,
    ).toBe(400);
  });

  test("the test notification reaches every device; gone ones are removed (404/410)", async () => {
    for (const name of ["laptop", "gone-tablet", "expired-old-phone", "broken-browser"]) {
      await send_("POST", "/push/subscriptions", alice, sub(name));
    }
    await send_("POST", "/push/subscriptions", bob, sub("bobs-phone"));
    calls.length = 0;

    const res = await send_("POST", "/push/test", alice);
    expect(await res.json()).toEqual({ sent: 2, removed: 2, failed: 1 });
    expect(calls.map((c) => c.endpoint).sort()).toEqual(
      ["phone", "laptop", "gone-tablet", "expired-old-phone", "broken-browser"]
        .map((n) => sub(n).endpoint)
        .sort(),
    );
    expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({
      title: "Notifications are working",
      url: "/settings",
    });
    expect(calls[0]?.subject).toBe("mailto:t@example.com");

    const left = (await (await send_("GET", "/push", alice)).json()) as {
      devices: { endpoint: string; lastSuccessAt: string | null }[];
    };
    expect(left.devices.map((d) => d.endpoint).sort()).toEqual(
      ["phone", "laptop", "broken-browser"].map((n) => sub(n).endpoint).sort(),
    );
    // A failure that isn't 404/410 keeps the subscription (it may be a blip) but isn't marked a success.
    expect(left.devices.find((d) => d.endpoint.includes("broken"))?.lastSuccessAt).toBeNull();
    expect(left.devices.find((d) => d.endpoint.includes("laptop"))?.lastSuccessAt).not.toBeNull();
  });

  test("users only see, test and remove their own devices", async () => {
    const bobs = (await (await send_("GET", "/push", bob)).json()) as { devices: unknown[] };
    expect(bobs.devices).toHaveLength(1);

    await send_("DELETE", "/push/subscriptions", bob, { endpoint: sub("laptop").endpoint });
    const alices = (await (await send_("GET", "/push", alice)).json()) as { devices: unknown[] };
    expect(alices.devices).toHaveLength(3);

    calls.length = 0;
    await send_("POST", "/push/test", bob);
    expect(calls.map((c) => c.endpoint)).toEqual([sub("bobs-phone").endpoint]);
  });

  test("a browser that changes account moves its subscription to the new account", async () => {
    // Bob signs in on Alice's laptop and turns notifications on.
    expect((await send_("POST", "/push/subscriptions", bob, sub("laptop"))).status).toBe(201);
    calls.length = 0;
    await send_("POST", "/push/test", alice);
    expect(calls.some((c) => c.endpoint === sub("laptop").endpoint)).toBe(false);
  });

  test("turning notifications off removes the device", async () => {
    await send_("DELETE", "/push/subscriptions", alice, { endpoint: sub("phone").endpoint });
    const res = (await (await send_("GET", "/push", alice)).json()) as {
      devices: { endpoint: string }[];
    };
    expect(res.devices.some((d) => d.endpoint === sub("phone").endpoint)).toBe(false);
  });

  test("without VAPID keys push is off, politely", async () => {
    const info = await (await call(appWithoutPush, "GET", "/push", alice)).json();
    expect(info).toMatchObject({ enabled: false, publicKey: null });
    expect((await call(appWithoutPush, "POST", "/push/test", alice)).status).toBe(503);
    expect(
      (await call(appWithoutPush, "POST", "/push/subscriptions", alice, sub("z"))).status,
    ).toBe(503);
  });

  test("push routes need a session", async () => {
    expect((await app.request("/api/push")).status).toBe(401);
  });
});
