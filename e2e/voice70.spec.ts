// Pass 70 (§85): locks what probe70 proved in a real browser, plus the
// regression for the one real defect it found.
// - Voice order -> weigh-in -> frozen rung-up dollars, end to end: the
//   typed voice path fills the form, the order lands, a real
//   receiveWeighResult flips the TV ticket to the weighed lines, the
//   phone card rings the captured $57.60, a Settings price edit to
//   $0.40 leaves the captured order frozen (no $72.00 anywhere on
//   those cards), and a NEW voice order prices at the new list.
//   (probe70 group (e), 11/11; the freeze previously lived only in
//   the probe and in store unit tests.)
// - Armed role label fits at 390px: Pass 69's "Tap again to confirm"
//   wrapped to 4 lines in the fixed 56px role button and clipped to
//   "again / to" at phone width (probe70b photo). The label is now
//   "Tap again"; this asserts the label span sits entirely inside
//   the button box at 390 — the old label fails this assertion
//   (span ~80px tall in a 56px button).
import { test, expect, type Page } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

const LS_KEY = "feedstore-v2-state-v1";

// Real weigh capture through the live store (§50.5 fiber finder): walk
// the React fiber tree to the StoreProvider's context value. The useMemo
// hook holds [value, deps] — check v[0]. A real function, never a string.
function driveWeigh([customerNumber, lines]: [number, { feedNumber: number; fullWeightLb: number; netLb: number }[]]) {
  const fiberKey = (el: Element) => Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  const startEl = document.getElementById("__next") || document.body;
  const key = fiberKey(startEl);
  const root = (key ? (startEl as unknown as Record<string, unknown>)[key] : null) as Record<string, unknown> | null;
  if (!root) return "no-fiber";
  const stack: Record<string, unknown>[] = [root];
  const seen = new Set<Record<string, unknown>>();
  while (stack.length) {
    const f = stack.pop()!;
    if (!f || seen.has(f)) continue;
    seen.add(f);
    let h = f.memoizedState as { memoizedState: unknown; next: unknown } | null;
    // §116.14: local copy of the seed.ts walker (see e2e/seed.ts) — the
    // Store-value useMemo is at hook index 44 (54 hooks on the
    // provider), past the old guard of 40. Same 80 as the seed copy.
    let guard = 0;
    while (h && guard++ < 80) {
      const v = h.memoizedState;
      const val = Array.isArray(v) ? v[0] : v;
      if (val && typeof val === "object" && "addOrder" in val && "receiveWeighResult" in val) {
        (val as { receiveWeighResult: (n: number, l: unknown[]) => void }).receiveWeighResult(customerNumber, lines);
        return "ok";
      }
      h = h.next as { memoizedState: unknown; next: unknown } | null;
    }
    if (f.child) stack.push(f.child as Record<string, unknown>);
    if (f.sibling) stack.push(f.sibling as Record<string, unknown>);
  }
  return "store-not-found";
}

test("voice order -> weigh-in -> frozen dollars, new order at the new price (Pass 70, §85)", async ({ page }) => {
  // 200 lbs Cracked Corn ordered ($64.00), weighed 180 lbs ($57.60),
  // Corn re-priced 0.32 -> 0.40: the captured order stays $57.60,
  // a new 100 lb voice order prices $40.00. Same-context TV + phone.
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 42 feed 7 200 pounds capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await approval.getByRole("button", { name: "Send order" }).click();
  // §115: a capture keeps its customer — the form shows Customer #42
  // read-only, and the first number input is the qty (200 lbs).
  await expect(page.getByText("Customer #42")).toBeVisible();
  await expect(page.locator('input[type="number"]').first()).toHaveValue("200");
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 42/)).toBeVisible();

  const drove = await page.evaluate(driveWeigh, [42, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }]] as never);
  expect(drove).toBe("ok");
  await expect(page.getByText("$57.60").first()).toBeVisible();

  const tvPage = await page.context().newPage();
  await tvPage.setViewportSize({ width: 1920, height: 1080 });
  await tvPage.goto("/?role=tv");
  await tvPage.waitForTimeout(600);
  const art42 = tvPage.locator("article", { hasText: "Customer 42" });
  await expect(art42.getByText("180 lbs Cracked Corn")).toBeVisible();
  await expect(art42.getByText("200 lbs")).toHaveCount(0);
  await expect(art42.getByText("$64.00")).toHaveCount(0);

  const phonePage = await page.context().newPage();
  await phonePage.setViewportSize({ width: 390, height: 844 });
  await phonePage.goto("/?role=phone");
  await phonePage.waitForTimeout(600);
  const ph42 = phonePage.locator("article", { hasText: "Customer 42" });
  await expect(ph42.getByText("180 lbs Cracked Corn · $57.60")).toBeVisible();
  await expect(ph42.getByText("$64.00")).toHaveCount(0);

  // Price edit 0.32 -> 0.40 commits on Enter/blur (§52).
  const setPage = await page.context().newPage();
  await setPage.setViewportSize({ width: 1180, height: 820 });
  await setPage.goto("/?role=front&section=settings");
  await setPage.waitForTimeout(500);
  const priceInput = setPage.getByLabel("Price per lb for Feed 7 Cracked Corn");
  await priceInput.fill("0.40");
  await priceInput.press("Enter");
  await expect.poll(() => setPage.evaluate((key: string) => {
    const s = JSON.parse(localStorage.getItem(key)!);
    return s.feeds.find((f: { feedNumber: number }) => f.feedNumber === 7).pricePerLb;
  }, LS_KEY)).toBe(0.4);

  await phonePage.reload();
  await phonePage.waitForTimeout(600);
  const ph42b = phonePage.locator("article", { hasText: "Customer 42" });
  await expect(ph42b.getByText("180 lbs Cracked Corn · $57.60")).toBeVisible();
  await expect(ph42b.getByText("$72.00")).toHaveCount(0);
  await expect(tvPage.getByText("$72.00")).toHaveCount(0);

  // A NEW voice order prices at the new list: 100 lbs Corn = $40.00.
  await page.goto("/?role=front");
  await page.getByPlaceholder(/Type it like you would say it/).fill("customer 45 feed 7 100 pounds capture");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await approval.getByRole("button", { name: "Send order" }).click();
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 45/)).toBeVisible();
  await phonePage.reload();
  await phonePage.waitForTimeout(600);
  await expect(phonePage.locator("article", { hasText: "Customer 45" }).getByText("100 lbs Cracked Corn · $40.00")).toBeVisible();
  await expect(phonePage.locator("article", { hasText: "Customer 42" }).getByText("180 lbs Cracked Corn · $57.60")).toBeVisible();
});

test("armed role label fits inside its button at 390px (Pass 70, §85)", async ({ page }) => {
  // The Pass 69 label "Tap again to confirm" wrapped to 4 lines in the
  // fixed 56px role button at phone width and clipped to "again / to"
  // (probe70b photo). "Tap again" must sit entirely inside the button:
  // the label span's box inside the button's box, top and bottom.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?role=front&section=settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Front tablet" }).click();
  const btn = page.getByRole("button", { name: "Tap again" });
  await expect(btn).toBeVisible();
  const fits = await btn.evaluate((el) => {
    const span = el.querySelector("span");
    if (!span) return false;
    const b = el.getBoundingClientRect();
    const s = span.getBoundingClientRect();
    return s.top >= b.top - 1 && s.bottom <= b.bottom + 1 && s.left >= b.left - 1 && s.right <= b.right + 1;
  });
  expect(fits).toBe(true);
  // Second tap still confirms the no-op role change + saved notice.
  await btn.click();
  await expect(page.getByRole("button", { name: "Front tablet" })).toBeVisible();
  await expect(page.getByText("Saved — this device is now the Front tablet.")).toBeVisible();
});
