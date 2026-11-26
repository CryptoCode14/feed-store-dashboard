// Pass 96 (§110): regression tests for the 5-feed TV ticket overflow.
// Pass 88 (§102) left one theoretical overflow: a 5-feed ticket with a
// tag row. Measured live before the fix it was real, not theoretical:
// a 5-feed delivery MISSED ticket overflowed by 53px (scrollHeight
// 303, wait row at 299), a 5-feed NEXT UP delivery by 54px (304/300),
// a 5-feed plain ticket by 54px (304/300). The Done column never
// overflowed (its line budget prices a 5-feed entry at 8 lines).
// The fix is spacing-only (Pass 88 way): feed padding 4→0, wait
// margin 4→0, tag margin 6→2, tag vertical padding 4→2, leading-none
// on the number span and the status word, feed leading 1.375→1.1 —
// no type size, no 18px card padding, no 250px row moves.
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

const five = [
  line(7, "Cracked Corn", 100, 0.32),
  line(8, "Barley", 100, 0.28),
  line(9, "Layer Pellets", 100, 0.41),
  line(10, "Sweet Feed", 100, 0.36),
  line(11, "Alfalfa Pellets", 100, 0.3),
];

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
  lines: unknown[], status: string, delivery: boolean, ageMin: number, extra: Record<string, unknown> = {}
) => ({
  id, customerNumber, customerName, lines, status, delivery,
  scheduled: false, ageMin, acknowledged: true, ...extra,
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

// Wait-row bottom edge per ticket, in card coordinates — the
// short-ticket invariant (Pass 88, §102): 1-feed cards end at 232.
async function ticketTimeBottoms(page: Page) {
  return page.evaluate(() => {
    const out: { name: string; timeBottom: number }[] = [];
    for (const a of document.querySelectorAll("article")) {
      const ar = a.getBoundingClientRect();
      const timeRow = a.querySelector(":scope > div:last-child")!;
      const tr = timeRow.getBoundingClientRect();
      out.push({ name: (a.textContent ?? "").slice(0, 30), timeBottom: Math.round(tr.bottom - ar.top) });
    }
    return out;
  });
}

async function openTv(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
}

test("TV: 5-feed delivery MISSED ticket stays inside its 250px card (Pass 96, §110)", async ({ page }) => {
  const orders = [
    mk("a1", 40, "Customer 40", [line(7, "Cracked Corn", 400, 0.32)], "incoming", false, 40),
    mk("a2", 17, "A. Garcia", five, "weighing", true, 22),
    mk("a3", 41, "Customer 41", [line(8, "Barley", 220, 0.28)], "incoming", false, 10),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  await assertNoTicketOverflow(page);
});

test("TV: 5-feed NEXT UP delivery carries NEXT UP + DELIVERY only, no overflow (Pass 96, §110)", async ({ page }) => {
  const orders = [
    mk("b1", 42, "Customer 42", five, "incoming", true, 3),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  const first = page.locator("section article").first();
  await expect(first.getByText("NEXT UP")).toBeVisible();
  await expect(first.getByText("DELIVERY")).toBeVisible();
  await expect(first.getByText("NEW", { exact: true })).toHaveCount(0);
  await assertNoTicketOverflow(page);
});

test("TV: 5-feed plain ticket stays inside its 250px card (Pass 96, §110)", async ({ page }) => {
  const orders = [
    mk("c1", 43, "Customer 43", five, "incoming", false, 8),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  await assertNoTicketOverflow(page);
});

test("TV: 5-feed done entry does not overflow the Done column (Pass 96, §110)", async ({ page }) => {
  const orders = [
    mk("d1", 44, "Customer 44", [line(7, "Cracked Corn", 200, 0.32)], "incoming", false, 12),
    mk("d2", 45, "Customer 45", [line(9, "Layer Pellets", 150, 0.41)], "incoming", false, 6),
    mk("d3", 16, "Customer 16", five, "done", false, 30, { doneMinAgo: 5 }),
    mk("d4", 46, "Customer 46", [line(8, "Barley", 100, 0.28)], "done", false, 40, { doneMinAgo: 12 }),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  await assertNoTicketOverflow(page);
  const doneOverflow = await page.evaluate(() => {
    const aside = document.querySelector("aside")!;
    return aside.scrollHeight - Math.round(aside.getBoundingClientRect().height);
  });
  expect(doneOverflow).toBe(0);
});

test("TV: 1-feed cards still end at exactly 232 after the Pass 96 spacing cuts (Pass 96, §110)", async ({ page }) => {
  // The Pass 88 invariant: the spacing cuts must be absorbed by the
  // auto margins on short tickets, not move them. A 1-feed NEXT UP
  // and a 1-feed plain ticket both end at 232, exactly as before.
  const orders = [
    mk("e1", 40, "Customer 40", [line(7, "Cracked Corn", 400, 0.32)], "incoming", false, 40),
    mk("e2", 41, "Customer 41", [line(8, "Barley", 220, 0.28)], "incoming", false, 10),
  ];
  await seedState(page, baseState(orders));
  await openTv(page);
  const bottoms = await ticketTimeBottoms(page);
  expect(bottoms.map((b) => b.timeBottom)).toEqual([232, 232]);
});
