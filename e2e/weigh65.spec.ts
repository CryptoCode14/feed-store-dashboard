
// Pass 65 (§80): the combined worst-case front state — two weigh banners
import { test, expect } from "@playwright/test";
// + a long voice transcript + a 4-line filled form + the rail — probed
// live in a real browser (probe65.mjs, stamp 202611251729). The pieces
// were each locked alone (banner stack not sticky, vitest; transcript
// pin, vitest; dismiss keeps the badge, weigh.spec.ts below); this locks
// the COMBINATION: Send order stays reachable, the banners scroll away
// instead of covering the form, and nothing overlaps.
// Seed honesty: the seed carries capture state exactly the way
// receiveWeighResult writes it (notification records + capturedLines on
// the orders); the attach itself is proven by the vitest store tests,
// the e2e proves the render. Customer numbers only, feeds only from the
// placeholder list — no invented feed names or prices.
function combinedSeed() {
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
  const now = Date.now();
  // Pass 90 (§104): the whole receivedAt window shifts forward if its
  // oldest entry would fall before local midnight — pruneNotifications
  // drops pre-midnight entries. Shifting preserves the relative order
  // (Garcia newer than Customer 16); at normal hours the shift is 0.
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const shift = Math.max(0, dayStart.getTime() + 60000 - (now - 2 * 60000));
  const at = (minsAgo: number) => now - minsAgo * 60000 + shift;
  const orders = [
    {
      id: "ord-16", customerNumber: 16, customerName: "Customer 16",
      lines: [line(7, 130), line(8, 145), line(9, 125)],
      status: "weighing", delivery: false, scheduled: false, ageMin: 6, acknowledged: true,
      tareLb: 210, fullWeightLb: 610, netLb: 400,
      capturedLines: [line(7, 130), line(8, 145), line(9, 125)],
    },
    {
      id: "ord-17", customerNumber: 17, customerName: "A. Garcia",
      lines: [line(7, 200)],
      status: "incoming", delivery: true, scheduled: false, ageMin: 22, acknowledged: false,
      tareLb: 210, fullWeightLb: 390, netLb: 180,
      capturedLines: [line(7, 180)],
    },
    {
      id: "ord-19", customerNumber: 19, customerName: "S. Patel",
      lines: [line(11, 260)],
      status: "ready", delivery: false, scheduled: false, ageMin: 31, acknowledged: true,
      fullWeightLb: 260, netLb: 260,
    },
    {
      id: "ord-21", customerNumber: 21, customerName: "L. Chen",
      lines: [line(8, 110)],
      status: "incoming", delivery: false, scheduled: false, ageMin: 14, acknowledged: false,
    },
  ];
  const notifications = [
    {
      id: "n16", customerNumber: 16,
      lines: [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ],
      receivedAt: at(2),
    },
    {
      id: "n17", customerNumber: 17,
      lines: [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }],
      receivedAt: at(1),
    },
  ];
  return JSON.stringify({
    orders,
    scheduled: [],
    settings: { role: "front", tuesdayShowTime: "8:00 AM", soundOn: false, voiceEndpoint: "" },
    feeds,
    lastDone: null,
    lastDoneStatus: null,
    notifications,
    lastWeighInsReadAt: 0,
  });
}

async function typeExchange(page: any, text: string) {
  const input = page.getByPlaceholder(/Type it like/);
  await input.click();
  await input.fill(text);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
}

test("combined worst case: 2 banners + long transcript + 4-line form, Send stays reachable, banners scroll away, nothing overlaps", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript((s: string) => localStorage.setItem("feedstore-v2-state-v1", s), combinedSeed());
  await page.goto("/?role=front");
  await expect(page.locator(".weigh-arrive")).toHaveCount(2);
  // Newest first: Garcia (arrived later) on top, Customer 16 below.
  await expect(page.locator(".weigh-arrive").first()).toContainText("A. Garcia #17");
  await expect(page.locator(".weigh-arrive").first()).toContainText("$57.60");
  await expect(page.locator(".weigh-arrive").nth(1)).toContainText("$133.45");
  await expect(page.locator(".count-pill")).toHaveText("2");

  // 6 typed exchanges. Three resolve to approval cards, not pi questions
  // ("tare" completes the pending weigh capture; "customer 42 feed 8"
  // is a fresh complete sentence so Pass 90 (§104) approves it as an
  // order; "customer 42 feed 9" merges into the "Which customer?" the
  // bare "full" asked and approves as FULL WEIGHT), so the transcript
  // holds 6 user bubbles + 3 pi bubbles = 9, not 12 — the approval card
  // is the reply those three times. The box still overflows its 280px
  // cap and must pin.
  await typeExchange(page, "customer 42");
  await typeExchange(page, "feed 7");
  await typeExchange(page, "tare");
  await page.getByRole("button", { name: "Fix it" }).click();
  await typeExchange(page, "customer 42 feed 8");
  await typeExchange(page, "full");
  await typeExchange(page, "customer 42 feed 9");
  const transcript = page.getByTestId("voice-transcript");
  await expect(transcript).toBeVisible();
  await expect(await transcript.evaluate((el: HTMLElement) => el.children.length)).toBe(9);
  await expect(await transcript.evaluate((el: HTMLElement) => el.scrollTop === el.scrollHeight - el.clientHeight)).toBe(true);

  // 4-line form through the real UI. Per-feed only (§26):
  // 130×0.32 + 145×0.28 + 125×0.41 + 150×0.36 = $187.45.
  // §115: no customer number to type — the first number input is
  // the first line's qty now, not the customer number.
  const lines: [string, string][] = [["7", "130"], ["8", "145"], ["9", "125"], ["10", "150"]];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      await page.getByRole("button", { name: "Add another feed" }).click();
      await page.waitForTimeout(200);
    }
    await page.locator("select").nth(i).selectOption(lines[i][0]);
    await page.locator('input[type="number"]').nth(i).fill(lines[i][1]);
  }
  await expect(page.getByTestId("totals-panel")).toContainText("$187.45");
  await expect(page.getByTestId("totals-panel")).toContainText("$41.60");
  await expect(page.getByTestId("totals-panel")).toContainText("$54.00");

  // The rail still shows its top 3 under the combined load.
  await expect(page.getByText("S. Patel #19").first()).toBeVisible();
  await expect(page.getByText("A. Garcia #17").first()).toBeVisible();

  // No horizontal overflow, and no rect overlap between the banner
  // stack, the transcript, the form card, the totals panel, or the rail.
  // The fills above scrolled the page (fill scrolls into view), so
  // return to the top before measuring rest positions — the probe
  // (probe65.mjs) does the same scrollTo(0, 0) before its read.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  const geometry = await page.evaluate(() => {
    const r = (el: Element | null) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
    };
    const overlap = (a: any, b: any) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const send = document.querySelector("section.card > button.btn-primary");
    const banners = [...document.querySelectorAll(".weigh-arrive")].map(r);
    const transcriptBox = r(document.querySelector('[data-testid="voice-transcript"]'));
    const totals = r(document.querySelector('[data-testid="totals-panel"]'));
    const formCard = r(send?.closest("section.card") ?? null);
    const rail = r(send?.closest(".front-layout")?.querySelector("aside") ?? null);
    return {
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      sendTop: r(send)?.top ?? null,
      bannerVsTranscript: banners.some((b) => overlap(b, transcriptBox)),
      formVsTotals: overlap(formCard, totals),
      formVsRail: overlap(formCard, rail),
    };
  });
  expect(geometry.scrollW).toBe(geometry.clientW);
  expect(geometry.bannerVsTranscript).toBe(false);
  expect(geometry.formVsTotals).toBe(false);
  expect(geometry.formVsRail).toBe(false);
  // Honest about the fold: in the combined state Send sits below it
  // (this is the expected Pass 18 scroll-away behaviour, not a defect
  // to chase — the banners + transcript + 4 lines cannot all fit in
  // 820px). What is locked is that it is REACHABLE, not hidden.
  expect(geometry.sendTop).toBeGreaterThan(820);

  // Scroll to Send: it lands fully in view, and both banners have
  // scrolled away above the viewport (tops negative).
  const send = page.locator("section.card > button.btn-primary");
  await send.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const box = (document.querySelector("section.card > button.btn-primary") as HTMLElement).getBoundingClientRect();
    return {
      sendTop: box.top,
      sendBottom: box.bottom,
      bannerTops: [...document.querySelectorAll(".weigh-arrive")].map((el) => el.getBoundingClientRect().top),
    };
  });
  expect(after.sendTop).toBeGreaterThanOrEqual(0);
  expect(after.sendBottom).toBeLessThanOrEqual(820);
  expect(after.bannerTops.every((t) => t < 0)).toBe(true);
});

test("dismissing one of two banners leaves the other and keeps the unread badge at 2", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript((s: string) => localStorage.setItem("feedstore-v2-state-v1", s), combinedSeed());
  await page.goto("/?role=front");
  await expect(page.locator(".weigh-arrive")).toHaveCount(2);
  await expect(page.locator(".count-pill")).toHaveText("2");

  // Dismiss the newest (Garcia, on top): Customer 16 stays, badge stays.
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await expect(page.locator(".weigh-arrive")).toHaveCount(1);
  await expect(page.locator(".weigh-arrive").first()).toContainText("Customer 16");
  await expect(page.locator(".count-pill")).toHaveText("2");

  // Dismiss the second: no banners, badge STILL 2 — only opening the
  // Weigh-ins tab clears it (weigh.spec.ts single-banner test above).
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await expect(page.locator(".weigh-arrive")).toHaveCount(0);
  await expect(page.locator(".count-pill")).toHaveText("2");

  // The Weigh-ins tab still carries both weighs: 2 weighed, 4 lines,
  // $133.45 + $57.60 = $191.05. Opening it clears the badge.
  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await expect(page.getByText("Weighed today", { exact: true })).toBeVisible();
  await expect(page.getByText("$191.05").first()).toBeVisible();
  await expect(page.locator(".count-pill")).toHaveCount(0);
});
