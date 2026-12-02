// Pass 81 (§95): locks what probe81 proved about the long-transcript
// boundary (probe group (f), 6/6; the §85.4 f3 observation).
// After a 6-exchange voice transcript the form Send order sits below
// the 820px fold (bounded by the 280px transcript cap); the page's
// normal scroll brings it into view and, with a quantity filled, the
// order sends. This test pins that behavior in-suite: the transcript
// pinning itself is already locked by the §39 transcript unit test;
// what was probe-only is the Send reachability + send after the long
// transcript.
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

test("long voice transcript: Send order reachable by scroll and the order sends (Pass 81, §95)", async ({ page }) => {
  // Standard front size: the Send Y below is geometry at 1180x820
  // (the probe measured y=1092 after the approval; the suite default
  // 1280x720 lays the page out shorter, y=775.5, so pin the size).
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  const voice = page.getByRole("heading", { name: "Talk to take an order" }).locator("xpath=ancestor::section[1]");
  const say = async (text: string) => {
    await voice.getByPlaceholder(/Type it like you would say it/).fill(text);
    await voice.getByRole("button", { name: "Send", exact: true }).click();
  };
  const approval = page.locator("div.card.mb-4");
  const fixIt = async () => approval.getByRole("button", { name: "Fix it" }).click();

  // 6 typed exchanges: feed 7 -> 16, feed 8 -> 17, customer 42 capture -> 7.
  await say("feed 7 capture");
  await expect(page.getByText("Which customer?").first()).toBeVisible();
  await say("16");
  await expect(approval.getByText("Customer 16", { exact: true })).toBeVisible();
  await fixIt();
  await say("feed 8 capture");
  await expect(page.getByText("Which customer?").first()).toBeVisible();
  await say("17");
  await expect(approval.getByText("Customer 17", { exact: true })).toBeVisible();
  await fixIt();
  await say("customer 42 capture");
  await expect(page.getByText("Which feed?").first()).toBeVisible();
  await say("7");
  await expect(approval.getByText("Customer 42", { exact: true })).toBeVisible();
  await expect(approval.getByText("Feed 7 · Cracked Corn")).toBeVisible();

  // The form Send order is below the 820px fold after the long
  // transcript — the displacement is bounded by the 280px transcript
  // cap, and the page's normal scroll reaches it.
  const formSend = page.getByRole("button", { name: "Send order", exact: true }).last();
  const yBefore = (await formSend.boundingBox())?.y ?? -1;
  expect(yBefore).toBeGreaterThan(820);
  await formSend.scrollIntoViewIfNeeded();
  const yAfter = (await formSend.boundingBox())?.y ?? -1;
  expect(yAfter).toBeGreaterThanOrEqual(0);
  expect(yAfter).toBeLessThanOrEqual(820 - 48);

  // With the quantity filled, the order sends after the long transcript.
  await approval.getByRole("button", { name: "Send order" }).click();
  // §115: a capture keeps its customer — the form shows Customer #42
  // read-only, and the first number input is the qty.
  await expect(page.getByText("Customer #42")).toBeVisible();
  await page.locator('input[type="number"]').first().fill("400");
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent.*Customer 42: Cracked Corn 400 lbs/)).toBeVisible();
});
