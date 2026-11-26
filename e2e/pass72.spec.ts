// Pass 72 (§87): fresh-eyes sweep found the 390px squeeze one level
// down from the Pass 71 nav/header fix, on the two tabs that fix had
// not photographed.
// - Scheduled card: the `1fr auto` grid left ~90px for the text at
//   390px, so "Customer 20 — M. / Johnson" and "300 lbs Cracked /
//   Corn" broke mid-name across three lines. Below 520px the card
//   stacks to one column (text full width, buttons full width below).
// - Weigh-ins event rows: the nowrap figures ("Full 340 lbs · Net
//   130 lbs · $41.60") left ~30px for the feed name, so "Cracked /
//   Corn" and "Layer / Pellets" split. Below 520px each line stacks
//   (name on its own line, figures below, left-aligned). The earlier
//   rows wear the same class.
// Both fixes are CSS-only below 520px; the 1180 test proves nothing
// above the breakpoint moved.
//
// The board used to arrive via the ?demoWeigh=16 hook (removed §111:
// the live app ships no demo hook, and the live board starts empty).
// These tests seed the board the pass87 way instead: localStorage
// state with the scheduled delivery, the weighing order, and today's
// notification for it. Test data only — see tests/fixtures.ts.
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

const C16 = {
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
};

const PATEL = {
  id: "ord-19",
  customerNumber: 19,
  customerName: "S. Patel",
  lines: [line(11, "Alfalfa Pellets", 260, 0.3)],
  status: "ready",
  delivery: false,
  scheduled: false,
  ageMin: 31,
  acknowledged: true,
  fullWeightLb: 260,
  netLb: 260,
};

const SCHED_20 = {
  id: "sch-20",
  customerNumber: 20,
  customerName: "M. Johnson",
  lines: [line(7, "Cracked Corn", 300, 0.32)],
  delivery: true,
  day: "Tuesday",
  showTime: "8:00 AM",
};

const NOTIF_16 = {
  id: "notif-16",
  customerNumber: 16,
  lines: [
    { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
    { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
    { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
  ],
  receivedAt: Date.now(),
};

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

test("Front 390 Scheduled card: name + feed line each on one line, buttons stacked (Pass 72, §87)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedState(page, baseState([], [SCHED_20]));
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /^Scheduled/ }).click();
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const card = document.querySelector(".sched-card")!;
    const cols = getComputedStyle(card).gridTemplateColumns.split(" ").length;
    const text = card.querySelector("div > div")!;
    const nameDiv = text.children[0] as HTMLElement;
    const feedDiv = text.children[1] as HTMLElement;
    const range = (el: Element) => {
      const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!tn) return 0;
      const r = document.createRange();
      r.selectNodeContents(tn);
      return r.getClientRects().length;
    };
    const moveBtn = [...card.querySelectorAll("button")].find((b) => b.textContent?.includes("Move to board now"))!;
    const cardR = card.getBoundingClientRect();
    const btnR = moveBtn.getBoundingClientRect();
    return {
      cols,
      nameLines: range(nameDiv),
      feedLines: range(feedDiv),
      nameText: nameDiv.textContent,
      feedText: feedDiv.textContent,
      btnFullWidth: Math.round(btnR.width) >= Math.round(cardR.width) - 40,
      btnBelowText: Math.round(btnR.top) > Math.round(text.getBoundingClientRect().bottom),
    };
  });
  expect(m.cols).toBe(1);
  expect(m.nameLines).toBe(1);
  expect(m.feedLines).toBe(1);
  expect(m.nameText).toContain("M. Johnson");
  expect(m.feedText).toContain("300 lbs Cracked Corn");
  expect(m.btnFullWidth).toBe(true);
  expect(m.btnBelowText).toBe(true);
});

test("Front 390 Weigh-ins event rows: feed names whole, figures on their own line (Pass 72, §87)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedState(page, baseState([C16, PATEL], [], [NOTIF_16]));
  await page.waitForTimeout(500);
  const dismiss = page.getByRole("button", { name: "Dismiss notification" }).first();
  if (await dismiss.count()) { try { await dismiss.click({ timeout: 1000 }); } catch { /* no banner */ } await page.waitForTimeout(300); }
  await page.getByRole("button", { name: /^Weigh-ins/ }).click();
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".weigh-line")];
    return rows.map((row) => {
      const name = row.children[0] as HTMLElement;
      const figs = row.children[1] as HTMLElement;
      const range = (el: Element) => {
        const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent!.trim());
        if (!tn) return 0;
        const r = document.createRange();
        r.selectNodeContents(tn);
        return r.getClientRects().length;
      };
      return {
        name: name.textContent,
        nameLines: range(name),
        figsBelowName: Math.round(figs.getBoundingClientRect().top) > Math.round(name.getBoundingClientRect().top),
        dir: getComputedStyle(row).flexDirection,
      };
    });
  });
  expect(m.length).toBeGreaterThanOrEqual(3);
  for (const row of m) {
    expect(row.nameLines).toBe(1);
    expect(row.figsBelowName).toBe(true);
    expect(row.dir).toBe("column");
  }
  // Event rows (Cracked Corn / Barley / Layer Pellets) plus the
  // Weighed-earlier row (Alfalfa Pellets) — the earlier rows wear the
  // same class by design (§87).
  expect(m.map((r) => r.name)).toEqual(["Cracked Corn", "Barley", "Layer Pellets", "Alfalfa Pellets"]);
});

test("Front 1180: Scheduled card still 2-col, weigh lines still one row (Pass 72, §87)", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedState(page, baseState([C16, PATEL], [SCHED_20], [NOTIF_16]));
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /^Scheduled/ }).click();
  await page.waitForTimeout(400);
  const schedCols = await page.evaluate(() => {
    const card = document.querySelector(".sched-card")!;
    return getComputedStyle(card).gridTemplateColumns.split(" ").length;
  });
  expect(schedCols).toBe(2);
  const dismiss = page.getByRole("button", { name: "Dismiss notification" }).first();
  if (await dismiss.count()) { try { await dismiss.click({ timeout: 1000 }); } catch { /* no banner */ } await page.waitForTimeout(300); }
  await page.getByRole("button", { name: /^Weigh-ins/ }).click();
  await page.waitForTimeout(400);
  const dir = await page.evaluate(() => {
    const row = document.querySelector(".weigh-line")!;
    return getComputedStyle(row).flexDirection;
  });
  expect(dir).toBe("row");
});
