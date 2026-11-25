import { defineConfig, devices } from "@playwright/test";

// The app is a static export (next.config.ts: output "export") — the Pi
// serves out/ with no Node server, so the suite does the same: rebuild,
// then serve out/ over plain HTTP. Run: npm run test:e2e
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run build && python3 -m http.server 3000 --directory out",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
