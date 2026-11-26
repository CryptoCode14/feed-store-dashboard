// Screenshots at real sizes. Run from the project dir:
//   npm run build && npm start & node shot.mjs
// Serves out/ over plain HTTP like the Pi (npm start IS python3 http.server on 4173).
//
// Screenshot rule (Westin, 2026-11-24 22:38 MST): NEVER reuse a base
// filename. Every run stamps every shot with the run time, so nobody can
// ever be shown a cached old image and mistake it for the new one.
//
// The live app starts EMPTY (§111): front / tv / phone shoot the empty
// states with no seeding at all. The weigh shots (front-weigh,
// front-weighins) need a board with a weigh-in, so they seed
// localStorage with the fixture board (tests/fixtures.ts) via
// addInitScript before load — the same seed the e2e specs use. The old
// ?demoWeigh=16 hook is gone: the live app ships no demo hook.
import { chromium } from "@playwright/test";

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ""); // e.g. 20261125-0541 (UTC)
const shot = (name) => `shots/${name}-${stamp}.png`;

// Fixture seed for the weigh shots only (test data, never shipped):
// the weighing order + today's notification for it, on the fixture
// feed list. Mirrors tests/fixtures.ts.
const LS_KEY = "feedstore-v2-state-v1";
const line = (feedNumber, feedName, qtyLb, pricePerLb) => ({ feedNumber, feedName, qtyLb, pricePerLb });
const WEIGH_SEED = {
  orders: [
    {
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
    },
  ],
  scheduled: [],
  settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: true, voiceEndpoint: "" },
  feeds: [
    { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
    { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
    { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
    { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
    { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
  ],
  lastDone: null,
  lastDoneStatus: null,
  notifications: [
    {
      id: "notif-16",
      customerNumber: 16,
      lines: [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ],
      receivedAt: Date.now(),
    },
  ],
  lastWeighInsReadAt: 0,
};

const seedWeigh = async (page) => {
  await page.addInitScript(
    ([key, state]) => localStorage.setItem(key, state),
    [LS_KEY, JSON.stringify(WEIGH_SEED)]
  );
};

const shots = [
  { name: "front", url: "/?role=front", w: 1180, h: 820 },
  { name: "front-weigh", url: "/?role=front", w: 1180, h: 820, seed: true },
  { name: "tv", url: "/?role=tv", w: 1920, h: 1080 },
  { name: "phone", url: "/?role=phone", w: 390, h: 844 },
];

const browser = await chromium.launch();
for (const s of shots) {
  const page = await browser.newPage({ viewport: { width: s.w, height: s.h } });
  if (s.seed) await seedWeigh(page);
  await page.goto(`http://localhost:4173${s.url}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot(s.name) });
  await page.close();
}
// Weigh-ins tab: seeded weigh, dismiss banner, open tab (badge should clear).
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await seedWeigh(page);
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-weighins") });
  await page.close();
}
// Settings tab: the Pass 4 panels, summary strip, and the (empty) feed list.
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-settings") });
  await page.close();
}
// Phone Past tab: the (empty) done record via the bottom nav.
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto("http://localhost:4173/?role=phone", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /Past orders/ }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("phone-past") });
  await page.close();
}
await browser.close();
console.log(`done, stamp ${stamp}`);
