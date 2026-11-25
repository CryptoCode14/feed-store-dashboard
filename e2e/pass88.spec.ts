// Pass 88 (§102): regression tests for the two polish fixes.
// - TV ticket overflow: a 3-feed ticket with a tag row overflowed
//   its fixed 250px card by 25px — the 44px wait time spilled over
//   the card's bottom edge onto the row below (measured in the live
//   browser, not guessed). A 4-feed ticket overflowed the same way,
//   and a NEXT UP + NEW + DELIVERY ticket wrapped its tags to two
//   rows and overflowed by 64px.
// - offline.html carried no logo and no footer — the only screen
//   with no site identity besides the brand text line.
//
// Seed pattern (Pass 67/68, §82.3/§83.2): poll until LS_KEY exists
// (the store's first persist flush) before overwriting, then reload.
import { test, expect, type Page } from "@playwright/test";

const LS_KEY = "feedstore-v2-state-v1";

const FEEDS = [
  { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
  { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
  { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
  { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
  { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
];

const SETTINGS = { role: "front", tuesdayShowTime: "8:00 AM", soundOn: true, voiceEndpoint: "" };

const line = (feedNumber: number, feedName: string, qtyLb: number, pricePerLb: number) => ({
  feedNumber,
  feedName,
  qtyLb,
  pricePerLb,
});

async function seedState(page: Page, state: unknown) {
  await page.goto("http://localhost:4173/?role=front");
  await expect.poll(() => page.evaluate((key: string) => localStorage.getItem(key), LS_KEY)).not.toBeNull();
  await page.evaluate(
    ([key, s]: [string, string]) => localStorage.setItem(key, s),
    [LS_KEY, JSON.stringify(state)] as [string, string]
  );
  await page.reload();
}

const baseState = (orders: unknown[]) => ({
  orders,
  scheduled: [],
  settings: SETTINGS,
  feeds: FEEDS,
  lastDone: null,
  lastDoneStatus: null,
  notifications: [],
  lastWeighInsReadAt: 0,
});

const mk = (
  id: string, customerNumber: number, customerName: string,
  lines: unknown[], status: string, delivery: boolean, ageMin: number
) => ({
  id, customerNumber, customerName, lines, status, delivery,
  scheduled: false, ageMin, acknowledged: true,
});

// Every ticket's content fits its 250px card: scrollHeight never
// exceeds the card height, and the wait-time row ends inside the card.
async function assertNoTicketOverflow(page: Page) {
  const bad = await page.evaluate(() => {
    const out: { name: string; overflow: number; timeBottom: number }[] = [];
    for (const a of document.querySelectorAll("article")) {
      const ar = a.getBoundingClientRect();
      const timeRow = a.querySelector(":scope > div:last-child")!;
      const tr = timeRow.getBoundingClientRect();
      const overflow = a.scrollHeight - Math.round(ar.height);
      const timeBottom = Math.round(tr.bottom - ar.top);
      if (overflow > 0 || timeBottom > Math.round(ar.height)) {
        out.push({ name: (a.textContent ?? "").slice(0, 30), overflow, timeBottom });
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
}

async function openTv(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
}

test("TV: 3-feed delivery ticket stays inside its 250px card at volume (Pass 88, §102)", async ({ page }) => {
  const orders = [
    mk("o22", 22, "Customer 22", [line(7, "Cracked Corn", 400, 0.32)], "ready", true, 40),
    mk("o18", 18, "Customer 18", [line(9, "Layer Pellets", 300, 0.41)], "ready", false, 31),
    mk("o17", 17, "A. Garcia", [line(7, "Cracked Corn", 200, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)], "weighing", true, 22),
    mk("o20", 20, "Customer 20", [line(8, "Barley", 220, 0.28)], "weighing", false, 14),
    mk("o19", 19, "Customer 19", [line(11, "Alfalfa Pellets", 150, 0.3), line(7, "Cracked Corn", 120, 0.32)], "incoming", true, 9),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  await assertNoTicketOverflow(page);
});

test("TV: a new delivery as NEXT UP carries NEXT UP + DELIVERY only, no tag wrap, no overflow (Pass 88, §102)", async ({ page }) => {
  // The one order on the board is the NEXT UP ticket, 3 feeds, 3 min
  // old, a delivery — before the fix it wore NEXT UP + NEW + DELIVERY,
  // the tags wrapped to two rows, and the ticket overflowed by 64px.
  // NEW adds nothing here: the wait time below already reads "3 min".
  const orders = [
    mk("t1", 40, "Customer 40", [line(7, "Cracked Corn", 200, 0.32), line(8, "Barley", 100, 0.28), line(9, "Layer Pellets", 100, 0.41)], "incoming", true, 3),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  const first = page.locator("section article").first();
  await expect(first.getByText("NEXT UP")).toBeVisible();
  await expect(first.getByText("DELIVERY")).toBeVisible();
  await expect(first.getByText("NEW", { exact: true })).toHaveCount(0);
  await assertNoTicketOverflow(page);
});

test("TV: a 4-feed ticket stays inside its 250px card (Pass 88, §102)", async ({ page }) => {
  const orders = [
    mk("e2", 41, "Customer 41", [line(7, "Cracked Corn", 100, 0.32), line(8, "Barley", 100, 0.28), line(9, "Layer Pellets", 100, 0.41), line(10, "Sweet Feed", 100, 0.36)], "incoming", false, 8),
    mk("e4", 43, "Customer 43", [line(7, "Cracked Corn", 100, 0.32)], "incoming", false, 15),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  await assertNoTicketOverflow(page);
});

test("offline.html carries the site identity: logo + footer, no overflow (Pass 88, §102)", async ({ page }) => {
  for (const [w, h] of [[390, 844], [1180, 820]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("http://localhost:4173/offline.html", { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    await expect(page.getByAltText("West Slope Farm & Ranch")).toBeVisible();
    await expect(page.getByText(/551 W 5th St, Delta, CO/)).toBeVisible();
    await expect(page.getByText(/Developed by Kropf Technologies/)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
  }
});
