// §112: backend + database job, locked in e2e.
// - Sales section: empty state on a board with no sales; the seeded
//   sale renders (strip, today's ledger, per-day list).
// - Marking done on the phone records a sale the front Weigh-ins tab
//   then shows (the record-on-done path, end to end).
// - Front form phone/address land on the stored order.
// - Settings feed rename / remove (two-tap, blocked on open orders)
//   and bulk import, through the real UI.
// What is NOT duplicated here (locked in vitest): sale idempotency,
// undo removing the sale, the sync outbox + request builder
// (lib/backend.test.ts), the pure sale helpers (lib/data.test.ts).

import { test, expect, type Page } from "@playwright/test";
import { seedState, LS_KEY } from "./seed";
import { fixtureState } from "../tests/fixtures";

const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const SALE = {
  id: "00000000-0000-4000-8000-000000000014",
  orderId: "ord-14",
  customerNumber: 14,
  customerName: "D. Miller",
  phone: "",
  address: "",
  delivery: false,
  lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 180, pricePerLb: 0.28, amount: 50.4 }],
  totalAmount: 50.4,
  rungUpAtMs: Date.now(),
  day: localDay(Date.now()),
};

async function openWeighins(page: Page) {
  await page.goto("/?role=front");
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
  await page.getByRole("button", { name: /Weigh-ins/ }).click();
  await expect(page.getByTestId("sales-section")).toBeVisible();
}

test("Weigh-ins Sales section is empty when nothing has been rung up", async ({ page }) => {
  await seedState(page, fixtureState({ sales: [], customers: [] }));
  await openWeighins(page);
  const section = page.getByTestId("sales-section");
  await expect(section.getByText("No sales recorded yet.")).toBeVisible();
  await expect(section.getByText("Sales today")).toHaveCount(0);
});

test("a seeded sale renders: strip, today's ledger, and the per-day list", async ({ page }) => {
  await seedState(page, fixtureState({ sales: [SALE] }));
  await openWeighins(page);
  const section = page.getByTestId("sales-section");
  await expect(section.getByText("Sales today")).toBeVisible();
  await expect(section.getByText("Total rung up today")).toBeVisible();
  await expect(section.getByText("$50.40")).toHaveCount(4);
  await expect(section.getByText("Barley")).toHaveCount(2);
  await expect(section.getByText(/1 sale ·/)).toBeVisible();
});

test("marking done on the phone records a sale the front Weigh-ins tab shows", async ({ page }) => {
  await seedState(page, fixtureState({ sales: [], customers: [] }));
  // Phone: mark the Garcia order done (ordered 200 lbs, no capture).
  await page.goto("/?role=phone");
  await expect(page.locator("article", { hasText: "A. Garcia" }).getByRole("button", { name: "Mark done" })).toBeVisible();
  await page.locator("article", { hasText: "A. Garcia" }).getByRole("button", { name: "Mark done" }).click();
  // The card leaves the phone's Orders list once done.
  await expect(page.locator("article", { hasText: "A. Garcia" })).toHaveCount(0);
  // Front, same browser profile (shared localStorage): the sale is there.
  await openWeighins(page);
  const section = page.getByTestId("sales-section");
  await expect(section.getByText("Sales today")).toBeVisible();
  await expect(section.getByText("$64.00")).toHaveCount(4);
});

test("the front form stores phone and address on the order", async ({ page }) => {
  await seedState(page, fixtureState());
  await page.goto("/?role=front");
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
  await page.getByLabel("Phone (optional)").fill("555-0142");
  await page.getByLabel("Address (optional, for deliveries)").fill("12 County Rd");
  // §115: no customer number to type — Send assigns the first of the day.
  await page.locator("select").first().selectOption("7");
  await page.locator('input[type="number"]').first().fill("130");
  await page.getByRole("button", { name: /^Send order$/ }).click();
  await expect(page.getByText(/Order sent — Customer 1/)).toBeVisible();
  const orders = await page.evaluate(
    (key: string) => JSON.parse(localStorage.getItem(key)!).orders,
    LS_KEY
  );
  const sent = orders.find((o: { customerNumber: number }) => o.customerNumber === 1);
  expect(sent.customerPhone).toBe("555-0142");
  expect(sent.customerAddress).toBe("12 County Rd");
});

test("Settings rename + remove + bulk import work through the real UI", async ({ page }) => {
  await seedState(page, fixtureState());
  await page.goto("/?role=front&section=settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  // Rename Feed 7 inline.
  await page.getByRole("button", { name: "Rename Feed 7" }).click();
  await page.getByLabel("New name for Feed 7").fill("Renamed Feed");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Feed 7 · Renamed Feed")).toBeVisible();

  // Remove is two-tap and blocked while open orders use the feed.
  await page.getByRole("button", { name: "Remove Feed 7" }).click();
  await expect(page.getByRole("button", { name: "Remove Feed 7" })).toHaveText("Tap again");
  await page.getByRole("button", { name: "Remove Feed 7" }).click();
  await expect(page.getByText(/is on 2 open orders/)).toBeVisible();
  await expect(page.getByText("Feed 7 · Renamed Feed")).toBeVisible();

  // Bulk import: one new feed, one existing number, one bad line.
  await page.getByLabel("Bulk import feed list").fill("12, Test Feed Twelve, 0.35\n7, Renamed Feed, 0.32\nbad line");
  await page.getByRole("button", { name: "Import feeds" }).click();
  await expect(page.getByText(/Imported 1 feed\./)).toBeVisible();
  await expect(page.getByText(/Skipped 2:/)).toBeVisible();
  await expect(page.getByText("Feed 12 · Test Feed Twelve")).toBeVisible();
});
