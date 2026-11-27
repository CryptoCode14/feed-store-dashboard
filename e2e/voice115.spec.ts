// §115: customer numbers are auto-assigned, the TV Done column drops
// its money total, and talk-to-text runs on the device itself.
// - The front form shows the next number read-only (Customer #1),
//   assigns 1 then 2 at Send, and a refused send burns no number.
// - The voice panel never shows a connection banner: when this browser
//   exposes Web Speech the mic button renders; when it does not, one
//   plain line says talk is unavailable and the typed path is the
//   whole entry. Headless Chromium reports whatever it reports, so
//   the mic/fallback assertions read support from the page instead
//   of assuming either state. No mic test is claimed headless: the
//   mic only has to render, never to transcribe.
// - The TV Done column's Today-so-far line is the count only; the
//   phone Past tab keeps its dollars total.
import { test, expect } from "@playwright/test";
import { seedState } from "./seed";
import { fixtureState } from "../tests/fixtures";

const voiceSupported = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      Boolean(
        window.SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
      )
  );

test("front form shows the next number read-only and auto-assigns 1, then 2 (§115)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  // First customer of the day, read-only; nothing to type a number into.
  await expect(page.getByText("Customer #1")).toBeVisible();
  await expect(page.locator('input[type="number"]')).toHaveCount(1);

  // A refused send burns no number: the next number stays 1.
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText("Add at least one feed with a weight.")).toBeVisible();
  await expect(page.getByText("Customer #1")).toBeVisible();

  const sendLine = async () => {
    await page.locator("select.select").first().selectOption("7");
    await page.locator('input[placeholder="lbs"]').first().fill("130");
    await page.getByRole("button", { name: "Send order", exact: true }).click();
  };
  await sendLine();
  await expect(page.getByText(/Order sent — Customer 1: Cracked Corn 130 lbs/)).toBeVisible();
  // The form already shows the next number for the next customer.
  await expect(page.getByText("Customer #2")).toBeVisible();
  await sendLine();
  await expect(page.getByText(/Order sent — Customer 2: Cracked Corn 130 lbs/)).toBeVisible();
  await expect(page.getByText("Customer #3")).toBeVisible();
});

test("a voice order ignores the spoken number; a weigh capture keeps it (§115)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  const voice = page.getByRole("heading", { name: "Talk to take an order" }).locator("xpath=ancestor::section[1]");
  const say = async (text: string) => {
    await voice.getByPlaceholder(/Type it like you would say it/).fill(text);
    await voice.getByRole("button", { name: "Send", exact: true }).click();
  };
  const approval = page.locator("div.card.mb-4");
  await say("customer 16 feed 7 400 pounds");
  // Order: the approval shows the next auto number, not the spoken 16.
  await expect(approval.getByText("Customer 1", { exact: true })).toBeVisible();
  await approval.getByRole("button", { name: "Send order" }).click();
  await expect(page.getByText("Customer #1")).toBeVisible();
  await page.getByRole("button", { name: "Send order", exact: true }).click();
  await expect(page.getByText(/Order sent — Customer 1: Cracked Corn 400 lbs/)).toBeVisible();
  // §115.8: the "Filled in" card's 4s auto-clear used to wipe the
  // "Order sent" confirmation when the clerk sent inside 4 seconds.
  // It still shows after the window passes.
  await page.waitForTimeout(4500);
  await expect(page.getByText(/Order sent — Customer 1: Cracked Corn 400 lbs/)).toBeVisible();
  // Capture: the spoken number addresses an existing customer, so it stays.
  await say("customer 16 feed 7 tare");
  await expect(approval.getByText("Customer 16", { exact: true })).toBeVisible();
  await expect(approval.getByText("Tare", { exact: true })).toBeVisible();
  await approval.getByRole("button", { name: "Send order" }).click();
  await expect(page.getByText("Customer #16")).toBeVisible();
});

test("voice panel: mic when this browser talks, one plain line when it does not (§115)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  const supported = await voiceSupported(page);
  const voice = page.getByRole("heading", { name: "Talk to take an order" }).locator("xpath=ancestor::section[1]");
  if (supported) {
    await expect(voice.getByText("Voice listening is on this device.")).toBeVisible();
    // The mic button renders (round 72px button); no fallback line.
    await expect(voice.locator("button.listening-ring, button:has(svg.lucide-mic)").first()).toBeVisible();
    await expect(voice.getByText("Talk is not available in this browser.")).toHaveCount(0);
  } else {
    await expect(
      voice.getByText("Talk is not available in this browser. Type the order below and it works the same way.")
    ).toBeVisible();
    // No mic button at all when talk is unavailable.
    await expect(voice.locator("button.listening-ring, button:has(svg.lucide-mic)").first()).toHaveCount(0);
  }
  // Either way: no connection banner, anywhere on the page.
  await expect(page.getByText(/not connected/i)).toHaveCount(0);
  await expect(page.getByText(/disconnected/i)).toHaveCount(0);
  await expect(page.getByText(/voice service/i)).toHaveCount(0);
  // And the typed path still works end to end.
  await voice.getByPlaceholder(/Type it like you would say it/).fill("customer 16 feed 7 100 pounds");
  await voice.getByRole("button", { name: "Send", exact: true }).click();
  const approval = page.locator("div.card.mb-4");
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
});

test("TV Done column shows the count only; phone Past keeps its dollars (§115)", async ({ page }) => {
  await seedState(page, fixtureState());
  await page.goto("/?role=tv");
  await expect(page.getByText("ORDERS TODAY")).toBeVisible();
  const doneCol = page.getByLabel("Done orders");
  await expect(doneCol.getByText("2 done", { exact: true })).toBeVisible();
  // No dollars on the Today-so-far line: the count stands alone.
  await expect(doneCol).not.toContainText("2 done · $");
  // The money is still there where it belongs: every done entry and
  // the Today-by-feed ledger (Miller, done 12 min ago, $50.40).
  await expect(doneCol.getByText("done 12 min ago · $50.40")).toBeVisible();
  await expect(doneCol.getByText("180 lbs · $50.40")).toBeVisible();
  // The phone Past tab keeps its own dollars total.
  await page.goto("/?role=phone");
  await page.getByRole("button", { name: /Past orders/ }).click();
  await expect(page.getByText("2 done · $87.30 rung up")).toBeVisible();
});

test("a voice order with no customer never asks for one; a capture still does (§115.8)", async ({ page }) => {
  await seedState(page, fixtureState({ orders: [], scheduled: [] }));
  await page.goto("/?role=front");
  await expect(page.getByRole("heading", { name: "Talk to take an order" })).toBeVisible();
  const voice = page.getByRole("heading", { name: "Talk to take an order" }).locator("xpath=ancestor::section[1]");
  const say = async (text: string) => {
    await voice.getByPlaceholder(/Type it like you would say it/).fill(text);
    await voice.getByRole("button", { name: "Send", exact: true }).click();
  };
  const approval = page.locator("div.card.mb-4");
  // Order with no customer at all: approves at once, no question.
  await say("200 pounds of cracked corn");
  await expect(approval.getByText("Customer 1", { exact: true })).toBeVisible();
  await expect(approval.getByText("Order", { exact: true })).toBeVisible();
  await expect(page.getByText("Which customer?", { exact: true })).toHaveCount(0);
  await approval.getByRole("button", { name: "Fix it" }).click();
  // Capture with no customer: the customer IS the question, because
  // a capture addresses an existing customer.
  await say("feed 7 capture");
  await expect(page.getByText("Which customer?", { exact: true })).toBeVisible();
  await say("16");
  await expect(approval.getByText("Customer 16", { exact: true })).toBeVisible();
  await expect(approval.getByText("Full Weight", { exact: true })).toBeVisible();
});
