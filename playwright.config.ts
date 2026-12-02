import { defineConfig, devices } from "@playwright/test";

// The app is a static export (next.config.ts: output "export") — the Pi
// serves out/ with no Node server, so the suite does the same: rebuild,
// then serve out/ over plain HTTP. Run: npm run test:e2e
// Port 4173, not 3000 (§114.7): a third of the specs hardcode
// http://localhost:4173 (the manual `npm start` server), and the rest
// navigate with relative URLs to this baseURL — localStorage is
// origin-scoped, so two ports meant two origins and the seeded state
// written on one was invisible on the other. One server on :4173
// covers both, and Playwright starts it itself: no manual server is
// needed before a run. `npm start` still serves the same port by hand.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run build && python3 -m http.server 4173 --directory out",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
