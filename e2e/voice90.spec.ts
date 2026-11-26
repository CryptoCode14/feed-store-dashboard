// Pass 90 (§104): a plain typed order sentence lands as an order.
// - "customer 42 feed 7 400 pounds" (no tare/capture word) used to get
//   "Tare or full weight?" back and fill nothing. It now approves as an
//   order (ORDER label, not TARE), fills the form, and lands on the TV
//   and the phone at $128.00 (400 x $0.32).
// - The Pass 89 sentence by feed NAME — "Customer 41 wants 200 pounds
//   of cracked corn" — approves the same way and lands at $64.00.
// - The weigh words still approve as weigh captures: "capture" reads
//   FULL WEIGHT and "tare" reads TARE, never ORDER.
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

test("plain typed order sentence approves as ORDER and lands on TV and phone (Pass 90, §104)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 feed 7 400 pounds");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();
  await expect(approval.getByText("400 lbs")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
  await expect(page.getByText("Tare or full weight?", { exact: true })).toHaveCount(0);
  await approval.getByRole("button", { name: "Send order" }).click();
  await expect(page.locator('input[type="number"]').first()).toHaveValue("42");
  await expect(page.locator('input[type="number"]').nth(1)).toHaveValue("400");
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 42/)).toBeVisible();

  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await tvPage.waitForTimeout(600);
  const art42 = tvPage.locator("article", { hasText: "Customer 42" });
  await expect(art42.getByText("400 lbs Cracked Corn")).toBeVisible();

  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await phonePage.waitForTimeout(600);
  const ph42 = phonePage.locator("article", { hasText: "Customer 42" });
  await expect(ph42.getByText("400 lbs Cracked Corn · $128.00")).toBeVisible();
});

test("the Pass 89 sentence by feed name approves as ORDER and lands at $64.00 (Pass 90, §104)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("Customer 41 wants 200 pounds of cracked corn");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 41", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();
  await expect(approval.getByText("200 lbs")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
  await expect(page.getByText("Tare or full weight?", { exact: true })).toHaveCount(0);
  await approval.getByRole("button", { name: "Send order" }).click();
  await expect(page.locator('input[type="number"]').first()).toHaveValue("41");
  await expect(page.locator('input[type="number"]').nth(1)).toHaveValue("200");
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 41/)).toBeVisible();

  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await phonePage.waitForTimeout(600);
  const ph41 = phonePage.locator("article", { hasText: "Customer 41" });
  await expect(ph41.getByText("200 lbs Cracked Corn · $64.00")).toBeVisible();
});

test("weigh words still approve as weigh captures, never ORDER (Pass 90, §104)", async ({ page }) => {
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  const approval = page.locator("div.card.mb-4");
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 feed 7 capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(approval.getByText("Full Weight")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toHaveCount(0);
  await approval.getByRole("button", { name: "Fix it" }).click();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 43 feed 8 tare");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(approval.getByText("Tare", { exact: true })).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toHaveCount(0);
});
