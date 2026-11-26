// Pass 91 (§105): single-word feed shorthands resolve — a clerk types
// "corn", not "cracked corn". "customer 42 corn 400 pounds" approves as
// an order (ORDER label, not TARE), fills the form, and lands on the TV
// and the phone at $128.00 (400 x $0.32). "customer 41 wants 200 pounds
// of alfalfa" approves the same way and lands at $60.00 (200 x $0.30).
// The rejected word "pellets" (Layer Pellets AND Alfalfa Pellets) still
// asks instead of resolving. A shorthand with a weigh word still
// approves as a weigh capture: "corn capture" reads FULL WEIGHT, never
// ORDER.
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

test("a shorthand order approves as ORDER and lands on TV and phone (Pass 91, §105)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 corn 400 pounds");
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

test("a shorthand for the other end of the list approves and lands at $60.00 (Pass 91, §105)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 41 wants 200 pounds of alfalfa");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 41", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 11 · Alfalfa Pellets")).toBeVisible();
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
  await expect(ph41.getByText("200 lbs Alfalfa Pellets · $60.00")).toBeVisible();
});

test("'pellets' now asks which pellets, and a shorthand with a weigh word is still a capture (Pass 91, §105; Pass 92, §106)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 pellets 200 pounds");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // Pass 92: the generic "Tare or full weight?" is gone — the board asks
  // which pellets, with two tap choices, and no approval card yet.
  await expect(page.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Layer Pellets", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Alfalfa Pellets", exact: true })).toBeVisible();
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 pellets capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // The transcript keeps both asks: the question now appears twice.
  await expect(page.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toHaveCount(2);
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  // A different customer is a fresh order: the shorthand plus "capture"
  // approves as a weigh capture, never ORDER.
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 43 corn capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 43", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();
  await expect(approval.getByText("Full Weight")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toHaveCount(0);
});
