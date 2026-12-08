/**
 * The main flows, as someone new on their phone would do them: create an account, sign out
 * and back in (keyboard only), add a bill, add a person, log a call. Then every main screen
 * is checked for accessibility problems, in light and dark.
 */
import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

const EMAIL = `ama-${Date.now()}@example.com`;
const PASSWORD = "correct horse battery staple";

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

const SCREENS = ["/", "/week", "/people", "/bills", "/bills/payday", "/settings"];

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

test("the sign-in screen is accessible too", async ({ browser }) => {
  const fresh = await browser.newContext(test.info().project.use);
  const p = await fresh.newPage();
  for (const scheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto("/sign-in");
    await expect(p.getByText("Welcome back.")).toBeVisible();
    const { violations } = await new AxeBuilder({ page: p })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations.map((v) => `${scheme}: ${v.id} ${v.help}`)).toEqual([]);
  }
  await fresh.close();
});
