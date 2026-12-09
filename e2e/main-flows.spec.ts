/**
 * The main flows, as someone new on their phone would do them: create an account, sign out
 * and back in (keyboard only), add a bill, add a person, log a call. Then every main screen
 * is checked for accessibility problems, in light and dark.
 */
import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

const EMAIL = `ama-${Date.now()}@example.com`;
const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "a brand new passphrase";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const visited: Record<string, string> = {};

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext(test.info().project.use);
  page = await context.newPage();
});
test.afterAll(async () => {
  await context.close();
});

test("a fresh account can be set up from the sign-in screen", async () => {
  await page.goto("/");
  await expect(page.getByText("Welcome back.")).toBeVisible();
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Your name").fill("Ama Mensah");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Hello, Ama" })).toBeVisible();
  // A new account is guided to add people.
  await expect(page.getByRole("link", { name: "Go to People" })).toBeVisible();
});

test("sign out, then sign in again with the keyboard alone", async () => {
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /My account/ }).click();
  await expect(page.getByRole("heading", { name: "My account" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("Welcome back.")).toBeVisible();

  await page.getByLabel("Email").focus();
  await page.keyboard.type(EMAIL);
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password")).toBeFocused();
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Hello, Ama" })).toBeVisible();
});

test("change your password in My account", async () => {
  await page.goto("/account");
  await page.getByLabel("Current password").fill("not my password at all");
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("New password again").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("alert")).toHaveText("Your current password isn't right.");

  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(
    page.getByText("Password changed. Your other devices are signed out."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible(); // the old one no longer works
  await page.getByLabel("Password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Hello, Ama" })).toBeVisible();
});

test("add an account and a bill", async () => {
  await page.goto("/bills/new");
  await page.getByLabel("Account name").fill("Current account");
  await page.getByRole("button", { name: "Add account" }).click();

  await page.getByLabel("Name", { exact: true }).fill("Council tax");
  await page.getByLabel("Amount").fill("142.50");
  await page.getByLabel("Leaves from").click();
  await page.getByRole("option", { name: "Current account" }).click();
  await page.getByLabel("Next collection date").fill("2027-01-01");
  await page.getByLabel("Day of the month").fill("1");
  await page.getByRole("button", { name: "Save bill" }).click();

  await expect(page.getByText("Council tax").first()).toBeVisible();
  await expect(page.getByText("£142.50").first()).toBeVisible();
  visited.bill = new URL(page.url()).pathname;
});

test("add a person", async () => {
  await page.goto("/people");
  await page.getByRole("link", { name: "Add someone" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Mum");
  await page.getByLabel("Circle").click();
  await page.getByRole("option", { name: "Inner" }).click();
  await page.getByLabel("Phone (optional)").fill("07700 900123");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("heading", { name: "Mum" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Call" })).toHaveAttribute(
    "href",
    "tel:+447700900123",
  );
  visited.person = new URL(page.url()).pathname;
});

test("log a call", async () => {
  await page.getByRole("button", { name: "They called me" }).click();
  await expect(page.getByRole("dialog", { name: "Mum called" })).toBeVisible();
  await page.getByRole("button", { name: "We talked" }).click();
  await expect(page.getByText("Lovely. Logged your call with Mum.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Mum called" })).toBeVisible();
  await expect(page.getByText("Last spoke")).toBeVisible();
});

const SCREENS = [
  "/",
  "/week",
  "/people",
  "/todos",
  "/bills",
  "/bills/payday",
  "/settings",
  "/account",
];

const scan = (p: Page) =>
  new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();

test("a weekly slot, so Today and This week have a plan to show", async () => {
  const res = await page.request.post("/api/slots", {
    data: { weekday: 7, startTime: "10:00", lengthMin: 60, allowedModes: ["call", "text"] },
  });
  expect(res.status()).toBe(201);
});

test("add a to-do, tick it off, and undo", async () => {
  await page.getByRole("link", { name: "To-dos" }).click();
  await expect(page.getByRole("heading", { name: "To-dos" })).toBeVisible();
  await page.getByRole("button", { name: "Add a to-do" }).click();
  await page.getByLabel("What").fill("Book the MOT");
  await page.getByRole("button", { name: "Add it" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const row = page.getByRole("button", { name: /^Book the MOT/ });
  await expect(row).toContainText("15 minutes before");

  await page.getByRole("button", { name: "Done: Book the MOT" }).click();
  await expect(page.getByText("Done this week (1)")).toBeVisible();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Done: Book the MOT." })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(page.getByRole("button", { name: "Done: Book the MOT" })).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
  test(`no accessibility problems on the main screens (${scheme})`, async () => {
    await page.emulateMedia({ colorScheme: scheme });
    const problems: string[] = [];
    for (const path of [...SCREENS, visited.person ?? "", visited.bill ?? ""].filter(Boolean)) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const { violations } = await scan(page);
      for (const v of violations) {
        problems.push(
          `${path}: ${v.id} (${v.impact}) ${v.help}: ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      }
    }
    // The logging sheet, open.
    await page.goto(visited.person ?? "/people");
    await page.getByRole("button", { name: "They called me" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    for (const v of (await scan(page)).violations) {
      problems.push(`log sheet: ${v.id} (${v.impact}) ${v.help}`);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    expect(problems).toEqual([]);
  });
}

test("dark mode can be chosen in Settings, whatever the phone says, and is remembered", async () => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings");
  const html = page.locator("html");
  await expect(html).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
  await page.getByRole("button", { name: "Match my phone" }).click();
  await expect(html).not.toHaveClass(/dark/);
});

test("forgot password: ask for a link, and a used or bad link is explained", async ({
  browser,
}) => {
  const fresh = await browser.newContext(test.info().project.use);
  const p = await fresh.newPage();
  await p.goto("/sign-in");
  await p.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(p.getByLabel("Password")).toHaveCount(0);
  await p.getByLabel("Email").fill(EMAIL);
  await p.getByRole("button", { name: "Send me a reset link" }).click();
  await expect(p.getByRole("status")).toContainText("a reset link is on its way");

  await p.goto("/reset-password?token=not-a-real-token");
  await p.getByLabel("New password", { exact: true }).fill("whatever whatever");
  await p.getByLabel("New password again").fill("whatever whatever");
  await p.getByRole("button", { name: "Save new password" }).click();
  await expect(p.getByRole("alert")).toHaveText(
    "This link has been used or is out of date. Ask for a new one.",
  );
  await p.goto("/reset-password?error=INVALID_TOKEN");
  await expect(p.getByText("This link has been used or is out of date.")).toBeVisible();
  await fresh.close();
});

test("the signed-out screens are accessible too", async ({ browser }) => {
  const fresh = await browser.newContext(test.info().project.use);
  const p = await fresh.newPage();
  const problems: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme: scheme });
    for (const [path, ready] of [
      ["/sign-in", "Welcome back."],
      ["/reset-password?token=abc", "Choose a new password"],
    ] as const) {
      await p.goto(path);
      await expect(p.getByText(ready)).toBeVisible();
      for (const v of (await scan(p)).violations) problems.push(`${scheme} ${path}: ${v.id}`);
    }
    await p.goto("/sign-in");
    await p.getByRole("button", { name: "Forgot your password?" }).click();
    for (const v of (await scan(p)).violations) problems.push(`${scheme} forgot: ${v.id}`);
  }
  expect(problems).toEqual([]);
  await fresh.close();
});
