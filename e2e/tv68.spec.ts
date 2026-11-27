// Pass 68 (§83, Westin): the three TV changes, locked in a real browser.
// - the status counts strip is REMOVED (whole row)
// - delivery orders wear the brass wash + DELIVERY tag on the ticket
// - the section is "Orders" now (footer count + overflow line)
// What is NOT duplicated here (already locked elsewhere):
// - density lock (4 columns, 250px rows, base type): TvBoard.test.tsx
//   ("DENSITY LOCK", §28) — vitest, inline styles
// - per-feed ring-up, displayLines weighed switch: lib/data.test.tsx,
//   TvBoard.test.tsx (§26/§66)
// - phone "To Pull" tab and front wording: UNCHANGED by this pass on
//   purpose (open question in §83, not a silent rename)
//
// Seed pattern (from Pass 67, §82.3): localStorage is set with
// page.evaluate + a real reload — NOT addInitScript, which re-applies
// on every navigation and would wipe the seed.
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

// The default board, spelled out so the overflow seed below stays in sync
// with lib/data.ts INITIAL_ORDERS (5 open + 2 done).
const DEFAULT_OPEN = [
  { id: "ord-16", customerNumber: 16, customerName: "Customer 16",
    lines: [line(7, "Cracked Corn", 130, 0.32), line(8, "Barley", 145, 0.28), line(9, "Layer Pellets", 125, 0.41)],
    status: "weighing", delivery: false, scheduled: false, ageMin: 6, acknowledged: true },
  { id: "ord-17", customerNumber: 17, customerName: "A. Garcia",
    lines: [line(7, "Cracked Corn", 200, 0.32)],
    status: "incoming", delivery: true, scheduled: false, ageMin: 22, acknowledged: false },
  { id: "ord-18", customerNumber: 18, customerName: "R. Thompson",
    lines: [line(10, "Sweet Feed", 150, 0.36)],
    status: "incoming", delivery: false, scheduled: false, ageMin: 3, acknowledged: false },
  { id: "ord-19", customerNumber: 19, customerName: "S. Patel",
    lines: [line(11, "Alfalfa Pellets", 260, 0.3)],
    status: "ready", delivery: false, scheduled: false, ageMin: 31, acknowledged: true },
  { id: "ord-21", customerNumber: 21, customerName: "L. Chen",
    lines: [line(8, "Barley", 110, 0.28)],
    status: "incoming", delivery: false, scheduled: false, ageMin: 14, acknowledged: false },
];
const DEFAULT_DONE = [
  { id: "ord-14", customerNumber: 14, customerName: "D. Miller",
    lines: [line(8, "Barley", 180, 0.28)],
    status: "done", delivery: false, scheduled: false, ageMin: 58, doneMinAgo: 12, acknowledged: true, netLb: 180 },
  { id: "ord-15", customerNumber: 15, customerName: "K. Brooks",
    lines: [line(9, "Layer Pellets", 90, 0.41)],
    status: "done", delivery: true, scheduled: false, ageMin: 74, doneMinAgo: 25, acknowledged: true, netLb: 90 },
];

async function seedState(page: Page, orders: unknown[]) {
  await page.goto("/?role=front");
  // Pass 68 (§83): wait for the store's first persist flush before
  // overwriting LS — the persist effect can otherwise land after the
  // evaluate and clobber the seed with defaults (same race as
  // settings67.spec.ts seedState; solo runs pass, loaded runs fail).
  await expect.poll(() => page.evaluate((key: string) => localStorage.getItem(key), LS_KEY)).not.toBeNull();
  await page.evaluate(
    ([key, state]: [string, string]) => localStorage.setItem(key, state),
    [LS_KEY, JSON.stringify({ orders, scheduled: [], settings: SETTINGS, feeds: FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] })] as [string, string]
  );
  await page.reload();
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();
}

// Computed background of a ticket article, in a real browser (the
// inline var(--color-*) resolves here, unlike jsdom).
const ticketBg = (page: Page, name: string) =>
  page.evaluate((n: string) => {
    const art = [...document.querySelectorAll("section article")].find((a) => a.textContent?.includes(n));
    return art ? getComputedStyle(art).backgroundColor : "";
  }, name);

test("TV strip is gone, footer says Orders, delivery ticket wears the brass wash + tag (Pass 68, §83)", async ({ page }) => {
  await seedState(page, [...DEFAULT_OPEN, ...DEFAULT_DONE]);
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();

  // The strip row is gone entirely — no count text survives it.
  // Anchored regexes: getByText string matching is a case-insensitive
  // SUBSTRING, so "DONE 2" would also match "done 25 min ago" in the
  // Done column. The strip's spans held exactly these strings.
  await expect(page.getByText(/^To pull 5$/)).toHaveCount(0);
  await expect(page.getByText(/^NEW 1$/)).toHaveCount(0);
  await expect(page.getByText(/^READY 1$/)).toHaveCount(0);
  await expect(page.getByText(/^MISSED 1$/)).toHaveCount(0);
  await expect(page.getByText(/^DONE 2$/)).toHaveCount(0);
  await expect(page.getByText(/^OLDEST 31 MIN$/)).toHaveCount(0);
  // The ticket facts survive: Customer 16 still says ON THE SCALE,
  // Garcia still says MISSED — the strip carried counts, not facts.
  await expect(page.getByText("ON THE SCALE")).toHaveCount(1);
  await expect(page.locator("article", { hasText: "A. Garcia" }).getByText("MISSED")).toBeVisible();

  // The footer is the one place the open count is named: "5 orders".
  await expect(page.getByText("5 orders · oldest waiting 31 min · 2 done")).toBeVisible();
  // The Done column is untouched.
  await expect(page.getByLabel("Done orders")).toBeVisible();
  await expect(page.getByLabel("Done orders").getByText("2 done", { exact: true })).toBeVisible();

  // Garcia #17 (delivery, also missed): brass wash + DELIVERY tag.
  expect(await ticketBg(page, "A. Garcia")).toBe("rgb(241, 230, 200)"); // #f1e6c8
  await expect(page.locator("article", { hasText: "A. Garcia" }).getByText("DELIVERY")).toBeVisible();
  // Chen #21 (pickup): plain cream, no tag.
  expect(await ticketBg(page, "L. Chen")).toBe("rgb(231, 232, 230)"); // #e7e8e6
  await expect(page.locator("article", { hasText: "L. Chen" }).getByText("DELIVERY")).toHaveCount(0);
  // NEXT UP (Patel, pickup): still solid maroon.
  expect(await ticketBg(page, "S. Patel")).toBe("rgb(122, 31, 43)"); // #7a1f2b
});

test("TV overflow footer counts against Orders, with no TO PULL anywhere (Pass 68, §83)", async ({ page }) => {
  const extra = Array.from({ length: 10 }, (_, i) => ({
    id: `ord-9${i}`,
    customerNumber: 90 + i,
    customerName: `T. Extra ${i}`,
    lines: [line(7, "Cracked Corn", 100 + i, 0.32)],
    status: "incoming",
    delivery: false,
    scheduled: false,
    ageMin: i + 1,
    acknowledged: false,
  }));
  await seedState(page, [...DEFAULT_OPEN, ...DEFAULT_DONE, ...extra]);
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();

  // Still 12 tickets at rush, no clear band.
  await expect(page.locator("section article")).toHaveCount(12);
  await expect(page.getByText("Board is clear beyond these orders")).toHaveCount(0);
  // Footer names the 3 hidden newest against the Orders count.
  await expect(page.getByText("15 orders · oldest waiting 31 min · 2 done")).toBeVisible();
  await expect(page.getByText("+3 more — newest not shown, already counted in the 15 orders")).toBeVisible();
  await expect(page.getByText(/to pull/i)).toHaveCount(0);
});

test("a delivery order placed on the front lands on the TV washed + tagged (Pass 68, §83)", async ({ page }) => {
  await seedState(page, [...DEFAULT_OPEN, ...DEFAULT_DONE]);
  await page.goto("/?role=front");
  await expect(page.getByRole("button", { name: "Send order" })).toBeVisible();

  // §115: no customer number to type — the delivery order takes the
  // first number of the day, and the ticket reads T. Test #1.
  // The voice typed-entry box is text input [0]; the customer-name
  // field is [1].
  await page.locator('input[type="text"]').nth(1).fill("T. Test");
  await page.locator("select.select").nth(0).selectOption("7");
  await page.locator('input[placeholder="lbs"]').nth(0).fill("100");
  // The switch input itself is visually hidden (custom switch) — a
  // check() on it hangs the full action timeout. Click the label
  // like the settings67 tests do, then assert the state.
  await page.locator("label.switch").click();
  await expect(page.locator("label.switch input[type='checkbox']")).toBeChecked();
  await page.getByRole("button", { name: "Send order" }).click();
  await expect(page.getByText(/Order sent/)).toBeVisible();

  await page.goto("/?role=tv");
  const ticket = page.locator("article", { hasText: "T. Test #1" });
  await expect(ticket).toBeVisible();
  await expect(ticket.getByText("DELIVERY")).toBeVisible();
  expect(await ticketBg(page, "T. Test #1")).toBe("rgb(241, 230, 200)"); // #f1e6c8
  // The new order is counted in the footer Orders count (5 + 1).
  await expect(page.getByText("6 orders · oldest waiting 31 min · 2 done")).toBeVisible();
});
