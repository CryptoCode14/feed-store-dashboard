// Edge states the standard shots never reached (Pass 24, DESIGN.md §39).
// Run: npm run test:e2e   (rebuilds, serves out/ over plain HTTP like the Pi)
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

test("privacy page loads at its clean URL on the plain static server", async ({ page }) => {
  // The Pi serves out/ with python http.server, which never resolves
  // extensionless URLs — /privacy 404d there because the export emitted
  // privacy.html. trailingSlash makes the export emit privacy/index.html,
  // which the dumb server serves (redirecting /privacy to /privacy/).
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: /Privacy/ })).toBeVisible();
  await expect(page.getByText("551 W 5th St, Delta, CO").first()).toBeVisible();
});

test("TV new-order flash actually pulses (the class alone is not enough)", async ({ page }) => {
  // Pass 24 (§39): .new-flash sets `animation`, but so did the old
  // .ticket-enter keyframe — same specificity, later in globals.css —
  // so the enter animation won the cascade and the flash never ran.
  // The class landed on the ticket, the gold ring never appeared. The
  // unit test only asserts the class; this test asserts the pulse
  // itself, in a real browser. §113 deleted .ticket-enter (Motion owns
  // the ticket entrance now), so the hook is the ticket article
  // itself; the cascade lesson still stands — if another `animation`
  // shorthand ever lands on the ticket, this test catches the flash
  // losing to it. (The class is added here the way the arrival logic
  // adds it; the arrival itself is covered by TvBoard.test.tsx — the
  // TV page has no in-tab path that adds an order until the Pi sync
  // open item lands.)
  await seedState(page, fixtureState());
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  // §113: the header renders before hydration mounts the tickets, so
  // wait for a ticket to exist before probing it — under full-suite
  // parallel load the probe ran first and read null. Attached, not
  // visible: the probe only needs the element, and the ticket's
  // entrance starts at opacity 0 by design.
  await page.locator("main article").first().waitFor({ state: "attached" });
  const hasPulse = await page.evaluate(() => {
    const el = document.querySelector("main article") as HTMLElement | null;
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
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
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

test("front Weigh-ins at the 20 cap: 20 cards, exact summary, sticky tabs return to the bottom", async ({ page }) => {
  // Pass 26 (§41). The Weigh-ins long list at the prune cap, seeded via
  // localStorage. Customer numbers only, feeds only from the placeholder
  // list — no invented feed names, no fake person names. Orders carry
  // netLb exactly as receiveWeighResult writes it, so the per-card
  // "ordered X lbs" annotations match the captures.
  const feeds = [
    { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
    { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
    { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
    { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
    { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
  ];
  const now = Date.now();
  // Pass 90 (§104): the whole receivedAt window shifts forward if its
  // oldest entry would fall before local midnight — pruneNotifications
  // drops pre-midnight entries, so a "now minus N minutes" seed loses
  // its oldest entries when the suite runs in the first hours after
  // midnight (this seed spans 200 min). Shifting preserves every gap
  // and the relative order (a flat per-entry clamp inverted the order
  // at the boundary); at normal hours the shift is 0.
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const shift = Math.max(0, dayStart.getTime() + 60000 - (now - 200 * 60000));
  const at = (minsAgo: number) => now - minsAgo * 60000 + shift;
  const notifs = [];
  for (let i = 0; i < 20; i++) {
    const num = 24 + i;
    const net = 100 + (i % 5) * 30;
    const f1 = feeds[i % feeds.length].feedNumber;
    const lines = [{ feedNumber: f1, fullWeightLb: net + 210, netLb: net }];
    if (i % 4 === 3) lines.push({ feedNumber: feeds[(i + 2) % feeds.length].feedNumber, fullWeightLb: 80 + 210, netLb: 80 });
    notifs.push({ id: `n${num}`, customerNumber: num, lines, receivedAt: at(200 - i * 10) });
  }
  const line = (feedNumber: number, qtyLb: number) => {
    const f = feeds.find((x) => x.feedNumber === feedNumber)!;
    return { feedNumber, feedName: f.feedName, qtyLb, pricePerLb: f.pricePerLb };
  };
  const orders = [
    ...notifs.map((n, i) => ({
      id: `ord-${n.customerNumber}`,
      customerNumber: n.customerNumber,
      customerName: `Customer ${n.customerNumber}`,
      lines: n.lines.map((l) => line(l.feedNumber, l.netLb)),
      status: "incoming",
      delivery: false,
      scheduled: false,
      ageMin: 200 - i * 10,
      acknowledged: true,
      netLb: n.lines.reduce((s, l) => s + l.netLb, 0),
      tareLb: 210,
      fullWeightLb: n.lines[n.lines.length - 1].fullWeightLb,
    })),
    { id: "ord-44", customerNumber: 44, customerName: "Customer 44", lines: [line(7, 150)], status: "incoming", delivery: false, scheduled: false, ageMin: 5, acknowledged: true },
    { id: "ord-45", customerNumber: 45, customerName: "Customer 45", lines: [line(9, 90)], status: "incoming", delivery: false, scheduled: false, ageMin: 2, acknowledged: true },
    { id: "ord-46", customerNumber: 46, customerName: "Customer 46", lines: [line(8, 240)], status: "incoming", delivery: false, scheduled: false, ageMin: 33, acknowledged: true, netLb: 240 },
  ];
  const seed = JSON.stringify({
    orders,
    scheduled: [],
    settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: false, voiceEndpoint: "" },
    feeds,
    lastDone: null,
    lastDoneStatus: null,
    notifications: notifs,
    lastWeighInsReadAt: 0,
  });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript((s) => localStorage.setItem("feedstore-v2-state-v1", s), seed);
  await page.goto("/?role=front");
  await page.waitForTimeout(500);
  for (let i = 0; i < 2; i++) {
    const btn = page.getByRole("button", { name: "Dismiss notification" }).first();
    if (await btn.count()) await btn.click();
    await page.waitForTimeout(200);
  }
  await page.getByRole("button", { name: /^Weigh-ins/ }).click();
  await page.waitForTimeout(500);
  // All 20 render, newest first; the summary strip is exact — 20 weighed,
  // 25 feed lines, $1207.20 to ring up (the independent sum of the seed).
  const cards = page.locator("[data-testid^='weighed-card-']");
  await expect(cards).toHaveCount(20);
  await expect(cards.first()).toContainText("Customer 43");
  await expect(cards.last()).toContainText("Customer 24");
  const strip = await page.evaluate(
    () => document.body.innerText.match(/Weighed today\s*(\d+)\s*Lines weighed\s*(\d+)\s*To ring up\s*(\$[\d.]+)/)?.slice(1)
  );
  expect(strip).toEqual(["20", "25", "$1207.20"]);
  // Scroll to the bottom: the tab row pins at the viewport top, so the
  // switch back needs no scroll-up and the remembered offset is the
  // reading position — before the fix the return landed at 167.
  // Pass 31 (§46): the guard was > 3000 when the banner stack still
  // rendered above this tab; the stack hides here now, so the page is
  // ~2 banners shorter and the bottom sits at 2912 for this seed.
  // The return-to-bottom assertion below is the real check.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  const bottomY = await page.evaluate(() => window.scrollY);
  expect(bottomY).toBeGreaterThan(2800);
  const navBox = await page.getByRole("navigation", { name: "Front counter sections" }).boundingBox();
  expect(navBox?.y).toBe(0);
  await page.getByRole("button", { name: "New order" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /^Weigh-ins/ }).click();
  await page.waitForTimeout(300);
  const backY = await page.evaluate(() => window.scrollY);
  expect(Math.abs(backY - bottomY)).toBeLessThan(60);
});

test("role switch shows the saved notice on the new screen, then clears it", async ({ page }) => {
  // Pass 27 (§42): the "Saved — this device is now the …" notice used
  // to live in SettingsPanel state, but the switch unmounts the panel
  // in the same commit, so it could never paint. It now lives in the
  // store and renders as a toast from the role router, on whichever
  // screen the device becomes. The unit test that "proved" it in
  // isolation is what let this hide (the Pass 24 flash trap) — this
  // test asserts the notice in a real browser, on the new screen.
  await page.goto("/?role=front&section=settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: /Phone remote/ }).click();
  await page.getByRole("button", { name: "Tap again" }).click();
  // The phone screen is up, and the notice is on it. Exact match:
  // the toast text ("…now the Phone remote.") also contains
  // "Phone remote", so a substring getByText would match twice
  // (strict-mode violation — the Pass 25 e2e scaffolding class).
  await expect(page.getByText("West Slope Scale Bot", { exact: true })).toBeVisible();
  const notice = page.getByText("Saved — this device is now the Phone remote.");
  await expect(notice).toBeVisible();
  // The role persisted, not just the screen: the role key holds it, and
  // a fresh load with no ?role= stays phone (Pass 39, §54: the role
  // moved out of the shared payload into its own key, so the shared
  // payload no longer carries it — asserting the old shape here is
  // what caught the move).
  const role = await page.evaluate(() => localStorage.getItem("feedstore-v2-role-v1"));
  expect(role).toBe("phone");
  const sharedRole = await page.evaluate(
    () => JSON.parse(localStorage.getItem("feedstore-v2-state-v1")!).settings.role
  );
  expect(sharedRole).toBeUndefined();
  // The toast clears itself after 2s; the screen stays phone.
  await page.waitForTimeout(2500);
  await expect(notice).toHaveCount(0);
  await expect(page.getByText("West Slope Scale Bot", { exact: true })).toBeVisible();
  // A fresh load with no ?role= falls back to the saved role: still phone.
  await page.goto("/");
  await expect(page.getByText("West Slope Scale Bot", { exact: true })).toBeVisible();
});

test("privacy page renders offline after a SINGLE board visit", async ({ page }) => {
  // Pass 46 (§61): closes the Pass 45 gap — a single visit to the board
  // never fetched /privacy/, so an offline trip there fell back to
  // offline.html. The first-visit warm-up now fetches /privacy and
  // /privacy/ too (both spellings: /privacy is what the footer links
  // request, /privacy/ is the canonical URL the static server redirects
  // to). This test fails without the extension: the offline goto lands
  // on "You are offline" instead of the Privacy heading.
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  // Wait for the warm-up to land: both privacy spellings in some cache.
  for (const suffix of ["/privacy", "/privacy/"]) {
    await expect
      .poll(async () => {
        return page.evaluate(async (s) => {
          const keys = await caches.keys();
          for (const k of keys) {
            const c = await caches.open(k);
            if (await c.match(new URL(s, window.location.href).href)) return true;
          }
          return false;
        }, suffix);
      })
      .toBe(true);
  }
  await page.context().setOffline(true);
  // The link path: /privacy, which the cached 301 carries to /privacy/.
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: /Privacy/ })).toBeVisible();
  await expect(page.getByText("You are offline")).toHaveCount(0);
  await expect(page.getByText("551 W 5th St, Delta, CO").first()).toBeVisible();
  // The canonical spelling too: a reload while already on the page
  // requests /privacy/, and the cached 301 above is only the redirect.
  await page.goto("/privacy/");
  await expect(page.getByRole("heading", { name: /Privacy/ })).toBeVisible();
  await expect(page.getByText("You are offline")).toHaveCount(0);
});

test("board renders offline after a SINGLE online visit (TV)", async ({ page }) => {
  // Pass 45 (§60): the first navigation happens before the service worker
  // controls the page, so it is never runtime-cached; an offline reload
  // after that one visit used to lose the board and serve offline.html,
  // even though the worker was installed and every asset precached. The
  // layout's first-visit warm-up fetch now puts this exact URL in the
  // runtime cache, so the reload serves the board. This test fails
  // without the warm-up (the reload lands on "You are offline").
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  // Wait for the warm-up to land: this URL must be in some cache.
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
  await page.context().setOffline(true);
  await page.reload({ waitUntil: "load" });
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  await expect(page.getByText("Offline")).toBeVisible();
  await expect(page.getByText("You are offline")).toHaveCount(0);
});

test("board renders offline after a SINGLE online visit (front)", async ({ page }) => {
  // Pass 45 (§60): same first-visit gap, front URL — the warm-up caches
  // the exact URL visited, so each role warms its own entry.
  await page.goto("/?role=front");
  await expect(page.getByText("FRONT COUNTER")).toBeVisible();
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
  await page.context().setOffline(true);
  await page.reload({ waitUntil: "load" });
  await expect(page.getByText("FRONT COUNTER")).toBeVisible();
  await expect(page.getByText("You are offline")).toHaveCount(0);
});

test("footers carry the site address and the copyright line (Pass 50, §65.7)", async ({ page }) => {
  // Westin 2026-11-25 morning: the address is "551 W 5th St", never
  // "Fifth St" (match the site), and every footer carries "© 2026 West
  // Slope Farm & Ranch Delta · Developed by Kropf Technologies".
  await page.goto("/?role=tv");
  await expect(page.getByText("551 W 5th St, Delta, CO")).toBeVisible();
  await expect(page.getByText(/Developed by Kropf Technologies/)).toBeVisible();
  await page.goto("/?role=front");
  await expect(page.getByText("551 W 5th St, Delta, CO").first()).toBeVisible();
  await expect(page.getByText(/Developed by Kropf Technologies/)).toBeVisible();
  await page.goto("/?role=phone");
  await expect(page.getByText("551 W 5th St, Delta, CO")).toBeVisible();
  await expect(page.getByText(/Developed by Kropf Technologies/)).toBeVisible();
});

test("a Settings price edit does not move a captured Done total (Pass 54, §69)", async ({ page }) => {
  // Garcia ordered 200 lbs Cracked Corn ($64.00 @ $0.32); the back
  // weighed 180 lbs ($57.60). The Corn price is edited in the real
  // Settings UI ($0.32 -> $0.50), Garcia is marked done on the phone,
  // and the Done total must still read $144.90 (87.30 + 57.60) on the
  // TV and on phone Past — never $177.30 (87.30 + 90.00). The freeze
  // was last proven for the front surfaces in Pass 37, before the
  // Pass 51 captured-lines switch; this test drives the whole chain
  // through the real UI after the switch. Customer numbers only,
  // feeds only from the placeholder list.
  const seed = JSON.stringify({
    orders: [
      { id: "ord-17", customerNumber: 17, customerName: "A. Garcia",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
        capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 }],
        status: "weighing", delivery: true, scheduled: false, ageMin: 22, acknowledged: false,
        tareLb: 200, fullWeightLb: 380, netLb: 180 },
      { id: "ord-18", customerNumber: 18, customerName: "R. Thompson",
        lines: [{ feedNumber: 10, feedName: "Sweet Feed", qtyLb: 150, pricePerLb: 0.36 }],
        status: "incoming", delivery: false, scheduled: false, ageMin: 3, acknowledged: false },
      { id: "ord-21", customerNumber: 21, customerName: "L. Chen",
        lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 110, pricePerLb: 0.28 }],
        status: "incoming", delivery: false, scheduled: false, ageMin: 14, acknowledged: false },
      { id: "ord-14", customerNumber: 14, customerName: "D. Miller",
        lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 180, pricePerLb: 0.28 }],
        status: "done", delivery: false, scheduled: false, ageMin: 58, doneMinAgo: 12, acknowledged: true, netLb: 180 },
      { id: "ord-15", customerNumber: 15, customerName: "K. Brooks",
        lines: [{ feedNumber: 9, feedName: "Layer Pellets", qtyLb: 90, pricePerLb: 0.41 }],
        status: "done", delivery: true, scheduled: false, ageMin: 74, doneMinAgo: 25, acknowledged: true, netLb: 90 },
    ],
    scheduled: [],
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
      { id: "n-garcia", customerNumber: 17,
        lines: [{ feedNumber: 7, fullWeightLb: 380, netLb: 180 }],
        receivedAt: Date.now() },
    ],
    lastWeighInsReadAt: 0,
  });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript((s) => localStorage.setItem("feedstore-v2-state-v1", s), seed);
  await page.goto("/?role=front&section=settings");
  const cornInput = page.getByLabel("Price per lb for Feed 7 Cracked Corn");
  await expect(cornInput).toHaveValue("0.32");
  await cornInput.fill("0.50");
  await cornInput.press("Tab");
  await expect(cornInput).toHaveValue("0.50");
  // Confirm the edit persisted before the other tabs read it.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem("feedstore-v2-state-v1")!);
        return s.feeds.find((f: { feedNumber: number }) => f.feedNumber === 7).pricePerLb;
      })
    )
    .toBe(0.5);
  // Mark Garcia done on the phone (same context, shared localStorage).
  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await expect(phonePage.getByText("180 lbs Cracked Corn")).toBeVisible();
  await expect(phonePage.getByText("$57.60")).toBeVisible();
  await phonePage.locator("article", { hasText: "A. Garcia" }).getByRole("button", { name: "Mark done" }).click();
  // The per-card "Marked done" block unmounts with the card when it
  // leaves the waiting list; the undo banner at the top is the
  // confirmation that stays: "Undo: A. Garcia #17 marked done by
  // mistake?"
  await expect(phonePage.getByText(/marked done by mistake/)).toBeVisible();
  // TV Done column: 3 done (count only, §115), ledger Cracked Corn $57.60.
  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await expect(tvPage.getByLabel("Done orders").getByText("3 done", { exact: true })).toBeVisible();
  // Both $57.60s: the Done entry ("done 0 min ago · $57.60") and the
  // per-feed ledger ("180 lbs · $57.60") — a bare getByText("$57.60")
  // is a strict-mode violation (2 elements), so assert each in full.
  await expect(tvPage.getByText("done 0 min ago · $57.60")).toBeVisible();
  await expect(tvPage.getByText("180 lbs · $57.60")).toBeVisible();
  await expect(tvPage.getByText("$90.00")).toHaveCount(0);
  // Phone Past agrees — and keeps its own dollars total (§115: the
  // TV Done column drops the money, the phone Past tab does not).
  await phonePage.getByRole("button", { name: /Past orders/ }).click();
  await expect(phonePage.getByText("3 done · $144.90 rung up")).toBeVisible();
  await expect(phonePage.getByText("$90.00")).toHaveCount(0);
});

test("front and phone show the Offline dot + word when offline (Pass 56, §71)", async ({ page }) => {
  // The TV had the dot since Pass 45, but the front counter and the phone
  // remote had NO offline indicator at all — an offline reload rendered
  // the full board with no signal the tablet was offline. The shared
  // OnlineStatus now renders in every header: green Online / red Offline.
  // setOffline fires the window offline event, so the dot flips live with
  // no reload — the same path the (d) probe proved never reloads the page.
  await page.goto("/?role=front");
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByText("FRONT COUNTER")).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText("Online", { exact: true })).toBeVisible();

  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await expect(phonePage.getByText("Online", { exact: true })).toBeVisible();
  await phonePage.context().setOffline(true);
  await expect(phonePage.getByText("Offline", { exact: true })).toBeVisible();
  await expect(phonePage.getByRole("heading", { name: "Orders" })).toBeVisible();
  await phonePage.context().setOffline(false);
  await expect(phonePage.getByText("Online", { exact: true })).toBeVisible();
});

test("a new tab opened mid-session with no ?role= lands on the front counter (Pass 55, §70)", async ({ page }) => {
  // Three tabs in one context share localStorage, and every tab's
  // persistence effect rewrites the shared ROLE_KEY with its own role —
  // so before the Pass 55 fix a fourth tab with no ?role= inherited
  // whichever tab persisted last (probe55 measured TV). The role is
  // now per-tab (sessionStorage): a new tab lands on the default
  // front counter, and the three open tabs keep their own screens.
  await page.goto("/?role=front");
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await expect(tvPage.getByText("ORDERS TODAY")).toBeVisible();
  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await expect(phonePage.getByRole("button", { name: /Past orders/ })).toBeVisible();
  // The three tabs still hold their own screens.
  await expect(tvPage.getByText("ORDERS TODAY")).toBeVisible();
  await expect(phonePage.getByRole("button", { name: /Past orders/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
  const fourth = await page.context().newPage();
  await fourth.setViewportSize({ width: 1180, height: 820 });
  await fourth.goto("/");
  await expect(fourth.getByRole("button", { name: "Send order" })).toBeVisible();
  await expect(fourth.getByText("ORDERS TODAY")).toHaveCount(0);
});

test("typed voice order fills the form and lands on TV and phone (Pass 58, §73)", async ({ page }) => {
  // Job 1(a) re-verified by probe58 (45/45) after the Pass 51-57 store
  // changes; this locks the typed path in the suite. The unit tests
  // cover the parser and the fragment/ambiguity branches (Pass 50);
  // this is the only test that drives the whole typed flow in a real
  // browser: type it, check the approval card, send it, see it land.
  // 400 lbs Cracked Corn at the $0.32 placeholder = $128.00.
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 feed 7 400 pounds capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();
  await expect(approval.getByText("400 lbs")).toBeVisible();
  await expect(approval.getByText(/full weight/i)).toBeVisible();
  await expect(approval.getByText(/tare/i)).toHaveCount(0);
  await approval.getByRole("button", { name: "Send order" }).click();
  // §115: a capture keeps its customer — the form shows Customer #42
  // read-only, and the first number input is the qty (400 lbs).
  await expect(page.getByText("Customer #42")).toBeVisible();
  await expect(page.locator('input[type="number"]').first()).toHaveValue("400");
  await expect(page.locator("select").first()).toHaveValue("7");
  await expect(page.locator('input[placeholder="lbs"]').first()).toHaveValue("400");
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 42/)).toBeVisible();
  // Same context, shared localStorage: the order is on the TV and phone.
  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await expect(tvPage.locator("article", { hasText: "Customer 42" }).getByText("400 lbs Cracked Corn")).toBeVisible();
  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await expect(phonePage.locator("article", { hasText: "Customer 42" }).getByText("400 lbs Cracked Corn · $128.00")).toBeVisible();
});

test("Fix it on the voice approval sends nothing and leaves the form empty (Pass 58, §73)", async ({ page }) => {
  // Job 1(d): rejecting the approval card must not send an order and
  // must not leave a half-filled form behind for the next order.
  await page.goto("/?role=front");
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 44 feed 7 100 pounds capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 44", { exact: true })).toBeVisible();
  await approval.getByRole("button", { name: "Fix it" }).click();
  await expect(approval).toHaveCount(0);
  await expect(page.locator('input[type="number"]').first()).toHaveValue("");
  await expect(page.locator("select").first()).toHaveValue("");
  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await expect(tvPage.getByText("Customer 44")).toHaveCount(0);
});

test("front Weigh-ins at the 20 cap with a re-weigh: strip $1064.65, pruned weigh's earlier card shows captured dollars (Pass 64, §79)", async ({ page }) => {
  // probe64, locked in-suite. 21 arrivals, so the oldest prunes:
  // Diaz (CC 100 ordered, 90 weighed, $28.80) first, then 17
  // single-feed weighs, then Garcia re-weighed 190 lbs ($60.80)
  // then 180 lbs ($57.60), then Customer 16 multi-feed last
  // ($133.45). Kept 20: 17 singles + both Garcia events + C16.
  // Latest-per-customer strip: singles $873.60 + Garcia $57.60 +
  // C16 $133.45 = $1064.65, 20 events, 22 feed lines. The
  // all-events sum $1125.45 (which counts the superseded $60.80)
  // must never appear. Diaz's event is pruned, so his order lands
  // in "Weighed earlier" — and its card must show the captured
  // $28.80 with "short 10 lbs", never the ordered $32.00.
  const feeds = [
    { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
    { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
    { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
    { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
    { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
  ];
  const line = (feedNumber: number, qtyLb: number, pricePerLb?: number) => {
    const f = feeds.find((x) => x.feedNumber === feedNumber)!;
    return { feedNumber, feedName: f.feedName, qtyLb, pricePerLb: pricePerLb ?? f.pricePerLb };
  };
  const now = Date.now();
  // Pass 90 (§104): the whole receivedAt window shifts forward if its
  // oldest entry would fall before local midnight — pruneNotifications
  // drops pre-midnight entries, so a "now minus N minutes" seed loses
  // its oldest entries when the suite runs in the first hours after
  // midnight. Shifting preserves every gap and the relative order (a
  // flat per-entry clamp inverted the order at the boundary), so the
  // 20-cap prune still drops the oldest by count (Diaz), not by date.
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const shift = Math.max(0, dayStart.getTime() + 60000 - (now - 22 * 60000));
  const at = (minsAgo: number) => now - minsAgo * 60000 + shift;
  const notifs: { id: string; customerNumber: number; lines: { feedNumber: number; fullWeightLb: number; netLb: number }[]; receivedAt: number }[] = [];
  const orders: Record<string, unknown>[] = [];
  // Diaz, oldest — pruned on load.
  notifs.push({ id: "n22", customerNumber: 22, lines: [{ feedNumber: 7, fullWeightLb: 300, netLb: 90 }], receivedAt: at(22) });
  orders.push({ id: "ord-22", customerNumber: 22, customerName: "R. Diaz", lines: [line(7, 100)], status: "weighing", delivery: false, scheduled: false, ageMin: 40, acknowledged: true, netLb: 90, tareLb: 210, fullWeightLb: 300, capturedLines: [line(7, 90)] });
  // 17 single-feed weighs, customers 23..39.
  for (let i = 0; i < 17; i++) {
    const num = 23 + i;
    const f = feeds[i % feeds.length];
    const net = 100 + (i % 5) * 30;
    notifs.push({ id: `n${num}`, customerNumber: num, lines: [{ feedNumber: f.feedNumber, fullWeightLb: net + 210, netLb: net }], receivedAt: at(21 - i) });
    orders.push({ id: `ord-${num}`, customerNumber: num, customerName: `Customer ${num}`, lines: [line(f.feedNumber, net)], status: "weighing", delivery: false, scheduled: false, ageMin: 39 - i, acknowledged: true, netLb: net, tareLb: 210, fullWeightLb: net + 210, capturedLines: [line(f.feedNumber, net)] });
  }
  // Garcia re-weigh pair.
  notifs.push({ id: "n17a", customerNumber: 17, lines: [{ feedNumber: 7, fullWeightLb: 400, netLb: 190 }], receivedAt: at(3) });
  notifs.push({ id: "n17b", customerNumber: 17, lines: [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }], receivedAt: at(2) });
  orders.push({ id: "ord-17", customerNumber: 17, customerName: "A. Garcia", lines: [line(7, 200)], status: "weighing", delivery: true, scheduled: false, ageMin: 22, acknowledged: false, netLb: 180, tareLb: 210, fullWeightLb: 390, capturedLines: [line(7, 180)] });
  // Customer 16 multi-feed, newest.
  notifs.push({ id: "n16", customerNumber: 16, lines: [{ feedNumber: 7, fullWeightLb: 340, netLb: 130 }, { feedNumber: 8, fullWeightLb: 485, netLb: 145 }, { feedNumber: 9, fullWeightLb: 610, netLb: 125 }], receivedAt: at(1) });
  orders.push({ id: "ord-16", customerNumber: 16, customerName: "Customer 16", lines: [line(7, 130), line(8, 145), line(9, 125)], status: "weighing", delivery: false, scheduled: false, ageMin: 6, acknowledged: true, netLb: 400, tareLb: 210, fullWeightLb: 610, capturedLines: [line(7, 130), line(8, 145), line(9, 125)] });
  // Patel: captured total only, no event — the legacy earlier shape.
  orders.push({ id: "ord-19", customerNumber: 19, customerName: "S. Patel", lines: [line(11, 260)], status: "ready", delivery: false, scheduled: false, ageMin: 31, acknowledged: true, netLb: 260, fullWeightLb: 260 });
  // Two done orders (excluded from earlier) and two still waiting.
  orders.push({ id: "ord-14", customerNumber: 14, customerName: "D. Miller", lines: [line(8, 180)], status: "done", delivery: false, scheduled: false, ageMin: 58, doneMinAgo: 12, acknowledged: true, netLb: 180 });
  orders.push({ id: "ord-15", customerNumber: 15, customerName: "K. Brooks", lines: [line(9, 90)], status: "done", delivery: true, scheduled: false, ageMin: 74, doneMinAgo: 25, acknowledged: true, netLb: 90 });
  orders.push({ id: "ord-46", customerNumber: 46, customerName: "N. Pike", lines: [line(10, 140)], status: "incoming", delivery: false, scheduled: false, ageMin: 9, acknowledged: false });
  orders.push({ id: "ord-47", customerNumber: 47, customerName: "O. Quinn", lines: [line(8, 60)], status: "incoming", delivery: false, scheduled: false, ageMin: 7, acknowledged: false });
  const seed = JSON.stringify({
    orders,
    scheduled: [],
    settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: false, voiceEndpoint: "" },
    feeds,
    lastDone: null,
    lastDoneStatus: null,
    notifications: notifs,
    lastWeighInsReadAt: 0,
  });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript((s) => localStorage.setItem("feedstore-v2-state-v1", s), seed);
  await page.goto("/?role=front");
  await page.waitForTimeout(500);
  // Banner stack is the latest two arrivals, newest first (C16,
  // then Garcia's re-weigh), with the +18 line and the footnote once.
  const banners = page.locator(".weigh-arrive");
  await expect(banners).toHaveCount(2);
  await expect(banners.first()).toContainText("$133.45");
  await expect(banners.nth(1)).toContainText("$57.60");
  await expect(page.getByText("+18 more weigh-ins — see them on the Weigh-ins tab.")).toBeVisible();
  await expect(page.getByText("Captured lines are also on the Weigh-ins tab.")).toHaveCount(1);
  for (let i = 0; i < 2; i++) {
    const btn = page.getByRole("button", { name: "Dismiss notification" }).first();
    if (await btn.count()) await btn.click();
    await page.waitForTimeout(200);
  }
  await page.getByRole("button", { name: /^Weigh-ins/ }).click();
  await page.waitForTimeout(500);
  const cards = page.locator("[data-testid^='weighed-card-']");
  await expect(cards).toHaveCount(20);
  await expect(cards.first()).toContainText("Customer 16");
  await expect(cards.last()).toContainText("Customer 23");
  await expect(page.locator("[data-testid='weighed-card-17']")).toHaveCount(2);
  await expect(page.locator("[data-testid='weighed-card-22']")).toHaveCount(0);
  const strip = await page.evaluate(
    () => document.body.innerText.match(/Weighed today\s*(\d+)\s*Lines weighed\s*(\d+)\s*To ring up\s*(\$[\d.]+)/)?.slice(1)
  );
  expect(strip).toEqual(["20", "22", "$1064.65"]);
  await expect(page.getByText("$1125.45")).toHaveCount(0);
  // Diaz's pruned weigh: earlier card shows the captured $28.80,
  // never the ordered $32.00, with the short annotation and no
  // "Ring up: —".
  const diaz = page.locator("[data-testid='earlier-card-22']");
  await expect(diaz).toContainText("$28.80");
  await expect(diaz).toContainText("short 10 lbs");
  await expect(diaz).not.toContainText("$32.00");
  await expect(diaz).not.toContainText("Ring up:");
  // Patel keeps the legacy shape; done orders stay out of earlier.
  await expect(page.locator("[data-testid='earlier-card-19']")).toContainText("$78.00");
  await expect(page.locator("[data-testid='earlier-card-14']")).toHaveCount(0);
  await expect(page.locator("[data-testid='earlier-card-15']")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Still waiting (2)" })).toBeVisible();
});
