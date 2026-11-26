// Pass 92 (§106): "pellets" asks WHICH pellets — Layer or Alfalfa —
// with two tap choices. Tapping a choice completes the parse exactly as
// if the clerk had typed that feed: an order sentence approves as ORDER,
// a capture sentence as FULL WEIGHT. Typing the feed name or number
// after the question still works the same way.
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

test("tapping Layer Pellets approves as ORDER and lands on TV and phone at $82.00 (Pass 92, §106)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 pellets 200 pounds");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Layer Pellets", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Alfalfa Pellets", exact: true })).toBeVisible();
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  await page.getByRole("button", { name: "Layer Pellets", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 9 · Layer Pellets")).toBeVisible();
  await expect(approval.getByText("200 lbs")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
  await expect(page.getByText("Tare or full weight?", { exact: true })).toHaveCount(0);
  await approval.getByRole("button", { name: "Send order" }).click();
  await expect(page.locator('input[type="number"]').first()).toHaveValue("42");
  await expect(page.locator('input[type="number"]').nth(1)).toHaveValue("200");
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 42/)).toBeVisible();

  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await tvPage.waitForTimeout(600);
  const art42 = tvPage.locator("article", { hasText: "Customer 42" });
  await expect(art42.getByText("200 lbs Layer Pellets")).toBeVisible();

  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await phonePage.waitForTimeout(600);
  const ph42 = phonePage.locator("article", { hasText: "Customer 42" });
  await expect(ph42.getByText("200 lbs Layer Pellets · $82.00")).toBeVisible();
});

test("tapping Alfalfa Pellets approves as ORDER for Feed 11 at $60.00 (Pass 92, §106)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 41 pellets 200 pounds");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Alfalfa Pellets", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 41", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 11 · Alfalfa Pellets")).toBeVisible();
  await expect(approval.getByText("200 lbs")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
  await approval.getByRole("button", { name: "Send order" }).click();
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 41/)).toBeVisible();

  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await phonePage.waitForTimeout(600);
  const ph41 = phonePage.locator("article", { hasText: "Customer 41" });
  await expect(ph41.getByText("200 lbs Alfalfa Pellets · $60.00")).toBeVisible();
});

test("typing the feed name after the pellets question still completes as ORDER (Pass 92, §106)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 pellets 200 pounds");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("layer pellets");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 9 · Layer Pellets")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
});

test("'pellets capture' plus a tap still approves FULL WEIGHT, never ORDER (Pass 92, §106)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 pellets capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeVisible();
  await expect(page.locator("div.card.mb-4")).toHaveCount(0);
  await page.getByRole("button", { name: "Layer Pellets", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 9 · Layer Pellets")).toBeVisible();
  await expect(approval.getByText("Full Weight")).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toHaveCount(0);
});
