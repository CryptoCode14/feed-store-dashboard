// End-to-end smoke + weigh notification regression (HIGH #3).
// Run: npm run test:e2e   (rebuilds, serves out/ over plain HTTP like the Pi)
import { test, expect } from "@playwright/test";

test("board loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "New order" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Scheduled" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Weigh it" })).toHaveCount(0);
});

test("demo weigh-in shows feed names, per-customer lines, and total (Customer 16)", async ({ page }) => {
  await page.goto("/?demoWeigh=16");

  // Notification must be impossible to miss: WEIGH-IN READY tag, big
  // customer name, per-feed weights big and bold (40px) with per-feed
  // dollars, ring-up total in dollars only — never a summed poundage
  // (§26: every feed is a different price).
  await expect(page.getByText("WEIGH-IN READY", { exact: true })).toBeVisible();
  await expect(page.getByText("Customer 16").first()).toBeVisible();
  await expect(page.getByText("130 lbs").first()).toBeVisible();
  await expect(page.getByText("145 lbs").first()).toBeVisible();
  await expect(page.getByText("125 lbs").first()).toBeVisible();
  await expect(page.getByText("$41.60").first()).toBeVisible();
  await expect(page.getByText("$40.60").first()).toBeVisible();
  await expect(page.getByText("$51.25").first()).toBeVisible();
  await expect(page.getByText("$133.45").first()).toBeVisible();
  await expect(page.getByText("400 lbs")).toHaveCount(0);

  // No Weigh It tab/button anywhere on the front.
  await expect(page.getByRole("button", { name: "Weigh it" })).toHaveCount(0);

  // Dismissing the notification leaves the captured lines visible on the Weigh-ins tab.
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await expect(page.getByText("WEIGH-IN READY", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await expect(page.getByText("Customer 16", { exact: true })).toBeVisible();
  // Weigh-ins tab shows the event: full and net per feed with per-feed
  // dollars, tare, ring-up. No summed poundage anywhere (§26).
  await expect(page.getByText("Weighed today", { exact: true })).toBeVisible();
  await expect(page.getByText("Tare (empty barrel): 210 lbs")).toBeVisible();
  // $133.45 appears twice: once in the today summary, once on the card.
  await expect(page.locator("text=$133.45")).toHaveCount(2);
  await expect(page.getByText("Cracked Corn").first()).toBeVisible();
});

test("weigh badge appears on weigh-in, survives dismiss, clears on Weigh-ins tab open", async ({ page }) => {
  await page.goto("/?demoWeigh=16");

  // Badge appears on the Weigh-ins tab as soon as the weigh-in arrives.
  const badge = page.locator(".count-pill");
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText("1");

  // Dismissing the banner (Got it) does NOT clear the badge: the record
  // is still unread until the tab is opened.
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await expect(page.getByText("WEIGH-IN READY", { exact: true })).toHaveCount(0);
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText("1");

  // Opening the Weigh-ins tab clears the badge.
  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await expect(badge).toHaveCount(0);
  await expect(page.getByText("Customer 16", { exact: true })).toBeVisible();
});

test("reloading with ?demoWeigh does not duplicate the weigh-in", async ({ page }) => {
  await page.goto("/?demoWeigh=16");
  await expect(page.getByText("WEIGH-IN READY", { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByText("WEIGH-IN READY", { exact: true })).toHaveCount(1);
  await expect(page.locator(".count-pill")).toHaveText("1");
});
