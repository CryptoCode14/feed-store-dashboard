// Edge states the standard shots never reached (Pass 24, DESIGN.md §39).
// Run: npm run test:e2e   (rebuilds, serves out/ over plain HTTP like the Pi)
import { test, expect } from "@playwright/test";

test("privacy page loads at its clean URL on the plain static server", async ({ page }) => {
  // The Pi serves out/ with python http.server, which never resolves
  // extensionless URLs — /privacy 404d there because the export emitted
  // privacy.html. trailingSlash makes the export emit privacy/index.html,
  // which the dumb server serves (redirecting /privacy to /privacy/).
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: /Privacy/ })).toBeVisible();
  await expect(page.getByText("551 W Fifth St, Delta, CO").first()).toBeVisible();
});

test("TV new-order flash actually pulses (the class alone is not enough)", async ({ page }) => {
  // Pass 24 (§39): .new-flash sets `animation`, but so does .ticket-enter —
  // same specificity, later in globals.css — so the enter animation won the
  // cascade and the flash never ran. The class landed on the ticket, the
  // gold ring never appeared. The unit test only asserts the class; this
  // test asserts the pulse itself, in a real browser. (The class is added
  // here the way the arrival logic adds it; the arrival itself is covered
  // by TvBoard.test.tsx — the TV page has no in-tab path that adds an
  // order until the Pi sync open item lands.)
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  const hasPulse = await page.evaluate(() => {
    const el = document.querySelector(".ticket-enter") as HTMLElement | null;
    if (!el) return false;
    el.classList.add("new-flash");
    return el.getAnimations().some((a) => (a as CSSAnimation).animationName === "flashPulse");
  });
  expect(hasPulse).toBe(true);
});

test("offline fallback page is on-brand and states nothing false", async ({ request }) => {
  const res = await request.get("/offline.html");
  expect(res.status()).toBe(200);
  const body = await res.text();
  // The dead cream (#faf7f2) survived Pass 9 because that grep only
  // covered app/components/lib, never public/.
  expect(body).not.toContain("#faf7f2");
  // The fallback only shows when NO cached board exists to serve — so
  // "the last board you saw is the last one the tablet saved" was false
  // in exactly the case this page appears.
  expect(body).not.toContain("the last one the tablet saved");
  expect(body).toContain("West Slope Farm");
});

test("phone tab switch opens Past at the newest order and restores the Orders position on return", async ({ page }) => {
  // Pass 25 (§40): one window scroll shared by both tabs. A switch used to
  // keep the old offset, so tapping Past after scrolling Orders landed at
  // the OLDEST done orders — the opposite end from the order just done.
  // Each tab remembers its offset; a tab never visited yet opens at top.
  // Customer numbers only, feeds only from the placeholder list.
  const feeds = [
    { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
    { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
    { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
    { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
    { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
  ];
  const ages = [41, 36, 31, 27, 22, 19, 14, 11, 8, 6, 4, 3];
  const statuses = ["incoming", "incoming", "weighing", "incoming", "weighing", "incoming", "ready", "incoming", "weighing", "ready", "incoming", "incoming"];
  const open = ages.map((ageMin, i) => {
    const n = 24 + i;
    const f = feeds[i % feeds.length];
    return {
      id: `ord-${n}`,
      customerNumber: n,
      customerName: `Customer ${n}`,
      lines: [{ feedNumber: f.feedNumber, feedName: f.feedName, qtyLb: 100 + i * 10, pricePerLb: f.pricePerLb }],
      status: statuses[i],
      delivery: i === 3,
      scheduled: false,
      ageMin,
      acknowledged: i > 1,
    };
  });
  const done = [2, 7, 12, 17, 22, 27, 32, 37].map((doneMinAgo, i) => {
    const n = 36 + i;
    const f = feeds[(i + 2) % feeds.length];
    return {
      id: `ord-d${n}`,
      customerNumber: n,
      customerName: `Customer ${n}`,
      lines: [{ feedNumber: f.feedNumber, feedName: f.feedName, qtyLb: 120 + i * 15, pricePerLb: f.pricePerLb }],
      status: "done",
      delivery: false,
      scheduled: false,
      ageMin: 50 + i * 5,
      doneMinAgo,
      acknowledged: true,
    };
  });
  const seed = JSON.stringify({
    orders: [...open, ...done],
    scheduled: [],
    lastDone: done[0],
    lastDoneStatus: "done",
    notifications: [],
    lastWeighInsReadAt: 0,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((s) => localStorage.setItem("feedstore-v2-state-v1", s), seed);
  await page.goto("/?role=phone");
  await expect(page.getByRole("heading", { name: "To Pull" })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(200);
  const ordersY = await page.evaluate(() => window.scrollY);
  expect(ordersY).toBeGreaterThan(500);
  // Past opens at its top: the most recent done order, not the oldest.
  await page.getByRole("button", { name: /Past orders/ }).click();
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByText("done 2 min ago")).toBeInViewport();
  // Scroll Past down, then back to Orders: the Orders position returns.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: /Orders/ }).click();
  await page.waitForTimeout(200);
  const backY = await page.evaluate(() => window.scrollY);
  expect(Math.abs(backY - ordersY)).toBeLessThan(60);
});
