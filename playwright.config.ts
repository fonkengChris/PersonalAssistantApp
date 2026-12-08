import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests (Stage 17): the built web app served by the real Bun server, against its
 * own throwaway database, in a phone-sized Chromium. `bun run e2e`.
 */
const PORT = 3100;
const ORIGIN = `http://localhost:${PORT}`;
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql:///pa_test_e2e?host=/var/run/postgresql";

export default defineConfig({
  testDir: "e2e",
  // One account flows through the tests in order.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Pixel 7"],
    baseURL: ORIGIN,
    locale: "en-GB",
    timezoneId: "Europe/London",
    // The service worker caches the app; tests want the server's every response.
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "bun run --filter @pa/web build && bun e2e/serve.ts",
    url: `${ORIGIN}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      NODE_ENV: "test",
      PORT: String(PORT),
      DATABASE_URL,
      BETTER_AUTH_URL: ORIGIN,
      BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-123",
      SIGNUP_ALLOWLIST: "",
      SCHEDULER: "off",
      WEB_DIST_DIR: "apps/web/dist",
      VAPID_PUBLIC_KEY: "",
      VAPID_PRIVATE_KEY: "",
      RESEND_API_KEY: "",
    },
  },
});
