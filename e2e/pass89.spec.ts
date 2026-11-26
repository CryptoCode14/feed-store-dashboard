// Pass 89 (§103): regression tests for the over-fill flag on the front
// Weigh-ins tab.
//
// Tell, found by eye on fresh screenshots (probe89, stamp 202611252331):
// a short fill got a bold "· short N lbs" flag, but an over fill printed
// only "· ordered N lbs" in soft gray — no flag at all — on both the weigh
// event cards and the "Weighed earlier" cards. The code comment at the
// short site already stated the intent ("so a short or over fill reads
// at a glance"); only short was implemented. The fix mirrors short with
// an "over" span in both places, same warning color and weight.
//
// Seed: Customer 23's event weighs Layer Pellets 145 lbs against 125
// ordered (over 20) on the same card that shorts Cracked Corn 180
// against 200 (short 20), so one card proves both flags coexist and the
// ring-up is unchanged ($57.60 + $40.60 + $59.45 = $157.65). Customer
// 29's earlier card weighs Barley 160 lbs against 145 ordered (over 15),
// ring-up $86.40 (130 x $0.32 + 160 x $0.28).
import { test, expect } from "@playwright/test";

const FEEDS = [
  { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
  { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
  { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
  { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
  { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
];
const line = (feedNumber: number, qtyLb: number) => {
  const f = FEEDS.find((x) => x.feedNumber === feedNumber)!;
  return { feedNumber, feedName: f.feedName, qtyLb, pricePerLb: f.pricePerLb };
};

function seed() {
  const now = Date.now();
  // Pass 90 (§104): the whole receivedAt window shifts forward if its
  // oldest entry would fall before local midnight — pruneNotifications
  // drops pre-midnight entries. Shifting preserves every gap and the
  // relative order (a flat per-entry clamp inverted the order at the
  // boundary); at normal hours the shift is 0.
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const shift = Math.max(0, dayStart.getTime() + 60000 - (now - 14 * 60000));
  const at = (minsAgo: number) => now - minsAgo * 60000 + shift;
  return JSON.stringify({
    orders: [
      { id: "ord-23", customerNumber: 23, customerName: "Customer 23", lines: [line(7, 200), line(8, 145), line(9, 125)], status: "weighing", delivery: false, scheduled: false, ageMin: 12, acknowledged: true, tareLb: 210, fullWeightLb: 610, netLb: 470, capturedLines: [line(7, 180), line(8, 145), line(9, 145)] },
      { id: "ord-24", customerNumber: 24, customerName: "Customer 24", lines: [line(10, 100), line(11, 110)], status: "incoming", delivery: true, scheduled: false, ageMin: 18, acknowledged: true },
      { id: "ord-29", customerNumber: 29, customerName: "Customer 29", lines: [line(7, 130), line(8, 145)], status: "weighing", delivery: false, scheduled: false, ageMin: 41, acknowledged: true, tareLb: 210, fullWeightLb: 500, netLb: 290, capturedLines: [line(7, 130), line(8, 160)] },
      { id: "ord-30", customerNumber: 30, customerName: "Customer 30", lines: [line(9, 125)], status: "weighing", delivery: false, scheduled: false, ageMin: 35, acknowledged: true, tareLb: 210, fullWeightLb: 335, netLb: 125 },
    ],
    scheduled: [],
    settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: false, voiceEndpoint: "" },
    feeds: FEEDS,
    lastDone: null,
    lastDoneStatus: null,
    notifications: [
      { id: "n23", customerNumber: 23, lines: [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }, { feedNumber: 8, fullWeightLb: 355, netLb: 145 }, { feedNumber: 9, fullWeightLb: 355, netLb: 145 }], receivedAt: at(4) },
      { id: "n24", customerNumber: 24, lines: [{ feedNumber: 10, fullWeightLb: 310, netLb: 100 }, { feedNumber: 11, fullWeightLb: 320, netLb: 110 }], receivedAt: at(9) },
      { id: "n16", customerNumber: 16, lines: [{ feedNumber: 7, fullWeightLb: 340, netLb: 130 }, { feedNumber: 8, fullWeightLb: 485, netLb: 145 }, { feedNumber: 9, fullWeightLb: 610, netLb: 125 }], receivedAt: at(14) },
    ],
    lastWeighInsReadAt: 0,
  });
}

async function openWeighIns(page: import("@playwright/test").Page) {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript((s) => localStorage.setItem("feedstore-v2-state-v1", s), seed());
  await page.goto("/?role=front");
  await page.getByRole("button", { name: /^Weigh-ins/ }).click();
  await page.waitForTimeout(500);
}

test("weigh event card flags an over fill bold, next to the short flag, ring-up unchanged (Pass 89, §103)", async ({ page }) => {
  await openWeighIns(page);
  const card = page.locator("[data-testid='weighed-card-23']");
  await expect(card).toContainText("over 20 lbs");
  await expect(card).toContainText("short 20 lbs");
  await expect(card).toContainText("Ring up: $157.65");
});

test("Weighed earlier card flags an over fill bold, ring-up unchanged (Pass 89, §103)", async ({ page }) => {
  await openWeighIns(page);
  const card = page.locator("[data-testid='earlier-card-29']");
  await expect(card).toContainText("over 15 lbs");
  await expect(card).toContainText("Ring up: $86.40");
});
