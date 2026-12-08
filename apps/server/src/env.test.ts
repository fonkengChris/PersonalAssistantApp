import { expect, test } from "bun:test";
import { parseEnv, pushConfig } from "./env";

const valid = {
  DATABASE_URL: "postgresql:///x",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:5173",
};

const vapid = {
  VAPID_PUBLIC_KEY: "public",
  VAPID_PRIVATE_KEY: "private",
  VAPID_SUBJECT: "mailto:me@example.com",
};

test("parseEnv applies defaults", () => {
  const env = parseEnv(valid);
  expect(env.PORT).toBe(3000);
  expect(env.NODE_ENV).toBe("development");
  expect(env.SIGNUP_ALLOWLIST).toEqual([]);
});

test("parseEnv splits and lower-cases the sign-up allowlist", () => {
  const env = parseEnv({ ...valid, SIGNUP_ALLOWLIST: " Me@Example.com, you@example.com ," });
  expect(env.SIGNUP_ALLOWLIST).toEqual(["me@example.com", "you@example.com"]);
});

test("parseEnv refuses missing or weak settings", () => {
  expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(/BETTER_AUTH_SECRET/);
});

test("production requires https and an invite list", () => {
  const prod = { ...valid, NODE_ENV: "production" };
  expect(() => parseEnv(prod)).toThrow(/BETTER_AUTH_URL[\s\S]*SIGNUP_ALLOWLIST/);
  const ok = parseEnv({
    ...prod,
    BETTER_AUTH_URL: "https://pa.example.com",
    SIGNUP_ALLOWLIST: "me@example.com",
    ...vapid,
  });
  expect(ok.NODE_ENV).toBe("production");
});

test("push is off without VAPID keys, and needs both keys and a subject to be on", () => {
  expect(pushConfig(parseEnv(valid))).toBeNull();
  expect(pushConfig(parseEnv({ ...valid, ...vapid }))).toEqual({
    publicKey: "public",
    privateKey: "private",
    subject: "mailto:me@example.com",
  });
  expect(() => parseEnv({ ...valid, VAPID_PUBLIC_KEY: "public" })).toThrow(/VAPID_PRIVATE_KEY/);
  expect(() => parseEnv({ ...valid, ...vapid, VAPID_SUBJECT: "me@example.com" })).toThrow(
    /VAPID_SUBJECT/,
  );
});

test("production requires push", () => {
  const prod = {
    ...valid,
    NODE_ENV: "production",
    BETTER_AUTH_URL: "https://pa.example.com",
    SIGNUP_ALLOWLIST: "me@example.com",
  };
  expect(() => parseEnv(prod)).toThrow(/VAPID_PUBLIC_KEY/);
});
