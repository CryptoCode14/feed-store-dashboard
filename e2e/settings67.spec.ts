// Pass 67 (§82): Settings + role-switch re-verification, locked in e2e.
// What is NOT duplicated here (already locked elsewhere):
// - two-tap arm + 10s arm expiry: FrontApp.test.tsx (vitest, fake timers)
// - role-switch toast visible + auto-clear + ROLE_KEY persistence:
//   edge.spec.ts ("role switch shows the saved notice…", Pass 27/39)
// - a Settings price edit does not move a captured Done total:
//   edge.spec.ts ("a Settings price edit…", Pass 54, §69)
// - a new tab with no ?role= lands on front: edge.spec.ts (Pass 55, §70)
// - price freeze at attach: lib/store.test.tsx ("price freeze at attach", §69)
//
// Seed pattern: localStorage is set with page.evaluate + a real reload —
// NOT addInitScript. An init script re-applies on EVERY navigation in
// its context and would wipe the edits a reload is meant to prove
// (probe67 first run: A9/C2c/C3b all failed on the re-seed, not the app).
import { test, expect, type Page } from "@playwright/test";

const FEEDS = [
  { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
  { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
  { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
  { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
  { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
];

const seed = {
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
  feeds: FEEDS,
  settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: true, voiceEndpoint: "" },
  lastDone: null,
  lastDoneStatus: null,
  notifications: [
    { id: "n-garcia", customerNumber: 17,
      lines: [{ feedNumber: 7, fullWeightLb: 380, netLb: 180 }],
      receivedAt: Date.now() },
  ],
  lastWeighInsReadAt: 0,
};

async function seedState(page: Page) {
  await page.goto("/?role=front");
  // Pass 68 (§83): wait for the store's first persist flush before
  // overwriting LS. Hydration sets hydrated=true, which schedules the
  // persist effect that writes the DEFAULTS to LS; under parallel load
  // that flush can land AFTER the evaluate below and clobber the seed
  // with defaults (Patel reappears on the board and test 2 fails on
  // the "On the board" rail line — solo runs pass, loaded runs fail).
  // Polling until LS_KEY exists proves the flush landed; nothing
  // re-fires persist without a store change after that, so the
  // overwrite below is safe.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("feedstore-v2-state-v1"))).not.toBeNull();
  await page.evaluate((s: string) => localStorage.setItem("feedstore-v2-state-v1", s), JSON.stringify(seed));
  await page.reload();
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
}

async function openSettings(page: Page) {
  await page.goto("/?role=front&section=settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
}

const priceOf = (page: Page, n: number) =>
  page.evaluate((num: number) => {
    const s = JSON.parse(localStorage.getItem("feedstore-v2-state-v1")!);
    return s.feeds.find((f: { feedNumber: number }) => f.feedNumber === num).pricePerLb;
  }, n);

// The summary strip is the first row under the Settings heading.
const stripText = (page: Page) =>
  page.evaluate(() => {
    const h = [...document.querySelectorAll("h2")].find((e) => e.textContent === "Settings");
    return h?.parentElement?.querySelector("div")?.textContent ?? "";
  });

// §115: whether THIS browser exposes Web Speech. Headless Chromium
// reports whatever it reports — read it from the page instead of
// assuming either state, so the test locks the mapping, not the browser.
const voiceSupported = (page: Page) =>
  page.evaluate(
    () =>
      Boolean(
        window.SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
      )
  );

test("Settings price table: half-typed and negative edits never commit, valid edits commit and persist (Pass 67, §82)", async ({ page }) => {
  await seedState(page);
  await openSettings(page);
  const input = (n: number, name: string) => page.getByLabel(`Price per lb for Feed ${n} ${name}`);

  // All five placeholder prices present.
  await expect(input(7, "Cracked Corn")).toHaveValue("0.32");
  await expect(input(8, "Barley")).toHaveValue("0.28");
  await expect(input(9, "Layer Pellets")).toHaveValue("0.41");
  await expect(input(10, "Sweet Feed")).toHaveValue("0.36");
  await expect(input(11, "Alfalfa Pellets")).toHaveValue("0.30");

  // Valid edits commit on blur.
  await input(7, "Cracked Corn").fill("0.50");
  await input(7, "Cracked Corn").press("Tab");
  await expect(input(7, "Cracked Corn")).toHaveValue("0.50");
  await expect.poll(() => priceOf(page, 7)).toBe(0.5);
  await input(8, "Barley").fill("0.35");
  await input(8, "Barley").press("Tab");
  await expect(input(8, "Barley")).toHaveValue("0.35");
  await expect.poll(() => priceOf(page, 8)).toBe(0.35);

  // Half-typed values never commit and the input snaps back to stored.
  await input(9, "Layer Pellets").fill("1.");
  await input(9, "Layer Pellets").press("Tab");
  await expect(input(9, "Layer Pellets")).toHaveValue("0.41");
  expect(await priceOf(page, 9)).toBe(0.41);
  await input(10, "Sweet Feed").fill("0.");
  await input(10, "Sweet Feed").press("Tab");
  await expect(input(10, "Sweet Feed")).toHaveValue("0.36");
  expect(await priceOf(page, 10)).toBe(0.36);

  // Negative: live error, stored price intact; blur clears error + draft.
  await input(11, "Alfalfa Pellets").fill("-1");
  await expect(page.getByText("A price cannot be below $0.00")).toBeVisible();
  expect(await priceOf(page, 11)).toBe(0.3);
  await input(11, "Alfalfa Pellets").press("Tab");
  await expect(input(11, "Alfalfa Pellets")).toHaveValue("0.30");
  await expect(page.getByText("A price cannot be below $0.00")).toHaveCount(0);
  expect(await priceOf(page, 11)).toBe(0.3);

  // Empty is safe: the stored price survives.
  await input(7, "Cracked Corn").fill("");
  await input(7, "Cracked Corn").press("Tab");
  await expect(input(7, "Cracked Corn")).toHaveValue("0.50");
  expect(await priceOf(page, 7)).toBe(0.5);

  // Blur normalizes: "0.5" becomes "0.50".
  await input(11, "Alfalfa Pellets").fill("0.5");
  await input(11, "Alfalfa Pellets").press("Tab");
  await expect(input(11, "Alfalfa Pellets")).toHaveValue("0.50");
  await expect.poll(() => priceOf(page, 11)).toBe(0.5);

  // All five survive a real reload.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(input(7, "Cracked Corn")).toHaveValue("0.50");
  await expect(input(8, "Barley")).toHaveValue("0.35");
  await expect(input(9, "Layer Pellets")).toHaveValue("0.41");
  await expect(input(10, "Sweet Feed")).toHaveValue("0.36");
  await expect(input(11, "Alfalfa Pellets")).toHaveValue("0.50");
});

test("a new order prices at the edited list while the captured order's dollars do not move (Pass 67, §82)", async ({ page }) => {
  await seedState(page);
  await openSettings(page);
  const corn = page.getByLabel("Price per lb for Feed 7 Cracked Corn");
  await corn.fill("0.50");
  await corn.press("Tab");
  const barley = page.getByLabel("Price per lb for Feed 8 Barley");
  await barley.fill("0.35");
  await barley.press("Tab");
  await expect.poll(() => priceOf(page, 7)).toBe(0.5);
  await expect.poll(() => priceOf(page, 8)).toBe(0.35);

  // 100 lbs Corn at $0.50 + 100 lbs Barley at $0.35 = $85.00.
  // §115: no customer number to type — the form shows Customer #1.
  await page.getByRole("button", { name: "New order" }).click();
  await expect(page.getByText("Customer #1")).toBeVisible();
  // Text input [0] is the voice typed-entry box; [1] is Customer name.
  await page.locator('input[type="text"]').nth(1).fill("T. Test");
  await page.locator("select.select").nth(0).selectOption("7");
  await page.locator('input[placeholder="lbs"]').nth(0).fill("100");
  await page.getByRole("button", { name: "Add another feed" }).click();
  await page.locator("select.select").nth(1).selectOption("8");
  await page.locator('input[placeholder="lbs"]').nth(1).fill("100");
  const totals = page.locator('[data-testid="totals-panel"]');
  await expect(totals).toContainText("$50.00");
  await expect(totals).toContainText("$35.00");
  await expect(totals).toContainText("$85.00");
  await page.getByRole("button", { name: "Send order" }).click();
  await expect(page.getByText(/sent to the board|on the board/i)).toBeVisible();
  // The stored order lines carry the NEW prices. §115: the order
  // takes the first number of the day, so it is Customer 1, not 42.
  const lines = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("feedstore-v2-state-v1")!);
    return s.orders.find((o: { customerNumber: number }) => o.customerNumber === 1).lines;
  });
  expect(lines).toEqual([
    { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.5 },
    { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.35 },
  ]);

  // TV shows the new ticket; the phone still shows Garcia captured $57.60.
  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await expect(tvPage.getByText("T. Test #1")).toBeVisible();
  await expect(tvPage.getByText("100 lbs Cracked Corn")).toBeVisible();
  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await expect(phonePage.getByText("180 lbs Cracked Corn · $57.60")).toBeVisible();
  await expect(phonePage.getByText("$90.00")).toHaveCount(0);
  await expect(tvPage.getByText("$90.00")).toHaveCount(0);
});

test("chime toggle and Tuesday select commit, persist, and the summary strip agrees (Pass 67, §82)", async ({ page }) => {
  await seedState(page);
  await openSettings(page);
  let strip = await stripText(page);
  expect(strip).toContain("Front tablet");
  expect(strip).toContain("Chime on");
  expect(strip).toContain("Tuesday 8:00 AM");
  // §115: the strip names the talk state for this browser — on this
  // device when Web Speech exists, typing only when it does not.
  expect(strip).toContain((await voiceSupported(page)) ? "Voice on this device" : "Voice typing only");

  // Chime off, both ways, with a real reload between.
  await page.locator("label.switch").click();
  await expect.poll(() => stripText(page)).toContain("Chime off");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  strip = await stripText(page);
  expect(strip).toContain("Chime off");
  await page.locator("label.switch").click();
  await expect.poll(() => stripText(page)).toContain("Chime on");

  // Tuesday select commits and survives a reload.
  await page.locator("select.select").selectOption("9:30 AM");
  await expect.poll(() => stripText(page)).toContain("Tuesday 9:30 AM");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  strip = await stripText(page);
  expect(strip).toContain("Tuesday 9:30 AM");
  expect(strip).toContain("Chime on");
  expect(strip).toContain("Front tablet");
  const settings = await page.evaluate(
    () => JSON.parse(localStorage.getItem("feedstore-v2-state-v1")!).settings
  );
  expect(settings.tuesdayShowTime).toBe("9:30 AM");
  expect(settings.soundOn).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("feedstore-v2-role-v1"))).toBe("front");
});

test("switching one tab's role leaves the other tabs' screens alone; toast shows on the TV and fits one line on the phone (Pass 67, §82)", async ({ page }) => {
  await seedState(page);
  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await expect(tvPage.getByText("ORDERS TODAY")).toBeVisible();
  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await expect(phonePage.getByRole("button", { name: /Past orders/ })).toBeVisible();

  // Switch THIS tab (front) to TV in Settings: arm, then confirm.
  await openSettings(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByRole("button", { name: "TV board" }).click();
  await expect(page.getByRole("button", { name: "Tap again" })).toBeVisible();
  // The arm alone switches nothing.
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Tap again" }).click();
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  // The toast is on the new TV screen, one line, inside the viewport.
  const tvToast = page.getByText("Saved — this device is now the TV board.");
  await expect(tvToast).toBeVisible();
  const tvBox = await tvToast.boundingBox();
  expect(tvBox).not.toBeNull();
  expect(tvBox!.height).toBeLessThanOrEqual(60);
  expect(tvBox!.x + tvBox!.width).toBeLessThanOrEqual(1920);
  // The other tabs keep their own screens, before and after the toast clears.
  await expect(tvPage.getByText("ORDERS TODAY")).toBeVisible();
  await expect(phonePage.getByRole("button", { name: /Past orders/ })).toBeVisible();
  await expect(tvToast).toHaveCount(0);
  await expect(tvPage.getByText("ORDERS TODAY")).toBeVisible();
  await expect(phonePage.getByRole("button", { name: /Past orders/ })).toBeVisible();

  // Back to front, then to phone at 390px: the toast must stay one line
  // (Pass 27 fix: whiteSpace nowrap + maxWidth) — no wrap, no clip.
  await page.setViewportSize({ width: 390, height: 844 });
  await openSettings(page);
  await page.getByRole("button", { name: "Phone remote" }).click();
  await page.getByRole("button", { name: "Tap again" }).click();
  await expect(page.getByText("West Slope Scale Bot", { exact: true })).toBeVisible();
  const phoneToast = page.getByText("Saved — this device is now the Phone remote.");
  await expect(phoneToast).toBeVisible();
  const phoneBox = await phoneToast.boundingBox();
  expect(phoneBox).not.toBeNull();
  expect(phoneBox!.height).toBeLessThanOrEqual(60);
  expect(phoneBox!.x).toBeGreaterThanOrEqual(0);
  expect(phoneBox!.x + phoneBox!.width).toBeLessThanOrEqual(390);
  const overflow = await phoneToast.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  expect(overflow).toBe(true);
});

test("Voice heading + status pill never break mid-phrase at 390px (Pass 86, §100; §115)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSettings(page);
  const heading = page.getByRole("heading", { name: "Voice", exact: true });
  await heading.scrollIntoViewIfNeeded();
  // §115: the pill names the state for this browser, not a connection.
  const pill = page.getByText((await voiceSupported(page)) ? "ON THIS DEVICE" : "TYPING ONLY", { exact: true });
  await expect(pill).toBeVisible();
  const boxes = await page.evaluate(() => {
    const h3 = [...document.querySelectorAll("h3")].find((e) => e.textContent === "Voice")!;
    const span = h3.parentElement!.querySelector("span")!;
    const r = (el: Element) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
    return { h3: r(h3), pill: r(span), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
  // One line each: 18px heading is ~27px tall, the tag ~23px. Before
  // the fix the heading measured 54px ("Voice" / "service") and the pill 38px
  // ("NOT" / "CONNECTED"). §115: the heading is just "Voice" now, so at
  // 390px the pill fits BESIDE it on the same row instead of dropping
  // below — the invariant is one line each and both inside the
  // viewport, not the pill's row.
  expect(boxes.h3.h).toBeLessThanOrEqual(30);
  expect(boxes.pill.h).toBeLessThanOrEqual(26);
  expect(boxes.pill.x).toBeGreaterThanOrEqual(0);
  expect(boxes.pill.x + boxes.pill.w).toBeLessThanOrEqual(390);
  expect(boxes.overflow).toBe(false);
});
