import { expect, test } from "bun:test";
import { parseEnv } from "./env";

test("parseEnv applies defaults", () => {
  const env = parseEnv({ DATABASE_URL: "postgresql:///x" });
  expect(env.PORT).toBe(3000);
  expect(env.NODE_ENV).toBe("development");
});

test("parseEnv refuses a missing DATABASE_URL", () => {
  expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
});
