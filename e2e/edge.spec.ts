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
