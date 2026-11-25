// Pass 87 (§101): regression tests for the four polish fixes.
// - Weigh-ins card headers: the customer name never breaks
//   mid-identifier at 390px (was "Customer" over "17").
// - Weigh-ins strip: "Lines weighed" keeps all three numerals on
//   one shared baseline at 390px (was ~23px low when the label
//   wrapped to two lines).
// - Scheduled: a number-only customer prints once, not
//   "Customer 50 — Customer 50".
// - /privacy carries the site identity: logo header + app footer.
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

// Two multi-feed earlier cards (no weigh-in event today): the shape
// that wrapped "Customer 17" across two lines at 390px before the fix.
const EARLIER = [
  {
    id: "ord-w16", customerNumber: 16, customerName: "Customer 16",
    lines: [line(7, "Cracked Corn", 130, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)],
    status: "weighing", delivery: false, scheduled: false, ageMin: 6, acknowledged: true,
    tareLb: 210, fullWeightLb: 610, netLb: 400,
    capturedLines: [line(7, "Cracked Corn", 130, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)],
  },
  {
    id: "ord-w17", customerNumber: 17, customerName: "Customer 17",
    lines: [line(7, "Cracked Corn", 200, 0.32), line(10, "Sweet Feed", 90, 0.36), line(11, "Alfalfa Pellets", 150, 0.3)],
    status: "ready", delivery: false, scheduled: false, ageMin: 22, acknowledged: true,
    tareLb: 185, fullWeightLb: 625, netLb: 420,
    capturedLines: [line(7, "Cracked Corn", 180, 0.32), line(10, "Sweet Feed", 90, 0.36), line(11, "Alfalfa Pellets", 150, 0.3)],
  },
];

test("Weigh-ins: earlier-card customer name stays on one line at 390px (Pass 87, §101)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedState(page, baseState(EARLIER));
  await page.goto("http://localhost:4173/?role=front&section=weighins", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  // The name div is one line: 17px type measures 26px tall for one
  // line (line-height ~1.5); a wrapped name would be ~52px.
  for (const n of [16, 17]) {
    const h = await page.evaluate((num: number) => {
      const card = document.querySelector(`[data-testid="earlier-card-${num}"]`)!;
      const name = [...card.querySelectorAll("div")].find((d) => d.textContent === `Customer ${num}`)!;
      return Math.round(name.getBoundingClientRect().height);
    }, n);
    expect(h).toBeLessThanOrEqual(30);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test("Weigh-ins: event-card name on one line and strip numerals share a baseline at 390px (Pass 87, §101)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // One weigh-in event today for Customer 16 (3 feeds), so the event
  // card renders AND the strip counts 1 weighed / 3 lines.
  const now = Date.now();
  const notifications = [
    {
      id: "n-16", customerNumber: 16,
      lines: [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ],
      receivedAt: now,
    },
  ];
  await seedState(page, baseState([EARLIER[0]], [], notifications));
  await page.goto("http://localhost:4173/?role=front&section=weighins", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const nameH = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="weighed-card-16"]')!;
    const name = [...card.querySelectorAll("div")].find((d) => d.textContent === "Customer 16")!;
    return Math.round(name.getBoundingClientRect().height);
  });
  expect(nameH).toBeLessThanOrEqual(30);
  // Strip at 390px is 2+1 (Pass 87, §101): the two counts share the
  // first row on one baseline with one-line labels, and the ring-up
  // takes its own full-width row below — the 32px total no longer
  // steals width and wraps the labels.
  const strip = await page.evaluate(() => {
    const labels = ["Weighed today", "Lines weighed", "To ring up"].map(
      (t) => [...document.querySelectorAll("div")].find((d) => d.textContent === t)!
    );
    return {
      labelH: labels.map((l) => Math.round(l.getBoundingClientRect().height)),
      countTops: labels.slice(0, 2).map((l) => Math.round(l.parentElement!.children[1].getBoundingClientRect().top)),
      ringUpTop: Math.round(labels[2].parentElement!.children[1].getBoundingClientRect().top),
      countTop: Math.round(labels[0].parentElement!.children[1].getBoundingClientRect().top),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  for (const h of strip.labelH) expect(h).toBeLessThanOrEqual(20);
  expect(Math.abs(strip.countTops[0] - strip.countTops[1])).toBeLessThanOrEqual(2);
  expect(strip.ringUpTop).toBeGreaterThan(strip.countTop);
  expect(strip.overflow).toBe(0);
  expect(await page.getByText("Lines weighed").count()).toBe(1);
  expect(await page.getByText("Feed lines weighed").count()).toBe(0);
  // Same strip at 500px (inside the ≤520px breakpoint): labels still
  // one line, counts on one baseline, no overflow.
  await page.setViewportSize({ width: 500, height: 844 });
  await page.waitForTimeout(300);
  const strip500 = await page.evaluate(() => {
    const labels = ["Weighed today", "Lines weighed", "To ring up"].map(
      (t) => [...document.querySelectorAll("div")].find((d) => d.textContent === t)!
    );
    return {
      labelH: labels.map((l) => Math.round(l.getBoundingClientRect().height)),
      countTops: labels.slice(0, 2).map((l) => Math.round(l.parentElement!.children[1].getBoundingClientRect().top)),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  for (const h of strip500.labelH) expect(h).toBeLessThanOrEqual(20);
  expect(Math.abs(strip500.countTops[0] - strip500.countTops[1])).toBeLessThanOrEqual(2);
  expect(strip500.overflow).toBe(0);
});

test("Scheduled: number-only customer prints once, named customer keeps the dash form (Pass 87, §101)", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const scheduled = [
    {
      id: "sch-50", customerNumber: 50, customerName: "Customer 50",
      lines: [line(7, "Cracked Corn", 120, 0.32)], delivery: true, day: "Tuesday", showTime: "8:00 AM",
    },
    {
      id: "sch-17", customerNumber: 17, customerName: "A. Garcia",
      lines: [line(7, "Cracked Corn", 200, 0.32)], delivery: true, day: "Tuesday", showTime: "8:00 AM",
    },
  ];
  await seedState(page, baseState([], scheduled));
  await page.goto("http://localhost:4173/?role=front&section=scheduled", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText("Customer 50", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Customer 50 — Customer 50")).toHaveCount(0);
  await expect(page.getByText("Customer 17 — A. Garcia")).toBeVisible();
});

test("Privacy: logo header and app footer at 390px and 1920px (Pass 87, §101)", async ({ page }) => {
  for (const [w, h] of [[390, 844], [1920, 1080]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("http://localhost:4173/privacy", { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    await expect(page.getByAltText("West Slope Farm & Ranch")).toBeVisible();
    await expect(page.getByText("© 2026 West Slope Farm & Ranch Delta · Developed by Kropf Technologies")).toBeVisible();
    await expect(page.locator("footer", { hasText: "551 W 5th St, Delta, CO" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
  }
});
