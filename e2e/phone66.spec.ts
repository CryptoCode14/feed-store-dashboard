// Pass 66 (§81): phone at volume with captures + phone offline re-probe.
// Probed live in a real browser (probe66.mjs, 45/45, stamp 202611251742).
// What is locked here, and what is NOT duplicated:
// - Phone at volume (16 waiting + 12 ready + 10 done) with a fully-weighed
//   ready order, a partial capture, and a re-weigh showing the latest
//   capture only — never locked at this scale before (Pass 29/32 predates
//   the captured-lines switch, the shared OnlineStatus dot, and TAB_ROLE_KEY).
// - Past at volume: exact summary + ledger to the cent, using captured
//   amounts for weighed done orders, and Mark done at volume.
// - Phone board renders offline after a SINGLE online visit — TV and front
//   have this test (Pass 45, §60); the phone only had the live dot-flip
//   test (Pass 56, §71), never the single-visit offline reload.
// NOT duplicated: tab-scroll memory (edge.spec.ts, Pass 25, §40); the
// captured-card switch itself (PhoneRemote.test.tsx, §66); the live
// Offline dot flip (edge.spec.ts, Pass 56, §71).
// Seed honesty: capture state is seeded exactly the way receiveWeighResult
// writes it (capturedLines on the orders); the attach itself is proven by
// the vitest store tests, the e2e proves the render. Customer numbers only,
// feeds only from the placeholder list — no invented feed names or prices.
// Independent sums (Python, from the same literals): Past total $458.30;
// ledger CC 430 lbs $137.60, Barley 190 $53.20, Layer 250 $102.50,
// Sweet 250 $90.00, Alfalfa 250 $75.00; after marking Alvarez done,
// 11 done · $490.30, CC 530 lbs $169.60.
import { test, expect } from "@playwright/test";

const feeds = [
  { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
  { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
  { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
  { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
  { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
];
const line = (feedNumber: number, qtyLb: number) => {
  const f = feeds.find((x) => x.feedNumber === feedNumber)!;
  return { feedNumber, feedName: f.feedName, qtyLb, pricePerLb: f.pricePerLb };
};
const O = (id: string, customerNumber: number, customerName: string, lines: any[], status: string, ageMin: number, extra: any = {}) => ({
  id, customerNumber, customerName, lines, status,
  delivery: false, scheduled: false, ageMin, acknowledged: true, ...extra,
});

function volumeSeed() {
  const waiting = [
    O("ord-30", 30, "A. Alvarez", [line(7, 100)], "incoming", 58),
    O("ord-31", 31, "B. Baker", [line(8, 200)], "incoming", 55, { delivery: true }),
    O("ord-32", 32, "C. Chen", [line(9, 100)], "incoming", 50),
    O("ord-33", 33, "D. Diaz", [line(10, 100)], "incoming", 47),
    O("ord-34", 34, "E. Evans", [line(11, 100)], "incoming", 44, { delivery: true }),
    O("ord-35", 35, "F. Ford", [line(7, 50), line(8, 50)], "incoming", 40),
    O("ord-36", 36, "G. Grant", [line(9, 50)], "incoming", 36),
    O("ord-37", 37, "H. Hale", [line(10, 50)], "incoming", 33),
    O("ord-38", 38, "I. Ingram", [line(11, 50)], "incoming", 30),
    O("ord-39", 39, "J. Jones", [line(7, 75)], "incoming", 27),
    O("ord-40", 40, "K. King", [line(8, 75)], "incoming", 24),
    O("ord-41", 41, "L. Lopez", [line(9, 75)], "incoming", 21, { delivery: true }),
    O("ord-42", 42, "M. Moss", [line(10, 75)], "incoming", 18),
    O("ord-43", 43, "N. Nash", [line(11, 75)], "incoming", 15),
    // Partial capture (§67.4, Westin's call — NOT redesigned): ordered CC 130
    // + Barley 145, captured CC 120 only. Card shows 120 lbs · $38.40, no Barley.
    O("ord-44", 44, "O. Owens", [line(7, 130), line(8, 145)], "incoming", 12,
      { capturedLines: [line(7, 120)], tareLb: 210, fullWeightLb: 330, netLb: 120 }),
    O("ord-16", 16, "Customer 16", [line(7, 130), line(8, 145), line(9, 125)], "weighing", 6,
      { tareLb: 210, fullWeightLb: 610, netLb: 400, capturedLines: [line(7, 130), line(8, 145), line(9, 125)] }),
  ];
  const ready = [
    O("ord-50", 50, "P. Pike", [line(8, 260)], "ready", 62),
    O("ord-51", 51, "Q. Quinn", [line(9, 130)], "ready", 58, { delivery: true }),
    // Fully-weighed ready: ordered 200 lbs ($64.00), captured 180 lbs $57.60.
    O("ord-52", 52, "R. Reed", [line(7, 200)], "ready", 54,
      { capturedLines: [line(7, 180)], tareLb: 210, fullWeightLb: 390, netLb: 180 }),
    O("ord-53", 53, "S. Shaw", [line(10, 200)], "ready", 50),
    // Re-weighed ready: latest capture only, 170 lbs $54.40; the first
    // capture (180 lbs / $57.60) is replaced, never shown on this card.
    O("ord-54", 54, "T. Turner", [line(7, 200)], "ready", 46,
      { capturedLines: [line(7, 170)], tareLb: 210, fullWeightLb: 380, netLb: 170 }),
    O("ord-55", 55, "U. Underwood", [line(11, 200)], "ready", 42, { delivery: true }),
    O("ord-56", 56, "V. Vance", [line(7, 100), line(9, 100)], "ready", 38),
    O("ord-57", 57, "W. Walsh", [line(8, 150)], "ready", 34),
    O("ord-58", 58, "X. Xu", [line(10, 150)], "ready", 30),
    O("ord-59", 59, "Y. Young", [line(11, 150)], "ready", 26),
    O("ord-60", 60, "Z. Zimmer", [line(7, 120)], "ready", 22),
    O("ord-61", 61, "A. Abel", [line(9, 80)], "ready", 18, { delivery: true }),
  ];
  const done = [
    // Weighed done: ordered 200 ($64.00), captured 180 ($57.60) — ledger uses captured.
    O("ord-70", 70, "B. Bond", [line(7, 200)], "done", 80,
      { doneMinAgo: 1, capturedLines: [line(7, 180)], tareLb: 210, fullWeightLb: 390, netLb: 180 }),
    O("ord-71", 71, "C. Cole", [line(8, 100)], "done", 78,
      { doneMinAgo: 3, capturedLines: [line(8, 90)], tareLb: 210, fullWeightLb: 300, netLb: 90 }),
    O("ord-72", 72, "D. Dunn", [line(9, 100)], "done", 75, { doneMinAgo: 6 }),
    O("ord-73", 73, "E. Earl", [line(10, 100)], "done", 72, { doneMinAgo: 9 }),
    O("ord-74", 74, "F. Frost", [line(11, 100)], "done", 70, { doneMinAgo: 12 }),
    O("ord-75", 75, "G. Gould", [line(7, 150), line(8, 100)], "done", 68, { doneMinAgo: 15 }),
    O("ord-76", 76, "H. Hunt", [line(9, 150)], "done", 65, { doneMinAgo: 18 }),
    O("ord-77", 77, "I. Irwin", [line(10, 150)], "done", 62, { doneMinAgo: 21 }),
    O("ord-78", 78, "J. Jewell", [line(11, 150)], "done", 60, { doneMinAgo: 24 }),
    O("ord-79", 79, "K. Knox", [line(7, 100)], "done", 58, { doneMinAgo: 27 }),
  ];
  return JSON.stringify({
    orders: [...waiting, ...ready, ...done],
    scheduled: [],
    settings: { role: "phone", tuesdayShowTime: "8:00 AM", soundOn: false, voiceEndpoint: "" },
    feeds, lastDone: null, lastDoneStatus: null, notifications: [], lastWeighInsReadAt: 0,
  });
}

async function cardNames(page: any, heading: string) {
  return page.evaluate((h: string) => {
    const s = [...document.querySelectorAll("section")].find((x) => x.querySelector("h2")?.textContent === h);
    if (!s) return [];
    return [...s.querySelectorAll("article")].map((a) => a.querySelector("span")?.textContent ?? "");
  }, heading);
}

test("phone at volume: 16 waiting + 12 ready oldest-first, captures exact, delivery wording exact", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((s: string) => localStorage.setItem("feedstore-v2-state-v1", s), volumeSeed());
  await page.goto("/?role=phone");
  await expect(page.getByText("Oldest waiting 62 min")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Orders \(28\)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Past orders \(10\)/ })).toBeVisible();

  const expPull = ["A. Alvarez #30", "B. Baker #31", "C. Chen #32", "D. Diaz #33", "E. Evans #34", "F. Ford #35", "G. Grant #36", "H. Hale #37", "I. Ingram #38", "J. Jones #39", "K. King #40", "L. Lopez #41", "M. Moss #42", "N. Nash #43", "O. Owens #44", "Customer 16"];
  const expReady = ["P. Pike #50", "Q. Quinn #51", "R. Reed #52", "S. Shaw #53", "T. Turner #54", "U. Underwood #55", "V. Vance #56", "W. Walsh #57", "X. Xu #58", "Y. Young #59", "Z. Zimmer #60", "A. Abel #61"];
  expect(await cardNames(page, "To Pull")).toEqual(expPull);
  expect(await cardNames(page, "Ready")).toEqual(expReady);

  const reed = page.locator("article", { hasText: "R. Reed #52" });
  await expect(reed).toContainText("180 lbs Cracked Corn · $57.60");
  await expect(reed).not.toContainText("$64.00");
  const turner = page.locator("article", { hasText: "T. Turner #54" });
  await expect(turner).toContainText("170 lbs Cracked Corn · $54.40");
  await expect(turner).not.toContainText("$57.60");
  await expect(turner).not.toContainText("$64.00");
  const owens = page.locator("article", { hasText: "O. Owens #44" });
  await expect(owens).toContainText("120 lbs Cracked Corn · $38.40");
  await expect(owens).not.toContainText("Barley");
  const c16 = page.locator("article", { hasText: "Customer 16" });
  await expect(c16).toContainText("$41.60");
  await expect(c16).toContainText("$40.60");
  await expect(c16).toContainText("$51.25");
  await expect(c16).toContainText("$133.45");
  const ford = page.locator("article", { hasText: "F. Ford #35" });
  await expect(ford).toContainText("$30.00");
  const vance = page.locator("article", { hasText: "V. Vance #56" });
  await expect(vance).toContainText("$73.00");
  const quinn = page.locator("article", { hasText: "Q. Quinn #51" });
  await expect(quinn).toContainText("Ready for delivery");
  const shaw = page.locator("article", { hasText: "S. Shaw #53" });
  await expect(shaw).toContainText("Ready to pick up");
  await expect(shaw).not.toContainText("Delivery");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth);
  expect(overflow).toBe(true);
});

test("phone Past at volume: exact summary + ledger, Mark done at volume tops Past", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((s: string) => localStorage.setItem("feedstore-v2-state-v1", s), volumeSeed());
  await page.goto("/?role=phone");
  await page.getByRole("button", { name: /Past orders/ }).click();
  const summary = page.getByTestId("past-summary");
  await expect(summary).toContainText("10 done · $458.30 rung up");
  await expect(summary).toContainText("Cracked Corn");
  await expect(summary).toContainText("430 lbs · $137.60");
  await expect(summary).toContainText("190 lbs · $53.20");
  await expect(summary).toContainText("250 lbs · $102.50");
  await expect(summary).toContainText("250 lbs · $90.00");
  await expect(summary).toContainText("250 lbs · $75.00");
  const expPast = ["B. Bond #70", "C. Cole #71", "D. Dunn #72", "E. Earl #73", "F. Frost #74", "G. Gould #75", "H. Hunt #76", "I. Irwin #77", "J. Jewell #78", "K. Knox #79"];
  expect(await cardNames(page, "Past orders")).toEqual(expPast);
  const bond = page.locator("article", { hasText: "B. Bond #70" });
  await expect(bond).toContainText("180 lbs Cracked Corn · $57.60");
  await expect(bond).not.toContainText("$64.00");
  const gould = page.locator("article", { hasText: "G. Gould #75" });
  await expect(gould).toContainText("$76.00");
  // Last Past card ends above the fixed bottom nav when scrolled to the bottom.
  const lastCard = await page.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
    return new Promise((res) => setTimeout(() => {
      const cards = [...document.querySelectorAll("section article")];
      const last = cards[cards.length - 1].getBoundingClientRect();
      const nav = document.querySelector("nav")!.getBoundingClientRect();
      res({ lastBottom: last.bottom, navTop: nav.top });
    }, 400));
  });
  expect((lastCard as any).lastBottom).toBeLessThanOrEqual((lastCard as any).navTop);

  // Mark done at volume: oldest waiting (Alvarez) done.
  await page.getByRole("button", { name: /^Orders/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator("article", { hasText: "A. Alvarez #30" }).getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText(/Undo: A\. Alvarez #30/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Orders \(27\)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Past orders \(11\)/ })).toBeVisible();
  await page.getByRole("button", { name: /Past orders/ }).click();
  expect((await cardNames(page, "Past orders"))[0]).toBe("A. Alvarez #30");
  await expect(summary).toContainText("11 done · $490.30 rung up");
  await expect(summary).toContainText("530 lbs · $169.60");
});

test("phone board renders offline after a SINGLE online visit, back online with no reload", async ({ page }) => {
  // Pass 45 (§60) warm-up, phone URL: TV and front have this test in
  // edge.spec.ts; the phone only had the live dot-flip (Pass 56, §71).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((s: string) => localStorage.setItem("feedstore-v2-state-v1", s), volumeSeed());
  await page.goto("/?role=phone");
  await expect(page.getByText("Oldest waiting 62 min")).toBeVisible();
  await expect
    .poll(async () => {
      return page.evaluate(async () => {
        const keys = await caches.keys();
        for (const k of keys) {
          const c = await caches.open(k);
          if (await c.match(window.location.href)) return true;
        }
        return false;
      });
    })
    .toBe(true);
  const navBefore = await page.evaluate(() => performance.getEntriesByType("navigation").length);
  await page.context().setOffline(true);
  await page.reload({ waitUntil: "load" });
  await expect(page.getByText("A. Alvarez #30")).toBeVisible();
  await expect(page.getByText("Oldest waiting 62 min")).toBeVisible();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByText("You are offline")).toHaveCount(0);
  // Header still fits in the Offline state (Pass 56 fit fix, §71.2,
  // re-anchored Pass 71, §86: the PHONE REMOTE tag is gone, the header
  // is the "West Slope Scale Bot" wordmark now — the fit check follows
  // the name instead): no horizontal overflow, name and clock each on
  // one line.
  const fit = await page.evaluate(() => {
    const name = [...document.querySelectorAll("header span")].find((s) => s.textContent === "West Slope Scale Bot");
    const clock = [...document.querySelectorAll("header span")].find((s) => /\d{1,2}:\d{2}/.test(s.textContent ?? ""));
    return {
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      nameH: name?.getBoundingClientRect().height ?? 0,
      clockH: clock?.getBoundingClientRect().height ?? 0,
    };
  });
  expect(fit.scrollW).toBe(fit.clientW);
  expect(fit.nameH).toBeLessThan(30);
  expect(fit.clockH).toBeLessThan(30);
  await page.context().setOffline(false);
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  await expect(page.getByText("A. Alvarez #30")).toBeVisible();
  const navAfter = await page.evaluate(() => performance.getEntriesByType("navigation").length);
  expect(navAfter).toBe(navBefore);
});
