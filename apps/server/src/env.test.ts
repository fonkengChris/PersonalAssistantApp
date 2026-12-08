import { expect, test } from "bun:test";
import { parseEnv } from "./env";

const valid = {
  DATABASE_URL: "postgresql:///x",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:5173",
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
  });
  expect(ok.NODE_ENV).toBe("production");
});
