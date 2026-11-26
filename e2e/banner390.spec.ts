// Pass 85 (§99): the front weigh banner at 390px. Below ~451px the
// per-feed row (~371px) was wider than the banner's content box, so the
// centered row overflowed the maroon by ~7px left / ~6px right and the
// first letter of each feed name and the last digit of each per-feed
// dollar painted white on white outside the box ("racked Corn",
// "$41.6?"). The fix (globals.css, ≤520px) wraps each row and caps it
// at the column width. This locks it: every leaf text element in the
// banner must sit inside the maroon box, at 390px, with all three
// per-feed dollars readable.
//
// The weigh-in used to arrive via the ?demoWeigh=16 hook (removed
// §111: the live app ships no demo hook). The banner is now seeded
// the same way every other spec seeds a board: localStorage state
// with the weighing order plus today's notification for it (the
// pass87 seed pattern). Test data only — see tests/fixtures.ts.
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

const C16 = {
  id: "ord-16",
  customerNumber: 16,
  customerName: "Customer 16",
  lines: [line(7, "Cracked Corn", 130, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)],
  status: "weighing",
  delivery: false,
  scheduled: false,
  ageMin: 6,
  acknowledged: true,
  tareLb: 210,
  fullWeightLb: 610,
  netLb: 400,
  capturedLines: [line(7, "Cracked Corn", 130, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)],
};

const NOTIF_16 = {
  id: "notif-16",
  customerNumber: 16,
  lines: [
    { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
    { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
    { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
  ],
  receivedAt: Date.now(),
};

async function seedState(page: Page, state: unknown) {
  await page.goto("http://localhost:4173/?role=front");
  await expect.poll(() => page.evaluate((key: string) => localStorage.getItem(key), LS_KEY)).not.toBeNull();
  await page.evaluate(
    ([key, s]: [string, string]) => localStorage.setItem(key, s),
    [LS_KEY, JSON.stringify(state)] as [string, string]
  );
  await page.reload();
}

const baseState = (orders: unknown[], scheduled: unknown[] = [], notifications: unknown[] = []) => ({
  orders,
  scheduled,
  settings: SETTINGS,
  feeds: FEEDS,
  lastDone: null,
  lastDoneStatus: null,
  notifications,
  lastWeighInsReadAt: 0,
});

test("front weigh banner at 390px: no per-feed text escapes the maroon box", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedState(page, baseState([C16], [], [NOTIF_16]));
  await expect(page.locator(".weigh-arrive")).toHaveCount(1);
  const m = await page.evaluate(() => {
    const banner = document.querySelector(".weigh-arrive")!;
    const bb = banner.getBoundingClientRect();
    const leaves = [...banner.querySelectorAll("*")]
      .filter((e) => e.children.length === 0 && (e.textContent ?? "").trim())
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { text: e.textContent!.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      });
    const outside = leaves.filter((l) => l.left < bb.left - 0.5 || l.right > bb.right + 0.5);
    return { banner: { left: bb.left, right: bb.right }, leaves, outside };
  });
  expect(m.outside).toEqual([]);
  // All three per-feed dollars fully readable, ring-up intact.
  const body = await page.locator("body").innerText();
  expect(body).toContain("$41.60");
  expect(body).toContain("$40.60");
  expect(body).toContain("$51.25");
  expect(body).toContain("$133.45");
});

test("front weigh banner at 1180px: one row per feed, unchanged by the 520px fix", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedState(page, baseState([C16], [], [NOTIF_16]));
  await expect(page.locator(".weigh-arrive")).toHaveCount(1);
  const m = await page.evaluate(() => {
    const banner = document.querySelector(".weigh-arrive")!;
    const bb = banner.getBoundingClientRect();
    const rows = [...banner.querySelectorAll(".weigh-banner-line")].map((e) => {
      const r = e.getBoundingClientRect();
      return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) };
    });
    return { bannerLeft: bb.left, bannerRight: bb.right, rows };
  });
  // Three feed rows, each on its own line, all inside the maroon box.
  expect(m.rows).toHaveLength(3);
  expect(new Set(m.rows.map((r) => r.top)).size).toBe(3);
  for (const r of m.rows) {
    expect(r.left).toBeGreaterThanOrEqual(m.bannerLeft);
    expect(r.right).toBeLessThanOrEqual(m.bannerRight);
  }
  const body = await page.locator("body").innerText();
  expect(body).toContain("$133.45");
});

test("front weigh banner at 390px: ring-up stacks tight under the per-feed block, label centered", async ({ page }) => {
  // Pass 85 (§99): the weigh-row's 96px gap is the desktop column gap;
  // once the ring-up wraps below the per-feed block it became a ~55px
  // vertical void of dead maroon between the last per-feed dollar and
  // RING UP (§98.6 shape). The ≤520px fix tightens the wrapped gap to
  // 20px and centers the RING UP label over the number (it used to sit
  // right-aligned over the number's right edge).
  await page.setViewportSize({ width: 390, height: 844 });
  await seedState(page, baseState([C16], [], [NOTIF_16]));
  await expect(page.locator(".weigh-arrive")).toHaveCount(1);
  const m = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="weigh-row"]')!;
    const lastLine = [...row.querySelectorAll(".weigh-banner-line")].pop()!;
    const dollar = lastLine.querySelectorAll("span")[2];
    const ringUp = row.querySelector(":scope > div:last-child")!;
    const label = ringUp.children[0];
    const number = ringUp.children[1];
    const d = dollar.getBoundingClientRect();
    const l = label.getBoundingClientRect();
    const n = number.getBoundingClientRect();
    return {
      gap: Math.round(l.top - d.bottom),
      labelCx: Math.round(l.left + l.width / 2),
      numberCx: Math.round(n.left + n.width / 2),
    };
  });
  expect(m.gap).toBeLessThan(40);
  expect(Math.abs(m.labelCx - m.numberCx)).toBeLessThanOrEqual(12);
});
