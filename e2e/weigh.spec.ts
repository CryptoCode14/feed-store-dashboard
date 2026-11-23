// End-to-end smoke + weigh re-chain regression (HIGH #3).
// Run: npm run test:e2e   (rebuilds, serves out/ over plain HTTP like the Pi)
import { test, expect } from "@playwright/test";

test("board loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Weigh it" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New order" })).toBeVisible();
});

test("deleting a middle capture re-chains the nets (Customer 16)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Weigh it" }).click();
  await page.getByRole("button", { name: "Try the Customer 16 example" }).click();

  const capture = page.getByRole("button", { name: "Capture full weight" });
  await capture.click(); // Feed 7: full 340, net 130
  await capture.click(); // Feed 8: full 485, net 145
  await capture.click(); // Feed 9: full 610, net 125

  await expect(page.getByText("Full Weight 340 lbs, Net 130 lbs")).toBeVisible();
  await expect(page.getByText("Full Weight 485 lbs, Net 145 lbs")).toBeVisible();
  await expect(page.getByText("Full Weight 610 lbs, Net 125 lbs")).toBeVisible();
  await expect(page.getByText("400 lbs")).toBeVisible();

  // Delete the middle line: Feed 9 must re-chain against Feed 7's full
  // (610 - 340 = 270), not keep its stale net of 125.
  await page.getByRole("button", { name: "Delete Feed 8 capture" }).click();
  await expect(page.getByText("Full Weight 610 lbs, Net 270 lbs")).toBeVisible();
  await expect(page.getByText("Full Weight 485 lbs, Net 145 lbs")).toHaveCount(0);
  await expect(page.getByText("400 lbs")).toBeVisible();

  // One more capture must chain off the new last weight (610), not the
  // deleted line's weight.
  await page.getByRole("button", { name: "Capture full weight" }).click();
  await expect(page.getByText("That weight is not above the last weight - check the scale and try again")).toBeVisible();
  await expect(page.getByText("Full Weight 340 lbs, Net 130 lbs")).toHaveCount(1);
  await expect(page.getByText("400 lbs")).toBeVisible();

  const weigh = page.locator("section", { hasText: "Weigh it" });
  await weigh.locator('input[type="number"]').nth(1).fill("10"); // feed number
  await weigh.locator('input[type="number"]').nth(2).fill("700"); // hand weight
  await capture.click();
  await expect(page.getByText("Full Weight 700 lbs, Net 90 lbs")).toBeVisible();
  await expect(page.getByText("490 lbs")).toBeVisible();
});
