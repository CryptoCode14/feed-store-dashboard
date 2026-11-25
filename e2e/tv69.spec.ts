// Pass 69 (§84): re-verify Pass 68's TV changes at volume + lock the
// two fixes this pass photographed.
// - TV at rush (12 open + 4 done): NEXT UP delivery tag inverts to
//   bone-on-maroon (the brass pill was 1.27:1 against the maroon —
//   only the white letters carried it); other deliveries keep the
//   brass wash + brass pill; pickups stay cream with no tag; the
//   strip is gone (anchored regexes — getByText is a case-insensitive
//   substring, so "DONE 4" would match "done 40 min ago"); the Done
//   column budget holds (3 entries + "+1 more done" + Today-so-far +
//   the full 5-feed ledger, nothing clipped).
// - Arrival at rush: a 13th order delivered via a storage event
//   (the cross-tab path) is announced in the footer ("13 orders" +
//   the overflow line) — the chime signal now lives there, not in
//   the strip.
// - Silent-arm (§82.5): tapping the already-active role in Settings
//   now shows "Tap again to confirm" on the button itself.
//
// Seed pattern (Pass 67/68, §82.3/§83.2): poll until LS_KEY exists
// (the store's first persist flush) before overwriting, then reload.
import { test, expect, type Page } from "@playwright/test";

test.use({ viewport: { width: 1920, height: 1080 } });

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

const o = (
  id: string, n: number, name: string, lines: ReturnType<typeof line>[],
  status: "incoming" | "weighing" | "ready" | "done", delivery: boolean, ageMin: number,
  extra: Record<string, unknown> = {}
) => ({ id, customerNumber: n, customerName: name, lines, status, delivery, scheduled: false, ageMin, acknowledged: true, ...extra });

// Rush: 12 open, oldest first (board sorts age desc). #1 is a NEXT UP
// DELIVERY (age 45, missed); deliveries also at #2, #4, #5, #8, #11.
const RUSH_OPEN = [
  o("ord-50", 50, "D. Alvarez", [line(7, "Cracked Corn", 200, 0.32)], "incoming", true, 45),
  o("ord-51", 51, "M. Okafor", [line(8, "Barley", 150, 0.28)], "incoming", true, 38),
  o("ord-19", 19, "S. Patel", [line(11, "Alfalfa Pellets", 260, 0.3)], "ready", false, 31),
  o("ord-52", 52, "J. Ruiz", [line(10, "Sweet Feed", 120, 0.36)], "incoming", true, 28),
  o("ord-17", 17, "A. Garcia", [line(7, "Cracked Corn", 200, 0.32)], "incoming", true, 22, { acknowledged: false }),
  o("ord-16", 16, "Customer 16", [line(7, "Cracked Corn", 130, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)], "weighing", false, 18),
  o("ord-21", 21, "L. Chen", [line(8, "Barley", 110, 0.28)], "incoming", false, 14, { acknowledged: false }),
  o("ord-53", 53, "K. Novak", [line(9, "Layer Pellets", 90, 0.41)], "incoming", true, 12, { acknowledged: false }),
  o("ord-18", 18, "R. Thompson", [line(10, "Sweet Feed", 150, 0.36)], "incoming", false, 9, { acknowledged: false }),
  o("ord-54", 54, "P. Diaz", [line(7, "Cracked Corn", 80, 0.32)], "incoming", false, 6, { acknowledged: false }),
  o("ord-55", 55, "L. Meyer", [line(8, "Barley", 60, 0.28)], "incoming", true, 4, { acknowledged: false }),
  o("ord-56", 56, "N. Frost", [line(11, "Alfalfa Pellets", 70, 0.3)], "incoming", false, 2, { acknowledged: false }),
];
const RUSH_DONE = [
  o("ord-14", 14, "D. Miller", [line(8, "Barley", 180, 0.28)], "done", false, 58, { doneMinAgo: 12, netLb: 180 }),
  o("ord-15", 15, "K. Brooks", [line(9, "Layer Pellets", 90, 0.41)], "done", true, 74, { doneMinAgo: 25, netLb: 90 }),
  o("ord-22", 22, "T. Vance", [line(7, "Cracked Corn", 120, 0.32), line(10, "Sweet Feed", 80, 0.36)], "done", false, 90, { doneMinAgo: 40, netLb: 200 }),
  o("ord-23", 23, "R. Hale", [line(11, "Alfalfa Pellets", 100, 0.3)], "done", false, 110, { doneMinAgo: 55, netLb: 100 }),
];
const stateFor = (orders: unknown[]) =>
  JSON.stringify({ orders, scheduled: [], settings: SETTINGS, feeds: FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] });

async function seedState(page: Page, orders: unknown[]) {
  await page.goto("http://localhost:4173/?role=front");
  await expect.poll(() => page.evaluate((key: string) => localStorage.getItem(key), LS_KEY)).not.toBeNull();
  await page.evaluate(
    ([key, state]: [string, string]) => localStorage.setItem(key, state),
    [LS_KEY, stateFor(orders)] as [string, string]
  );
  await page.reload();
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
}

const ticketBg = (page: Page, name: string) =>
  page.evaluate((n: string) => {
    const art = [...document.querySelectorAll("section article")].find((a) => a.textContent?.includes(n));
    return art ? getComputedStyle(art).backgroundColor : "";
  }, name);

// Computed style of the DELIVERY tag inside one ticket.
const deliveryTagStyle = (page: Page, name: string) =>
  page.evaluate((n: string) => {
    const art = [...document.querySelectorAll("section article")].find((a) => a.textContent?.includes(n));
    const tag = art ? [...art.querySelectorAll("span")].find((s) => s.textContent?.includes("DELIVERY")) : null;
    if (!tag) return null;
    const cs = getComputedStyle(tag);
    return { backgroundColor: cs.backgroundColor, color: cs.color };
  }, name);

test("TV at rush: NEXT UP delivery tag inverts to bone, other deliveries wash + brass pill, strip gone, Done budget holds (Pass 69, §84)", async ({ page }) => {
  await seedState(page, [...RUSH_OPEN, ...RUSH_DONE]);
  await page.goto("http://localhost:4173/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();

  // 12 tickets, 4 columns x 3 rows, no clear band at rush.
  await expect(page.locator("section article")).toHaveCount(12);
  await expect(page.getByText("Board is clear beyond these orders")).toHaveCount(0);

  // The strip is gone — no count text anywhere (anchored: the ticket
  // words MISSED / DONE would substring-match a bare string).
  await expect(page.getByText(/^TO PULL 12$/)).toHaveCount(0);
  await expect(page.getByText(/^NEW 2$/)).toHaveCount(0);
  await expect(page.getByText(/^READY 1$/)).toHaveCount(0);
  await expect(page.getByText(/^MISSED 5$/)).toHaveCount(0);
  await expect(page.getByText(/^DONE 4$/)).toHaveCount(0);
  await expect(page.getByText(/^OLDEST 45 MIN$/)).toHaveCount(0);
  await expect(page.getByText(/to pull/i)).toHaveCount(0);

  // NEXT UP delivery (Alvarez): maroon ticket, DELIVERY tag inverted
  // to bone background + brass text so the pill separates from the
  // ticket (was 1.27:1 brass-on-maroon, now 7.98:1 bone-on-maroon).
  expect(await ticketBg(page, "D. Alvarez")).toBe("rgb(122, 31, 43)"); // #7a1f2b
  expect(await deliveryTagStyle(page, "D. Alvarez")).toEqual({ backgroundColor: "rgb(226, 228, 226)", color: "rgb(107, 74, 11)" });
  // Other deliveries: brass wash + brass pill, white word.
  expect(await ticketBg(page, "M. Okafor")).toBe("rgb(241, 230, 200)"); // #f1e6c8
  expect(await deliveryTagStyle(page, "M. Okafor")).toEqual({ backgroundColor: "rgb(107, 74, 11)", color: "rgb(255, 255, 255)" });
  expect(await ticketBg(page, "L. Meyer")).toBe("rgb(241, 230, 200)");
  // Pickups: plain cream, no tag at all.
  expect(await ticketBg(page, "L. Chen")).toBe("rgb(231, 232, 230)"); // #e7e8e6
  await expect(page.locator("article", { hasText: "L. Chen" }).getByText("DELIVERY")).toHaveCount(0);
  expect(await ticketBg(page, "R. Thompson")).toBe("rgb(231, 232, 230)");
  // Missed delivery still says MISSED twice over (maroon time + word).
  await expect(page.locator("article", { hasText: "A. Garcia" }).getByText("MISSED")).toBeVisible();
  // Waiting tickets show pounds, not dollars, by design (§82.5).
  await expect(page.locator("article", { hasText: "L. Chen" }).getByText("110 lbs Barley")).toBeVisible();
  await expect(page.locator("article", { hasText: "L. Chen" }).getByText(/\$/)).toHaveCount(0);

  // Footer names the rush counts; no strip text leaked into it.
  await expect(page.getByText("12 orders · oldest waiting 45 min · 4 done")).toBeVisible();

  // Done column budget at rush: 3 entries + the named hidden one +
  // Today-so-far + the full 5-feed ledger, nothing clipped.
  await expect(page.getByText("4 done · $184.50 rung up")).toBeVisible();
  await expect(page.getByText(/\+1 more done/)).toBeVisible();
  for (const feed of ["Barley", "Layer Pellets", "Cracked Corn", "Sweet Feed", "Alfalfa Pellets"]) {
    await expect(page.getByLabel("Done orders").getByText(feed, { exact: true })).toBeVisible();
  }
});

test("TV arrival at rush announces in the footer: 13 orders + overflow line (Pass 69, §84)", async ({ page }) => {
  await seedState(page, [...RUSH_OPEN, ...RUSH_DONE]);
  await page.goto("http://localhost:4173/?role=tv");
  await expect(page.getByText("12 orders · oldest waiting 45 min · 4 done")).toBeVisible();

  // The 13th order arrives on the cross-tab path (storage event);
  // its ticket is hidden behind the 12-slot grid, so the footer is
  // the announcement now that the strip is gone.
  const arrival = o("ord-60", 60, "Q. New", [line(7, "Cracked Corn", 100, 0.32)], "incoming", false, 0, { acknowledged: false });
  await page.evaluate(
    ([key, state]: [string, string]) => {
      localStorage.setItem(key, state);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: state }));
    },
    [LS_KEY, stateFor([...RUSH_OPEN, arrival, ...RUSH_DONE])] as [string, string]
  );
  await expect(page.getByText("13 orders · oldest waiting 45 min · 4 done")).toBeVisible();
  await expect(page.getByText("+1 more — newest not shown, already counted in the 13 orders")).toBeVisible();
  await expect(page.locator("section article")).toHaveCount(12);
});

test("Settings: tapping the already-active role shows Tap again to confirm (Pass 69, §84)", async ({ page }) => {
  await page.goto("http://localhost:4173/?role=front&section=settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  // Front tablet is the active role on this device; the first tap
  // arms it, and the arm must be visible on the button itself.
  await page.getByRole("button", { name: "Front tablet" }).click();
  await expect(page.getByRole("button", { name: "Tap again to confirm" })).toBeVisible();
  // Second tap confirms (a no-op role change): the label goes back
  // and the saved notice appears.
  await page.getByRole("button", { name: "Tap again to confirm" }).click();
  await expect(page.getByRole("button", { name: "Front tablet" })).toBeVisible();
  await expect(page.getByText("Saved — this device is now the Front tablet.")).toBeVisible();
});
