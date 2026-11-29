// Screenshots at real sizes. Run from the project dir:
//   npm run build && npm start & node shot.mjs
// Serves out/ over plain HTTP like the Pi (npm start IS python3 http.server on 4173).
//
// Two modes (§116.14), via SHOT_MODE:
//   signin (default build, backend configured): only the three
//     sign-in screens — an unsigned browser gets the gate, so these
//     are the honest shots on the normal build.
//   board: the standard signed-in set (empty board, weigh, weigh-ins,
//     settings, testmode). REQUIRES a backend-less build: move
//     .env.local aside, rebuild, shoot, restore it, rebuild again.
//     Why: on the normal build an unsigned browser gets the sign-in
//     screen instead of the board, and injecting a real session would
//     sync the fixture seeds (Customer 16, feeds 7-11, test orders)
//     up to the LIVE project. The backend-less build renders the same
//     board components with the gate off — the board shots prove the
//     board visuals; the Playwright auth spec proves the signed-in
//     board loads against the real backend.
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

// TV stagger seed (§113): the weigh seed's board plus three more open
// orders, so the mount stagger (60ms steps) has something to stagger.
// Test data only, same invented fixture names as tests/fixtures.ts.
const STAGGER_SEED = {
  ...WEIGH_SEED,
  notifications: [],
  orders: [
    WEIGH_SEED.orders[0],
    {
      id: "ord-17", customerNumber: 17, customerName: "A. Garcia",
      lines: [line(7, "Cracked Corn", 200, 0.32)], status: "incoming",
      delivery: true, scheduled: false, ageMin: 22, acknowledged: false,
    },
    {
      id: "ord-18", customerNumber: 18, customerName: "R. Thompson",
      lines: [line(10, "Sweet Feed", 150, 0.36)], status: "incoming",
      delivery: false, scheduled: false, ageMin: 3, acknowledged: false,
    },
    {
      id: "ord-19", customerNumber: 19, customerName: "S. Patel",
      lines: [line(11, "Alfalfa Pellets", 260, 0.3)], status: "ready",
      delivery: false, scheduled: false, ageMin: 31, acknowledged: true,
      fullWeightLb: 260, netLb: 260,
    },
  ],
};

// Sales seed for the Weigh-ins shot only (test data, never shipped):
// the weigh seed plus one DONE order and its frozen sale record, so
// the new Sales section has something to show. The front-weigh shot
// above keeps the plain weigh seed, unchanged from §111.
const localDay = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const SALES_SEED = {
  ...WEIGH_SEED,
  orders: [
    ...WEIGH_SEED.orders,
    {
      id: "ord-14",
      customerNumber: 14,
      customerName: "D. Miller",
      lines: [line(8, "Barley", 180, 0.28)],
      status: "done",
      delivery: false,
      scheduled: false,
      ageMin: 58,
      doneMinAgo: 12,
      acknowledged: true,
      netLb: 180,
    },
  ],
  customers: [
    { customerNumber: 14, name: "D. Miller", phone: "", address: "", lastSeenAtMs: Date.now(), orderCount: 1, totalSpent: 50.4 },
  ],
  sales: [
    {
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
    },
  ],
};

const seedSales = async (page) => {
  await page.addInitScript(
    ([key, state]) => localStorage.setItem(key, state),
    [LS_KEY, JSON.stringify(SALES_SEED)]
  );
};

const mode = process.env.SHOT_MODE || "board";

const shots = [
  { name: "front", url: "/?role=front", w: 1180, h: 820 },
  { name: "front-weigh", url: "/?role=front", w: 1180, h: 820, seed: true },
  { name: "tv", url: "/?role=tv", w: 1920, h: 1080 },
  { name: "phone", url: "/?role=phone", w: 390, h: 844 },
];

// §116.14 sign-in screens: same three sizes, no session, normal build.
const signinShots = [
  { name: "tv-signin", url: "/?role=tv", w: 1920, h: 1080 },
  { name: "front-signin", url: "/?role=front", w: 1180, h: 820 },
  { name: "phone-signin", url: "/?role=phone", w: 390, h: 844 },
];

const browser = await chromium.launch();
if (mode === "signin") {
  for (const s of signinShots) {
    const page = await browser.newPage({ viewport: { width: s.w, height: s.h } });
    await page.goto(`http://localhost:4173${s.url}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    await page.screenshot({ path: shot(s.name) });
    await page.close();
  }
  await browser.close();
  console.log(`done, stamp ${stamp} (signin mode)`);
  process.exit(0);
}
for (const s of shots) {
  const page = await browser.newPage({ viewport: { width: s.w, height: s.h } });
  if (s.seed) await seedWeigh(page);
  await page.goto(`http://localhost:4173${s.url}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot(s.name) });
  await page.close();
}
// Weigh-ins tab: sales-seeded weigh, dismiss banner, open tab (badge should clear).
// The sales seed (not the plain weigh seed) is what shows the Sales section.
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await seedSales(page);
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-weighins") });
  await page.close();
}
// Settings tab with the fixture feed list: the feed table with
// Rename/Remove per row plus the bulk-import form (§112). The weigh
// seed carries a banner, so dismiss it first and scroll the feed
// list into view, or the table sits below the fold.
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await seedWeigh(page);
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Dismiss notification" }).first().click().catch(() => {});
  await page.getByRole("heading", { name: "Feed list and prices" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  // Full page: the 5-row table plus Add-feed plus bulk import do not
  // fit in one 820px viewport, and a viewport shot would cut the rows.
  await page.screenshot({ path: shot("front-settings-feeds"), fullPage: true });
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
// §113 animation shots: the pill mid-slide and the weigh banner
// mid-entry, caught in flight — a settled screenshot alone cannot
// prove the pill travels or the banner slides in. Timings are the
// motion system's own: the pill spring settles in ~300ms, so 120ms
// after the tap it is visibly between tabs; the banner entrance is
// 300ms, so 120ms after a live weigh-in it is visibly sliding in
// with the hero numerals mid-pop. The banner shot drives a LIVE
// weigh-in through the store (the fiber finder from e2e/seed.ts):
// a banner restored from localStorage on load enters with
// initial={false} by design, so seeding a notification and reloading
// would show a static banner, not the arrival.
const driveWeigh = ([customerNumber, lines]) => {
  const fiberKey = (el) => Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  const startEl = document.getElementById("__next") || document.body;
  const key = fiberKey(startEl);
  const root = (key ? startEl[key] : null);
  if (!root) return "no-fiber";
  const stack = [root];
  const seen = new Set();
  while (stack.length) {
    const f = stack.pop();
    if (!f || seen.has(f)) continue;
    seen.add(f);
    let h = f.memoizedState;
    let guard = 0;
    // §116.14: same walker as e2e/seed.ts — the Store-value useMemo is
    // at hook index 44 (54 hooks on the provider), past the old 40.
    while (h && guard++ < 80) {
      const v = h.memoizedState;
      const val = Array.isArray(v) ? v[0] : v;
      if (val && typeof val === "object" && "addOrder" in val && "receiveWeighResult" in val) {
        val.receiveWeighResult(customerNumber, lines);
        return "ok";
      }
      h = h.next;
    }
    if (f.child) stack.push(f.child);
    if (f.sibling) stack.push(f.sibling);
  }
  return "store-not-found";
};
// Front pill mid-slide + settled: New order -> Scheduled.
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Scheduled" }).click();
  // §113: 40ms, not 120ms — the manual pill spring covers the ~290px
  // gap in ~160ms, so at 120ms it is ~95% there and reads as settled;
  // at 40ms it is visibly between the two tabs (probe: gap ~210px).
  await page.waitForTimeout(40);
  await page.screenshot({ path: shot("front-pill-mid") });
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-pill-settled") });
  await page.close();
}
// Front weigh banner mid-entry + settled: a live weigh-in on a board
// that has the order but no notification yet.
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  const noNotifSeed = { ...WEIGH_SEED, notifications: [] };
  await page.addInitScript(
    ([key, state]) => localStorage.setItem(key, state),
    [LS_KEY, JSON.stringify(noNotifSeed)]
  );
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const drove = await page.evaluate(driveWeigh, [16, [
    { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
    { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
    { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
  ]]);
  if (drove !== "ok") throw new Error(`weigh drive failed: ${drove}`);
  await page.waitForTimeout(120);
  await page.screenshot({ path: shot("front-weigh-mid") });
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot("front-weigh-live") });
  await page.close();
}
// Phone pill mid-slide: Orders -> Past orders.
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto("http://localhost:4173/?role=phone", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: /Past orders/ }).click();
  // §113: 40ms, same spring timing as the front pill (see above).
  await page.waitForTimeout(40);
  await page.screenshot({ path: shot("phone-pill-mid") });
  await page.close();
}
// TV tickets mid-stagger: four tickets landing 60ms apart — at 120ms
// the first is mostly in, the second is rising, the third is just
// starting, the fourth has not appeared yet.
{
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.addInitScript(
    ([key, state]) => localStorage.setItem(key, state),
    [LS_KEY, JSON.stringify(STAGGER_SEED)]
  );
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.locator("main article").first().waitFor();
  await page.waitForTimeout(120);
  await page.screenshot({ path: shot("tv-stagger-mid") });
  await page.close();
}
// §114 test mode shots: load via the real Settings buttons (the UI
// path, not a seed — a fresh context starts empty, exactly like the
// live app), then front / TV / phone with the test orders up, then
// clear and the empty board again. One shared context: localStorage
// is per-context, so the loaded state carries across the viewports.
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Load test orders" }).click();
  await page.getByText("3 test orders loaded.").waitFor();
  await page.waitForTimeout(300);
  // Full page: the Test orders section sits below the (now 3-row)
  // feed table, past one 820px viewport.
  await page.screenshot({ path: shot("front-settings-test"), fullPage: true });
  // Front with the test orders on the board: weigh banner + rail.
  await page.getByRole("button", { name: "New order" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-testmode") });
  // TV with the three TEST tickets.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot("tv-testmode") });
  // Phone with the test cards.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:4173/?role=phone", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot("phone-testmode") });
  // Clear from Settings, then the TV board empty again.
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Clear test orders" }).click();
  await page.getByText("Test orders cleared.").waitFor();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot("tv-testmode-cleared") });
  await ctx.close();
}
await browser.close();
console.log(`done, stamp ${stamp}`);
