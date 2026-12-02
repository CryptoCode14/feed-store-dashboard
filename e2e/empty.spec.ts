// §111: the live app starts EMPTY — no orders, no scheduled
// deliveries, no feed list, no demo hook. A fresh browser (no saved
// localStorage) must show honest empty states on all three screens,
// with no fake customer, order, or price anywhere. These tests run
// against the real static export with no seeding at all.
import { test, expect } from "@playwright/test";

test("TV fresh load: OPEN outlines, clear band, 0 orders, no tickets", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText("Board is clear beyond these orders")).toBeVisible();
  await expect(page.getByText("All caught up for now")).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  await expect(page.getByText("0 orders · oldest waiting 0 min · 0 done")).toBeVisible();
  const body = await page.locator("body").innerText();
  for (const fake of ["Garcia", "Patel", "Chen", "Thompson", "Miller", "Brooks", "Customer 16", "Cracked Corn", "Barley"]) {
    expect(body).not.toContain(fake);
  }
});

test("Front fresh load: empty board, empty feed picker, empty-list note", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText("Board is clear. Nothing waiting to pull.")).toBeVisible();
  await expect(page.getByText(/No feeds in the list yet/)).toBeVisible();
  const options = page.locator("select >> option");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveText("Pick a feed");
  await expect(page.getByText("Prices and feed names are placeholders")).toBeHidden();
  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await expect(page.getByText("No orders yet.")).toBeVisible();
});

test("Front Settings fresh load: empty list, Add feed offered, no price table", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText(/No feeds in the list yet/)).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add feed" })).toBeVisible();
  await expect(page.getByText("mock data")).toBeHidden();
});

test("Phone fresh load: No orders, Past says Nothing done yet today", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:4173/?role=phone", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText("No orders.")).toBeVisible();
  await page.getByRole("button", { name: /Past orders/ }).click();
  await expect(page.getByText("Nothing done yet today.")).toBeVisible();
});

test("Privacy page: no placeholder sentence, list comes from Settings", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("http://localhost:4173/privacy/", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText("placeholders only")).toBeHidden();
  await expect(page.getByText(/come from the store's own price list/)).toBeVisible();
});
