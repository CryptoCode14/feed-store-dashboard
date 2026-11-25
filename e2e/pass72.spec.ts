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
import { test, expect } from "@playwright/test";

test("Front 390 Scheduled card: name + feed line each on one line, buttons stacked (Pass 72, §87)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:4173/?role=front", { waitUntil: "networkidle" });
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
  await page.goto("http://localhost:4173/?role=front&demoWeigh=16", { waitUntil: "networkidle" });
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
  await page.goto("http://localhost:4173/?role=front&demoWeigh=16", { waitUntil: "networkidle" });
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
