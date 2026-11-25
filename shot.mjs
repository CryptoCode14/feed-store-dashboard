// Screenshots at real sizes. Run from the project dir:
//   npm run build && npm start & node shot.mjs
// Serves out/ over plain HTTP like the Pi (npm start IS python3 http.server on 4173).
//
// Screenshot rule (Westin, 2026-11-24 22:38 MST): NEVER reuse a base
// filename. Every run stamps every shot with the run time, so nobody can
// ever be shown a cached old image and mistake it for the new one.
import { chromium } from "@playwright/test";

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ""); // e.g. 20261125-0541 (UTC)
const shot = (name) => `shots/${name}-${stamp}.png`;

const shots = [
  { name: "front", url: "/?role=front", w: 1180, h: 820 },
  { name: "front-weigh", url: "/?role=front&demoWeigh=16", w: 1180, h: 820 },
  { name: "tv", url: "/?role=tv", w: 1920, h: 1080 },
  { name: "phone", url: "/?role=phone", w: 390, h: 844 },
];

const browser = await chromium.launch();
for (const s of shots) {
  const page = await browser.newPage({ viewport: { width: s.w, height: s.h } });
  await page.goto(`http://localhost:4173${s.url}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot(s.name) });
  await page.close();
}
// Weigh-ins tab: demo weigh, dismiss banner, open tab (badge should clear).
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await page.goto("http://localhost:4173/?role=front&demoWeigh=16", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Dismiss notification" }).first().click();
  await page.getByRole("button", { name: "Weigh-ins" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-weighins") });
  await page.close();
}
// Settings tab: the Pass 4 panels, summary strip, and price table.
{
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await page.goto("http://localhost:4173/?role=front&section=settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("front-settings") });
  await page.close();
}
// Phone Past tab: the full done record via the bottom nav.
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto("http://localhost:4173/?role=phone", { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /Past orders/ }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("phone-past") });
  await page.close();
}
await browser.close();
console.log(`done, stamp ${stamp}`);
