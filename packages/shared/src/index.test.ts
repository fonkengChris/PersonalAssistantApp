import { expect, test } from "bun:test";
import { APP_NAME } from "./index";

test("exports the app name", () => {
  expect(APP_NAME).toBe("Personal Assistant");
});
