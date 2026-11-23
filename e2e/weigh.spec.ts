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

  // Notification must be impossible to miss and show feed names with nets.
  await expect(page.getByText("Weigh-in ready — Customer 16")).toBeVisible();
  await expect(page.getByText("Cracked Corn — 130 lbs")).toBeVisible();
  await expect(page.getByText("Barley — 145 lbs")).toBeVisible();
  await expect(page.getByText("Layer Pellets — 125 lbs")).toBeVisible();
  await expect(page.getByText("Total feed so far: 400 lbs")).toBeVisible();

  // No Weigh It tab/button anywhere on the front.
  await expect(page.getByRole("button", { name: "Weigh it" })).toHaveCount(0);

  // Dismissing the notification leaves the captured lines visible on the Weigh-ins tab.
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await expect(page.getByText("Weigh-in ready — Customer 16")).toHaveCount(0);

  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await expect(page.getByText("Customer 16", { exact: true })).toBeVisible();
  await expect(page.getByText("Cracked Corn — 130 lbs")).toBeVisible();
  await expect(page.getByText("Barley — 145 lbs")).toBeVisible();
  await expect(page.getByText("Layer Pellets — 125 lbs")).toBeVisible();
  await expect(page.getByText("Total feed so far: 400 lbs")).toBeVisible();
});
