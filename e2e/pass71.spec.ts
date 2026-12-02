// Pass 71 (§86): Westin's 11:55 MST gallery feedback, locked in-suite.
// - TV: 28px breathing room between the header row and the card grid
//   (was 0px), at quiet AND rush — the density lock still holds (12
//   tickets, 4 cols, 250px rows) and the footer stays in view at rush.
// - Phone: "West Slope Scale Bot" header (PHONE REMOTE gone), Online
//   dot + word as one unit (gap <= 8px), summary + order cards in the
//   TV ticket tokens (cream #E7E8E6, radius 10, no border), numerals
//   maroon.
// - Settings: the role switcher track is a pill (radius 999) like its
//   pill tabs, same as the phone bottom nav; the Pass 70 "Tap again"
//   armed label still fits inside its button at 390px after the track
//   change (geometry, not isVisible — Playwright cannot see clipping).
// - Front nav at 390px: every tab label on one line (was 2 lines for
//   "New order" / "Weigh-ins"), no horizontal overflow.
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

// 12 open + 2 done, generated — the rush shape, not the rush content
// (the content-level rush board is tv69's; this test only proves the
// 28px gap does not push the footer off the 1080 board at rush).
const RUSH_ORDERS = [
  ...Array.from({ length: 12 }, (_, i) => ({
    id: `ord-r${i}`, customerNumber: 40 + i, customerName: `Customer ${40 + i}`,
    lines: [line(7, "Cracked Corn", 100 + i * 10, 0.32)],
    status: "incoming" as const, delivery: i % 3 === 0, scheduled: false,
    ageMin: 45 - i * 3, acknowledged: true,
  })),
  ...[0, 1].map((i) => ({
    id: `ord-d${i}`, customerNumber: 30 + i, customerName: `Customer ${30 + i}`,
    lines: [line(8, "Barley", 180, 0.28)],
    status: "done" as const, delivery: false, scheduled: false,
    ageMin: 60 + i * 10, acknowledged: true, doneMinAgo: 10 + i * 5, netLb: 180,
  })),
];

async function seedState(page: Page, orders: unknown[]) {
  await page.goto("http://localhost:4173/?role=front");
  await expect.poll(() => page.evaluate((key: string) => localStorage.getItem(key), LS_KEY)).not.toBeNull();
  await page.evaluate(
    ([key, state]: [string, string]) => localStorage.setItem(key, state),
    [LS_KEY, JSON.stringify({ orders, scheduled: [], settings: SETTINGS, feeds: FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] })] as [string, string]
  );
  await page.reload();
}

const tvGap = (page: Page) =>
  page.evaluate(() => {
    const header = document.querySelector("main > header")!.getBoundingClientRect();
    const grid = document.querySelector("main section .grid")!.getBoundingClientRect();
    const footer = document.querySelector("main > footer")!.getBoundingClientRect();
    return {
      gap: Math.round(grid.top - header.bottom),
      tickets: document.querySelectorAll("main section .grid article").length,
      footerBottom: Math.round(footer.bottom),
    };
  });

test("TV: 28px breathing room between header and grid on a quiet board (Pass 71, §86)", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const m = await tvGap(page);
  expect(m.gap).toBe(28);
  expect(m.footerBottom).toBeLessThanOrEqual(1080);
});

test("TV: 28px gap holds at rush, 12 tickets fit, footer in view (Pass 71, §86)", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await seedState(page, RUSH_ORDERS);
  await page.goto("http://localhost:4173/?role=tv", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const m = await tvGap(page);
  expect(m.gap).toBe(28);
  expect(m.tickets).toBe(12);
  expect(m.footerBottom).toBeLessThanOrEqual(1080);
});

test("Phone: Scale Bot header, Online as one unit, ticket-token cards (Pass 71, §86)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedState(page, RUSH_ORDERS);
  await page.goto("http://localhost:4173/?role=phone", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await expect(page.getByText("West Slope Scale Bot", { exact: true })).toBeVisible();
  await expect(page.getByText("PHONE REMOTE", { exact: true })).toHaveCount(0);
  // The name sits on one line with the clock: no wrap, no overflow.
  const fit = await page.evaluate(() => {
    const name = [...document.querySelectorAll("header span")].find((s) => s.textContent === "West Slope Scale Bot")!;
    return {
      nameH: Math.round(name.getBoundingClientRect().height),
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    };
  });
  expect(fit.nameH).toBeLessThan(30);
  expect(fit.scrollW).toBe(fit.clientW);
  // Dot + word, one unit: the word starts within 8px of the dot's edge
  // (was 13px — two separate facts, Westin's complaint).
  const gap = await page.evaluate(() => {
    const status = document.querySelector('[role="status"]')!;
    const dot = status.querySelector('span[aria-hidden="true"]')!.getBoundingClientRect();
    const word = [...status.querySelectorAll("span")].find((s) => s.textContent === "Online")!.getBoundingClientRect();
    return Math.round(word.left - dot.right);
  });
  expect(gap).toBeLessThanOrEqual(8);
  // Summary card + first order card: TV ticket tokens, not .card.
  const tokens = await page.evaluate(() => {
    const cs = (el: Element | null) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, radius: s.borderRadius, border: s.borderTopWidth };
    };
    const summary = document.querySelector("section .phone-ticket");
    const card = document.querySelector("section article.phone-ticket");
    const numerals = [...(summary?.querySelectorAll(".tnum") ?? [])].map((n) => getComputedStyle(n).color);
    return { summary: cs(summary), card: cs(card), numerals };
  });
  expect(tokens.summary).toEqual({ bg: "rgb(231, 232, 230)", radius: "10px", border: "0px" });
  expect(tokens.card).toEqual({ bg: "rgb(231, 232, 230)", radius: "10px", border: "0px" });
  expect(tokens.numerals).toEqual(["rgb(122, 31, 43)", "rgb(122, 31, 43)"]);
});

test("Settings: role track is a pill like its tabs; armed label still fits at 390 (Pass 71, §86)", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  // Container and tabs share the one corner treatment: full pill.
  // Scope to the settings switcher, not the first .seg in the DOM —
  // the front nav above it is a .seg too (its track is invisible:
  // border none, paper background, overridden inline).
  const radii = await page.evaluate(() => {
    const seg = [...document.querySelectorAll(".seg")].find((s) =>
      [...s.querySelectorAll("button")].some((b) => b.textContent?.includes("TV board"))
    )!;
    const btn = seg.querySelector(".seg-btn")!;
    const s = getComputedStyle(seg);
    const b = getComputedStyle(btn);
    return { track: s.borderRadius, tab: b.borderRadius, trackBg: s.backgroundColor, trackPad: s.paddingTop };
  });
  expect(radii.track).toBe("999px");
  expect(radii.tab).toBe("999px");
  expect(radii.trackBg).toBe("rgb(226, 228, 226)");
  expect(radii.trackPad).toBe("4px");
  // The Pass 70 armed label, re-verified after the track change: the
  // label span's box sits entirely inside the button's box at 390px.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Front tablet" }).click();
  const label = page.getByText("Tap again", { exact: true });
  await expect(label).toBeVisible();
  const boxes = await page.evaluate(() => {
    const span = [...document.querySelectorAll(".seg-btn span")].find((s) => s.textContent === "Tap again")!;
    const btn = span.closest("button")!;
    const sb = span.getBoundingClientRect();
    const bb = btn.getBoundingClientRect();
    return { span: { x: sb.x, y: sb.y, r: sb.right, b: sb.bottom }, btn: { x: bb.x, y: bb.y, r: bb.right, b: bb.bottom } };
  });
  expect(boxes.span.x).toBeGreaterThanOrEqual(boxes.btn.x - 1);
  expect(boxes.span.y).toBeGreaterThanOrEqual(boxes.btn.y - 1);
  expect(boxes.span.r).toBeLessThanOrEqual(boxes.btn.r + 1);
  expect(boxes.span.b).toBeLessThanOrEqual(boxes.btn.b + 1);
});

test("Front nav at 390px: every tab label on one line, no overflow (Pass 71, §86)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const nav = await page.evaluate(() => {
    const navEl = document.querySelector('nav[aria-label="Front counter sections"]')!;
    const lines = [...navEl.querySelectorAll("button")].map((b) => {
      // §113: the label is a span now, not a bare text node — it sits
      // above the sliding pill (position:relative, z-index 1), and the
      // pill span itself is aria-hidden and empty. Measure the label
      // span's rects; the count-pill badge (a number, not the label)
      // is excluded by class.
      const labelSpan = [...b.querySelectorAll("span")].find((s) => s.textContent!.trim() && !s.classList.contains("count-pill"));
      let count = 0;
      if (labelSpan) {
        const range = document.createRange();
        range.selectNodeContents(labelSpan);
        count = range.getClientRects().length;
      }
      // scrollWidth catches the Pass 71 first attempt: nowrap landed
      // but the inline flex beat the 2x2, so the one-line labels
      // spilled sideways out of their 89px pills.
      return { label: b.textContent!.trim(), lines: count, hOverflow: b.scrollWidth - b.clientWidth };
    });
    return { lines, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
  });
  for (const b of nav.lines) {
    expect(b.lines).toBe(1);
    expect(b.hOverflow).toBe(0);
  }
  expect(nav.scrollW).toBe(nav.clientW);
  // The header on the same surface: the FRONT COUNTER tag and the
  // clock each stay on one line (both wrapped at 390 before the fix —
  // the tag to two lines, the clock to "07:12 / PM").
  const header = await page.evaluate(() => {
    const tag = [...document.querySelectorAll("header span")].find((s) => s.textContent === "FRONT COUNTER")!;
    const clock = [...document.querySelectorAll("header div")].find((d) => /^\d{1,2}:\d{2}\s?[AP]M$/.test(d.textContent?.trim() ?? ""))!;
    return { tagH: Math.round(tag.getBoundingClientRect().height), clockH: Math.round(clock.getBoundingClientRect().height) };
  });
  expect(header.tagH).toBeLessThan(30);
  expect(header.clockH).toBeLessThan(30);
});
