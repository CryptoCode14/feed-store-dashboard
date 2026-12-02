// §116.14 shared store login, locked against the REAL Supabase project.
// The sign-in screen is the gate: with a backend configured and no
// session, every view (TV, front, phone) shows it instead of the board;
// a wrong password errors and stays signed out; signing in with the
// ONE store user loads the board and sync engages; signing out from
// Settings returns to the sign-in screen without wiping local data.
//
// The store user's password comes from the environment
// (STORE_TEST_PASSWORD) — never from the repo, never printed. No test
// user is ever created: public signup is DISABLED on the live project,
// so a signup attempt here would (correctly) fail.
//
// Live-data discipline (shared with cross-device-sync.spec.ts): only
// the last test writes rows, under a distinctive feed (77) and
// customer name ("Auth Test"), cleaned up by name lookup in finally.
// The project-empty wait at its start tolerates the OTHER live spec's
// transient rows (they clean up in finally); real data would survive
// the wait and still fail loudly. Never falls back to a mock.

import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitHydrated } from "./seed";

const execFileAsync = promisify(execFile);
const SUPABASE_PY = process.env.SUPABASE_PY ?? "";
// Path to a Supabase SQL helper script — set SUPABASE_PY in the environment.
// These live-project specs never fall back to a mock or a hardcoded path.
const PROJECT_REF = process.env.SUPABASE_PROJECT_REF ?? "";
// Your Supabase project ref — set SUPABASE_PROJECT_REF in the environment.
const STORE_EMAIL = process.env.STORE_TEST_EMAIL ?? "";
// The one store user — set STORE_TEST_EMAIL in the environment, never commit it.
const LS_KEY = "feedstore-v2-state-v1";

// Same VM egress workaround as cross-device-sync.spec.ts (§116.13):
// the browser's Supabase traffic runs through a localhost forward
// proxy. Transport only; the browser still talks to the REAL project.
let forwardProxy: ChildProcess | null = null;
let forwardProxyPort = 0;

test.beforeAll(async () => {
  const script = join(__dirname, "egress-forward-proxy.mjs");
  forwardProxy = spawn("node", [script], { stdio: ["ignore", "pipe", "pipe"] });
  forwardProxyPort = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("auth: forward proxy did not start in 10s")), 10000);
    forwardProxy!.stdout!.on("data", (chunk: Buffer) => {
      const m = chunk.toString().match(/LISTENING (\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    forwardProxy!.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
});

test.afterAll(async () => {
  forwardProxy?.kill();
  forwardProxy = null;
});

function contextOptions(viewport: { width: number; height: number }) {
  return {
    viewport,
    proxy: { server: `http://127.0.0.1:${forwardProxyPort}`, bypass: "localhost,127.0.0.1" },
    ignoreHTTPSErrors: true,
  };
}

function loadEnvLocal(): { url: string; anonKey: string } {
  let raw: string;
  try {
    raw = readFileSync(join(process.cwd(), ".env.local"), "utf8");
  } catch {
    throw new Error("auth: .env.local is missing — the live project URL + anon key are required.");
  }
  const env: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("auth: .env.local must set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.");
  }
  return { url, anonKey };
}

function storePassword(): string {
  const pw = process.env.STORE_TEST_PASSWORD;
  if (!pw) {
    throw new Error(
      "auth: STORE_TEST_PASSWORD is not set — the store user's password must come from the environment, never the repo."
    );
  }
  return pw;
}

async function sql(ref: string, query: string): Promise<void> {
  if (!SUPABASE_PY || !ref) {
    throw new Error(
      "SUPABASE_PY and SUPABASE_PROJECT_REF must be set in the environment to run live-project SQL — never hardcode them."
    );
  }
  const file = join(tmpdir(), `auth-spec-${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);
  writeFileSync(file, query);
  try {
    await execFileAsync("python3", [SUPABASE_PY, "query", ref, file]);
  } finally {
    try {
      unlinkSync(file);
    } catch {
      /* best-effort cleanup */
    }
  }
}

async function rest(
  url: string,
  anonKey: string,
  token: string,
  path: string
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${url}${path}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function pollFor<T>(label: string, fn: () => Promise<T | null>, timeoutMs = 20000): Promise<T> {
  const start = Date.now();
  let last: T | null = null;
  while (Date.now() - start < timeoutMs) {
    last = await fn();
    if (last !== null) return last;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`auth: timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

/** Sign in through the real UI: fill the sign-in screen, submit, and
 * wait for the board for this role. */
async function signInViaUi(page: Page, role: "tv" | "front" | "phone", password: string): Promise<void> {
  if (!STORE_EMAIL) {
    throw new Error(
      "auth: STORE_TEST_EMAIL is not set — the store user's email must come from the environment, never the repo."
    );
  }
  await page.goto(`/?role=${role}`);
  await expect(page.getByRole("heading", { name: "Sign in to the order board" })).toBeVisible({
    timeout: 15000,
  });
  await page.getByTestId("signin-email").fill(STORE_EMAIL);
  await page.getByTestId("signin-password").fill(password);
  await page.getByTestId("signin-submit").click();
  if (role === "front") {
    await expect(page.getByRole("button", { name: "New order" })).toBeVisible({ timeout: 15000 });
  } else if (role === "tv") {
    await expect(page.locator('[aria-label="Done orders"]')).toBeVisible({ timeout: 15000 });
  } else {
    await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible({ timeout: 15000 });
  }
  await expect(page.getByTestId("signin-email")).toHaveCount(0);
}

test.describe.configure({ mode: "serial" });

test("signed-out shows the sign-in screen on TV, front, and phone (§116.14)", async ({ browser }) => {
  loadEnvLocal();
  const tv = await browser.newContext(contextOptions({ width: 1920, height: 1080 }));
  const front = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const phone = await browser.newContext(contextOptions({ width: 390, height: 844 }));
  try {
    for (const [ctx, role] of [
      [tv, "tv"],
      [front, "front"],
      [phone, "phone"],
    ] as const) {
      const page = await ctx.newPage();
      await page.goto(`/?role=${role}`);
      await expect(page.getByRole("heading", { name: "Sign in to the order board" })).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByTestId("signin-submit")).toBeVisible();
      // The board itself must not be behind the gate.
      await expect(page.getByTestId("signin-email")).toBeVisible();
      await page.close();
    }
  } finally {
    await tv.close().catch(() => undefined);
    await front.close().catch(() => undefined);
    await phone.close().catch(() => undefined);
  }
});

test("wrong password shows an error and stays signed out (§116.14)", async ({ browser }) => {
  loadEnvLocal();
  const front = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  try {
    const page = await front.newPage();
    await page.goto("/?role=front");
    await expect(page.getByRole("heading", { name: "Sign in to the order board" })).toBeVisible({
      timeout: 15000,
    });
    await page.getByTestId("signin-email").fill(STORE_EMAIL);
    await page.getByTestId("signin-password").fill("DefinitelyNotThePassword1!");
    await page.getByTestId("signin-submit").click();
    await expect(page.getByTestId("signin-error")).toContainText("Wrong email or password", {
      timeout: 15000,
    });
    // Still on the sign-in screen: no board behind the error.
    await expect(page.getByRole("heading", { name: "Sign in to the order board" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New order" })).toHaveCount(0);
  } finally {
    await front.close().catch(() => undefined);
  }
});

test("sign-in loads the board, sync engages, sign-out keeps local data (§116.14)", async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(180000);
  const { url, anonKey } = loadEnvLocal();
  const password = storePassword();
  // A read-only session for the REST polls: password grant, no signup.
  const signin = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify({ email: STORE_EMAIL, password }),
  });
  if (!signin.ok) {
    throw new Error(`auth: store-user sign-in failed (${signin.status}) — cannot run the live test`);
  }
  const accessToken = ((await signin.json()) as { access_token: string }).access_token;

  // Wait for an empty project (the other live spec's transient rows
  // clean up in finally; real data survives the wait and fails here).
  await pollFor(
    "empty project",
    async () => {
      const res = await rest(url, anonKey, accessToken, "/rest/v1/orders?select=id");
      if (res.status !== 200) throw new Error(`auth: live project unreachable (orders read ${res.status})`);
      return Array.isArray(res.json) && res.json.length === 0 ? true : null;
    },
    120000
  );

  const front = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const tv = await browser.newContext(contextOptions({ width: 1920, height: 1080 }));
  const contexts: BrowserContext[] = [front, tv];
  let customerNumber = -1;
  try {
    const frontPage = await front.newPage();
    const tvPage = await tv.newPage();

    // Both views sign in through the UI with the store user.
    await signInViaUi(frontPage, "front", password);
    await signInViaUi(tvPage, "tv", password);

    // Front: add feed 77 through the real Settings UI, then send a
    // real order. Feed 77 (not 7) so this spec's rows can never
    // collide with the cross-device spec's feed 7.
    await frontPage.getByRole("button", { name: "Settings" }).click();
    await frontPage.getByLabel("Feed number").fill("77");
    await frontPage.getByLabel("Feed name").fill("Cracked Corn");
    await frontPage.getByLabel("Price per lb").fill("0.32");
    await frontPage.getByRole("button", { name: "Add feed" }).click();
    await expect(frontPage.getByText("Feed 77 · Cracked Corn")).toBeVisible();
    await pollFor("feed 77 in Supabase", async () => {
      const res = await rest(url, anonKey, accessToken, "/rest/v1/feeds?feed_number=eq.77&select=feed_number");
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1 ? res.json : null;
    });

    await frontPage.getByRole("button", { name: "New order" }).click();
    await frontPage
      .locator("label", { hasText: /^Customer name$/ })
      .locator("xpath=following-sibling::input")
      .fill("Auth Test");
    await frontPage.locator("select").first().selectOption("77");
    await frontPage.getByPlaceholder("lbs").fill("130");
    await frontPage.getByRole("button", { name: "Send order" }).click();
    await expect(frontPage.getByText(/Order sent — Customer \d+/)).toBeVisible();
    const sentText = (await frontPage.getByText(/Order sent — Customer \d+/).textContent()) ?? "";
    customerNumber = Number(sentText.match(/Customer (\d+)/)?.[1]);
    expect(customerNumber).toBeGreaterThan(0);

    // The order row must land in Supabase, and the TV — signed in
    // through the UI, fresh profile — must show it: sync engaged.
    await pollFor("order row in Supabase", async () => {
      const res = await rest(
        url,
        anonKey,
        accessToken,
        `/rest/v1/orders?customer_number=eq.${customerNumber}&select=id,status`
      );
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1 ? res.json : null;
    });
    await expect(tvPage.getByText("Auth Test")).toBeVisible({ timeout: 15000 });
    // The order row and its lines flush separately (row first, then
    // line inserts), so the ticket can show the name a beat before the
    // lines land — same 15 s budget as the name.
    await expect(tvPage.getByText("130 lbs")).toBeVisible({ timeout: 15000 });

    // Sign out from Settings (two taps): the sign-in screen returns…
    await frontPage.getByRole("button", { name: "Settings" }).click();
    await frontPage.getByTestId("signout-button").click();
    await frontPage.getByTestId("signout-button").click();
    await expect(frontPage.getByRole("heading", { name: "Sign in to the order board" })).toBeVisible({
      timeout: 15000,
    });
    // …and the board's local data is still there, not wiped.
    const localState = await frontPage.evaluate((key) => localStorage.getItem(key), LS_KEY);
    expect(localState ?? "").toContain("Auth Test");
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    try {
      if (customerNumber > 0) {
        await sql(PROJECT_REF, `delete from sale_lines where sale_id in (select id from sales where customer_number = ${customerNumber});`);
        await sql(PROJECT_REF, `delete from sales where customer_number = ${customerNumber};`);
        await sql(PROJECT_REF, `delete from weigh_in_lines where weigh_in_id in (select id from weigh_ins where customer_number = ${customerNumber});`);
        await sql(PROJECT_REF, `delete from weigh_ins where customer_number = ${customerNumber};`);
        await sql(PROJECT_REF, `delete from captures where customer_number = ${customerNumber};`);
        await sql(PROJECT_REF, `delete from order_lines where order_id in (select id from orders where customer_number = ${customerNumber});`);
        await sql(PROJECT_REF, `delete from orders where customer_number = ${customerNumber};`);
        await sql(PROJECT_REF, `delete from customers where customer_number = ${customerNumber};`);
      }
      await sql(PROJECT_REF, `delete from feeds where feed_number = 77;`);
    } catch (err) {
      console.log(`auth cleanup FAILED (test rows may linger): ${String(err)}`);
      throw err;
    }
  }
});
