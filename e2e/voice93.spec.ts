// Pass 93 (§107): feed is asked BEFORE action. "customer 16 400 pounds"
// is genuinely ambiguous (order or weigh) — the board asks "Which feed?"
// instead of assuming weigh intent with "Tare or full weight?". The
// action question still follows once the feed is known, and the weigh
// path (tare / capture) still completes. The bare variant "16 400
// pounds" asks the same feed question instead of approving a phantom
// Feed 400 (the second number is the quantity, not a feed).
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

async function typeOrder(page: any, text: string) {
  await page.getByPlaceholder(/Type it like you would say it/).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForTimeout(300);
}

test("'customer 16 400 pounds' asks which feed, then the weigh question, then tare completes (Pass 93, §107)", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await typeOrder(page, "customer 16 400 pounds");
  await expect(page.getByText("Which feed?", { exact: true })).toBeVisible();
  await expect(page.getByText("Tare or full weight?", { exact: true })).toHaveCount(0);
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  await typeOrder(page, "feed 7");
  await expect(page.getByText("Tare or full weight?", { exact: true })).toBeVisible();
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  await typeOrder(page, "tare");
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 16", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();
  await expect(approval.getByText("Tare", { exact: true })).toBeVisible();
});

test("'16 400 pounds' asks which feed instead of approving a phantom Feed 400 (Pass 93, §107)", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await typeOrder(page, "16 400 pounds");
  await expect(page.getByText("Which feed?", { exact: true })).toBeVisible();
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  await expect(page.getByText("Feed 400")).toHaveCount(0);
  // A bare "7" answers the feed question, then the weigh question
  // follows — the action question is still asked, not skipped.
  await typeOrder(page, "7");
  await expect(page.getByText("Tare or full weight?", { exact: true })).toBeVisible();
  await typeOrder(page, "tare");
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 16", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();
  await expect(approval.getByText("Tare", { exact: true })).toBeVisible();
});

test("'customer 16 order 400 pounds' asks which feed too — the word order adds no action (Pass 93, §107)", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await typeOrder(page, "customer 16 order 400 pounds");
  await expect(page.getByText("Which feed?", { exact: true })).toBeVisible();
  await expect(page.getByText("Tare or full weight?", { exact: true })).toHaveCount(0);
});
