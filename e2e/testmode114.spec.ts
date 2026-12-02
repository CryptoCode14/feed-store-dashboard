// §114 test mode, locked in a real browser.
// - Settings loads 3 test orders; the front weigh banner rings the 903 weigh-in
// - the TV shows 3 TEST tickets inside the density-locked grid (4 cols, 250px rows)
// - the phone marks one test order done, exactly like a real order
// - Settings clears, and the board is empty again with nothing test left
//
// Seed pattern (from e2e/seed.ts): localStorage is set with page.evaluate
// + a real reload — NOT addInitScript, which re-applies on every
// navigation and would wipe the seed. The board starts EMPTY: no seed
// orders at all, only the empty persisted state, so the load path is
// the only thing that can put orders on the board.
import { test, expect, type Page } from "@playwright/test";
import { seedState } from "./seed";

const EMPTY_STATE = {
  orders: [],
  scheduled: [],
  settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: true, voiceEndpoint: "" },
  feeds: [],
  customers: [],
  sales: [],
  lastDone: null,
  lastDoneStatus: null,
  notifications: [],
  lastWeighInsReadAt: 0,
  testFeedNumbers: [],
};

test("test mode: load shows 3 TEST tickets on the TV, mark one done on the phone, clear wipes clean (§114)", async ({ page }) => {
  await seedState(page, EMPTY_STATE);

  // Board starts empty: no tickets, no badges, the clear band up.
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  await expect(page.locator("section article")).toHaveCount(0);
  await expect(page.getByText("Board is clear beyond these orders")).toBeVisible();

  // Load from Settings on the front.
  await page.goto("/?role=front");
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
  // The 903 weigh-in lands with the load: the banner proves the
  // notification path fires before we even reach Settings.
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("button", { name: "Load test orders" })).toBeVisible();
  await page.getByRole("button", { name: "Load test orders" }).click();
  await expect(page.getByText("3 test orders loaded.")).toBeVisible();

  // The front banner rings the 903 weigh-in (captured 110 lbs Layer Pellets).
  // Scoped to the banner (§114.7): a bare getByText("WEIGH-IN READY") is
  // a strict-mode violation, because getByText matches case-insensitively
  // and the rail's "Weigh-in ready" panel matches the same string.
  await page.getByRole("button", { name: "New order" }).click();
  await expect(page.locator(".weigh-arrive").getByText("WEIGH-IN READY")).toBeVisible();
  // Same scoping as the tag above: the name also renders in the rail's
  // "On the board" row and its "Weigh-in ready" panel, so the bare
  // text matches three elements.
  await expect(page.locator(".weigh-arrive").getByText("TEST - Thompson #903")).toBeVisible();

  // TV: 3 TEST tickets in the density-locked grid, 4 columns, 250px rows.
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  await expect(page.locator("section article")).toHaveCount(3);
  await expect(page.getByText("TEST", { exact: true })).toHaveCount(3);
  await expect(page.getByText("TEST - Patel #901")).toBeVisible();
  await expect(page.getByText("TEST - Garcia #902")).toBeVisible();
  await expect(page.getByText("TEST - Thompson #903")).toBeVisible();
  // Delivery order tagged; weighed order shows its captured 110 lbs.
  const garcia = page.locator("article", { hasText: "TEST - Garcia" });
  await expect(garcia.getByText("DELIVERY")).toBeVisible();
  const thompson = page.locator("article", { hasText: "TEST - Thompson" });
  await expect(thompson.getByText("110 lbs Layer Pellets")).toBeVisible();
  await expect(thompson.getByText("ON THE SCALE")).toBeVisible();
  // Density lock: 4 ticket columns + 300px Done, fixed 250px rows.
  const gridStyle = await page.locator("section .grid").first().getAttribute("style");
  expect(gridStyle).toContain("repeat(4, 1fr) 300px");
  expect(gridStyle).toContain("repeat(2, 250px)");
  await expect(page.getByText("3 orders · oldest waiting 0 min · 0 done")).toBeVisible();

  // Phone: the same 3 test cards, each badged; mark Patel done.
  await page.goto("/?role=phone");
  await expect(page.getByText("TEST", { exact: true })).toHaveCount(3);
  const patelCard = page.locator("article", { hasText: "TEST - Patel" });
  await patelCard.getByRole("button", { name: "Mark done" }).click();
  // Patel leaves the working list (the undo lives in the summary, not the card).
  await expect(page.locator("article", { hasText: "TEST - Patel" })).toHaveCount(0);
  // Patel leaves the working list; the TV counts it done.
  await page.goto("/?role=tv");
  await expect(page.locator("section article")).toHaveCount(2);
  await expect(page.getByText("2 orders · oldest waiting 0 min · 1 done")).toBeVisible();
  await expect(page.getByLabel("Done orders").getByText("1 done", { exact: true })).toBeVisible();

  // Clear from Settings: the board is empty again, nothing test left.
  await page.goto("/?role=front&section=settings");
  await expect(page.getByRole("button", { name: "Clear test orders" })).toBeVisible();
  await page.getByRole("button", { name: "Clear test orders" }).click();
  await expect(page.getByText("Test orders cleared.")).toBeVisible();
  await page.goto("/?role=tv");
  await expect(page.locator("section article")).toHaveCount(0);
  await expect(page.getByText("TEST", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Board is clear beyond these orders")).toBeVisible();
  await expect(page.getByText("0 orders · oldest waiting 0 min · 0 done")).toBeVisible();
  // The front rail is clear too: no test names survive anywhere.
  await page.goto("/?role=front");
  await expect(page.getByText("Board is clear. Nothing waiting to pull.")).toBeVisible();
  await expect(page.getByText(/TEST -/)).toHaveCount(0);
});

test("test mode: clear with nothing loaded is a harmless no-op, load is idempotent (§114)", async ({ page }: { page: Page }) => {
  await seedState(page, EMPTY_STATE);
  await page.goto("/?role=front&section=settings");
  await expect(page.getByRole("button", { name: "Clear test orders" })).toBeVisible();
  await page.getByRole("button", { name: "Clear test orders" }).click();
  await expect(page.getByText("No test orders to clear.")).toBeVisible();

  await page.getByRole("button", { name: "Load test orders" }).click();
  await expect(page.getByText("3 test orders loaded.")).toBeVisible();
  await page.getByRole("button", { name: "Load test orders" }).click();
  await expect(page.getByText("Test orders are already loaded.")).toBeVisible();
  await page.goto("/?role=tv");
  await expect(page.locator("section article")).toHaveCount(3);
});
