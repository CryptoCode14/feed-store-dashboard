// §117.2 live proof — the clear must actually clear the TV (asked
// 2026-11-30, round-2 probe): §117.1 proved the DATABASE side (the
// clear deletes every test row), but the TV kept showing all 3 test
// tickets 60 s after the clear with NO reload, even though realtime
// DELETE events arrived and pulls finished. The merge had no drop
// path: an adopted order absent remotely was kept locally forever.
//
// Flow, four separate browser contexts (four profiles, NOT tabs):
//   B (creator front) loads the 3 test orders and one real order
//     ("DropCheck Real"); the TV adopts all 3 test tickets + the
//     real order. B waits until its own pull has seen its echo
//     (seen-remote set holds all 3 remote ids + a pull finished).
//   A (clearer front) adopts the test orders, then clears.
//   The TV must show all 3 tickets GONE within 60 s with NO reload,
//     the real order standing — that is the §117.2 fix.
//   B must NOT resurrect them: 15 s after the clear, Supabase still
//     has 0 test orders, B's board shows none, and B's outbox holds
//     no test order upsert (no heal re-enqueue).
//   C (healer front) proves the negatives: a real order is never
//     dropped by a pull, and a local-only real order whose row never
//     landed heals up instead of dropping (its order POST is blocked
//     500, it survives a reload, then lands once unblocked).
//
// Cleanup removes everything the spec creates (test rows, both real
// orders, feeds 7/8/9) and leaves the live project empty. The live
// project MUST be empty when this runs (guard below). The password
// comes from STORE_TEST_PASSWORD, never the repo.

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
const OUTBOX_KEY = "feedstore-v2-sync-outbox-v1";
const SEEN_ORDERS_KEY = "feedstore-v2-sync-seen-orders-v1";
const LS_KEY = "feedstore-v2-state-v1";
const TEST_NAMES = ["TEST - Patel", "TEST - Garcia", "TEST - Thompson"];

// §116: same forward-proxy workaround as the cross-device specs.
let forwardProxy: ChildProcess | null = null;
let forwardProxyPort = 0;

test.beforeAll(async () => {
  const script = join(__dirname, "egress-forward-proxy.mjs");
  forwardProxy = spawn("node", [script], { stdio: ["ignore", "pipe", "pipe"] });
  forwardProxyPort = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("test-clear-1172: forward proxy did not start in 10s")), 10000);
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
    throw new Error("test-clear-1172: .env.local is missing");
  }
  const env: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("test-clear-1172: .env.local must set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.");
  return { url, anonKey };
}

async function sql(ref: string, query: string): Promise<void> {
  if (!SUPABASE_PY || !ref) {
    throw new Error(
      "SUPABASE_PY and SUPABASE_PROJECT_REF must be set in the environment to run live-project SQL — never hardcode them."
    );
  }
  const file = join(tmpdir(), `test-clear-1172-${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);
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

async function createTestSession(url: string, anonKey: string) {
  const email = process.env.STORE_TEST_EMAIL;
  if (!email) {
    throw new Error(
      "STORE_TEST_EMAIL is not set — the store user's email must come from the environment, never the repo."
    );
  }
  const password = process.env.STORE_TEST_PASSWORD;
  if (!password) throw new Error("test-clear-1172: STORE_TEST_PASSWORD is not set.");
  const headers = { "Content-Type": "application/json", apikey: anonKey };
  const signin = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(10000),
  });
  if (!signin.ok) throw new Error(`test-clear-1172: sign-in failed (${signin.status}): ${await signin.text()}`);
  const body = (await signin.json()) as { access_token: string; refresh_token: string; expires_in: number; user: unknown };
  const session = {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + body.expires_in,
    expires_in: body.expires_in,
    token_type: "bearer",
    user: body.user,
  };
  return { sessionJson: JSON.stringify(session), accessToken: body.access_token };
}

async function rest(url: string, anonKey: string, token: string, path: string): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${url}${path}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function pollFor<T>(label: string, fn: () => Promise<T | null>, timeoutMs = 30000): Promise<T> {
  const start = Date.now();
  let last: T | null = null;
  while (Date.now() - start < timeoutMs) {
    last = await fn();
    if (last !== null) return last;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`test-clear-1172: timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

async function cleanupRealOrders(): Promise<void> {
  await sql(PROJECT_REF, "delete from sale_lines where sale_id in (select id from sales where customer_name in ('DropCheck Real', 'HealCheck Real'));");
  await sql(PROJECT_REF, "delete from sales where customer_name in ('DropCheck Real', 'HealCheck Real');");
  await sql(PROJECT_REF, "delete from order_lines where order_id in (select id from orders where customer_name in ('DropCheck Real', 'HealCheck Real'));");
  await sql(PROJECT_REF, "delete from orders where customer_name in ('DropCheck Real', 'HealCheck Real');");
  await sql(PROJECT_REF, "delete from customers where name in ('DropCheck Real', 'HealCheck Real');");
}

async function cleanupTestRows(): Promise<void> {
  await sql(PROJECT_REF, "delete from sale_lines where sale_id in (select id from sales where customer_number in (901,902,903));");
  await sql(PROJECT_REF, "delete from sales where customer_number in (901,902,903);");
  await sql(PROJECT_REF, "delete from weigh_in_lines where weigh_in_id in (select id from weigh_ins where customer_number in (901,902,903));");
  await sql(PROJECT_REF, "delete from weigh_ins where customer_number in (901,902,903);");
  await sql(PROJECT_REF, "delete from captures where customer_number in (901,902,903);");
  await sql(PROJECT_REF, "delete from order_lines where order_id in (select id from orders where customer_number in (901,902,903));");
  await sql(PROJECT_REF, "delete from orders where customer_number in (901,902,903);");
  await sql(PROJECT_REF, "delete from customers where customer_number in (901,902,903);");
}

async function cleanupTestFeeds(): Promise<void> {
  await sql(PROJECT_REF, "delete from feeds where feed_number in (7,8,9);");
}

async function bestEffort(label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.log(`test-clear-1172 cleanup ${label} FAILED (left for the next run's setup):`, e);
  }
}

/** Send one real order through the front UI (feed 7 must already be
 *  in the local feed list — via test load on B, via Settings on C). */
async function sendRealOrder(page: Page, name: string, lbs: string): Promise<void> {
  await page.getByRole("button", { name: "New order" }).click();
  await page.locator("label", { hasText: /^Customer name$/ }).locator("xpath=following-sibling::input").fill(name);
  await page.locator("select").nth(0).selectOption("7");
  await page.getByPlaceholder("lbs").nth(0).fill(lbs);
  await page.getByRole("button", { name: "Send order" }).click();
  await expect(page.getByText(/Order sent — Customer \d+/)).toBeVisible();
}

test("§117.2 clear drops the TV tickets with no reload, creator does not resurrect, heal still works", async ({ browser }, testInfo) => {
  testInfo.setTimeout(300000);
  const { url, anonKey } = loadEnvLocal();
  const auth = await createTestSession(url, anonKey);
  const storageKey = `sb-${PROJECT_REF}-auth-token`;

  // Guard + setup: the live project must be empty; a crashed run's
  // leftovers are removed first so they cannot poison this run.
  await bestEffort("setup-real", cleanupRealOrders);
  await bestEffort("setup-test", cleanupTestRows);
  await bestEffort("setup-feeds", cleanupTestFeeds);
  const emptyCheck = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id");
  expect(emptyCheck.status).toBe(200);
  expect(emptyCheck.json).toEqual([]);

  const creator = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const tv = await browser.newContext(contextOptions({ width: 1920, height: 1080 }));
  const clearer = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const healer = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const contexts: BrowserContext[] = [creator, tv, clearer, healer];

  for (const ctx of contexts) {
    await ctx.addInitScript(
      ([key, value]: [string, string]) => localStorage.setItem(key, value),
      [storageKey, auth.sessionJson] as [string, string]
    );
  }

  try {
    const creatorPage = await creator.newPage();
    const tvPage = await tv.newPage();
    const clearerPage = await clearer.newPage();
    const healerPage = await healer.newPage();

    // Count B's pull finishes: the resurrection guard only holds if
    // B's pull has seen its own echo before A clears.
    let creatorPullFinishes = 0;
    creatorPage.on("console", (msg) => {
      if (msg.text().includes("pull finish")) creatorPullFinishes += 1;
    });

    // 1. B loads the three test orders; they land in Supabase.
    await creatorPage.goto("/?role=front");
    await waitHydrated(creatorPage);
    await creatorPage.getByRole("button", { name: "Settings" }).click();
    await creatorPage.getByRole("button", { name: "Load test orders" }).click();
    await expect(creatorPage.getByText("3 test orders loaded.")).toBeVisible();

    const testOrderIds = await pollFor("test orders in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_number");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const rows = (res.json as { id: string; customer_number: number }[]).filter((r) =>
        [901, 902, 903].includes(r.customer_number)
      );
      return rows.length === 3 ? rows.map((r) => r.id) : null;
    });
    console.log(`[test-clear-1172] test order remote ids: ${JSON.stringify(testOrderIds)}`);

    // B must have observed them remotely first: its seen-remote set
    // holds all 3 ids AND at least one pull finished after the load.
    // Either marking path (flush 2xx or pull) populates the set; the
    // pull finish proves the echo round-tripped.
    await pollFor(
      "B saw its own echo (seen set + a pull finish)",
      async () => {
        const seen = await creatorPage.evaluate(
          (key: string) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[],
          SEEN_ORDERS_KEY
        );
        const hasAll = testOrderIds.every((id) => seen.includes(id));
        return hasAll && creatorPullFinishes >= 1 ? seen : null;
      },
      60000
    );
    console.log(`[test-clear-1172] B echo confirmed (pull finishes: ${creatorPullFinishes})`);

    // 2. One real order on B (negative (a): a pull must never drop it).
    await sendRealOrder(creatorPage, "DropCheck Real", "50");
    await pollFor("real order in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_name");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      return (res.json as { customer_name: string }[]).some((r) => r.customer_name === "DropCheck Real")
        ? res.json
        : null;
    });

    // 3. TV adopts all 3 test tickets + the real order.
    await tvPage.goto("/?role=tv");
    for (const name of TEST_NAMES) {
      await expect(tvPage.getByText(name)).toBeVisible({ timeout: 30000 });
    }
    await expect(tvPage.getByText("DropCheck Real")).toBeVisible({ timeout: 15000 });
    console.log("[test-clear-1172] TV adopted all 3 test tickets + real order");

    // 4. A adopts the test orders, then clears.
    await clearerPage.goto("/?role=front");
    await waitHydrated(clearerPage);
    await expect(clearerPage.getByText("TEST - Patel")).toBeVisible({ timeout: 30000 });
    await clearerPage.getByRole("button", { name: "Settings" }).click();
    const tClear = Date.now();
    await clearerPage.getByRole("button", { name: "Clear test orders" }).click();
    await expect(clearerPage.getByText("Test orders cleared.")).toBeVisible();
    console.log(`[test-clear-1172] clear clicked at +${Date.now() - tClear}ms (click time)`);

    // 5. THE fix: the TV drops all 3 tickets with NO reload, inside
    // 60 s, and the real order stands. LocalStorage is checked too:
    // the probe's failure was orders lingering in TV storage.
    const tGoneStart = Date.now();
    await pollFor(
      "TV tickets gone with no reload",
      async () => {
        const gone = await tvPage.evaluate(
          ([lsKey, names]: [string, string[]]) => {
            const state = JSON.parse(localStorage.getItem(lsKey) ?? "{}") as {
              orders?: { customerNumber: number }[];
            };
            const testLeft = (state.orders ?? []).filter((o) => [901, 902, 903].includes(o.customerNumber));
            return testLeft.length === 0 ? true : null;
          },
          [LS_KEY, TEST_NAMES] as [string, string[]]
        );
        if (!gone) return null;
        for (const name of TEST_NAMES) {
          if ((await tvPage.getByText(name).count()) !== 0) return null;
        }
        return (await tvPage.getByText("DropCheck Real").count()) === 1 ? true : null;
      },
      60000
    );
    const tvGoneMs = Date.now() - tClear;
    console.log(`[test-clear-1172] TV tickets GONE ${tvGoneMs}ms after clear click (no reload)`);
    expect(tvGoneMs).toBeLessThan(60000);

    // 6. B does NOT resurrect them: 15 s after the clear, Supabase
    // still has 0 test orders, B's board shows none, and B's outbox
    // holds no test order upsert (a heal would re-enqueue one).
    await tvPage.waitForTimeout(15000);
    const noTestOrders = await pollFor("still 0 test orders in Supabase 15 s after clear", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_number");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const rows = res.json as { customer_number: number }[];
      return rows.filter((r) => [901, 902, 903].includes(r.customer_number)).length === 0 ? rows : null;
    });
    expect(noTestOrders).toBeTruthy();
    for (const name of TEST_NAMES) {
      await expect(creatorPage.getByText(name)).toHaveCount(0);
    }
    await expect(creatorPage.getByText("DropCheck Real")).toBeVisible();
    const creatorOutbox = await creatorPage.evaluate((key: string) => {
      const queue = JSON.parse(localStorage.getItem(key) ?? "[]") as {
        table: string;
        op: string;
        row?: Record<string, unknown>;
        dedupeKey?: string;
      }[];
      return queue.map((e) => ({ table: e.table, op: e.op, dedupeKey: e.dedupeKey, rowId: e.row?.id }));
    }, OUTBOX_KEY);
    console.log(`[test-clear-1172] B outbox after clear: ${JSON.stringify(creatorOutbox)}`);
    expect(
      creatorOutbox.filter(
        (e) => e.table === "orders" && e.op === "upsert" && typeof e.rowId === "string" && testOrderIds.includes(e.rowId)
      )
    ).toHaveLength(0);

    // 7. Negative (b): the heal still works. C blocks its order POST
    // (a local-only real order whose row never landed), survives a
    // reload with the order intact (the startup pull must NOT drop
    // it — its mapped id was never seen), then lands once unblocked.
    await healerPage.route("**/rest/v1/orders*", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "test-clear-1172 heal probe" }) });
      } else {
        await route.continue();
      }
    });
    await healerPage.goto("/?role=front");
    await waitHydrated(healerPage);
    await healerPage.getByRole("button", { name: "Settings" }).click();
    await healerPage.getByLabel("New feed number").fill("7");
    await healerPage.getByLabel("New feed name").fill("Cracked Corn");
    await healerPage.getByLabel("New feed price per lb").fill("0.32");
    await healerPage.getByRole("button", { name: "Add feed" }).click();
    await expect(healerPage.getByText("Feed 7 · Cracked Corn")).toBeVisible();
    await sendRealOrder(healerPage, "HealCheck Real", "40");
    // It must NOT be in Supabase while blocked.
    {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_name");
      expect(res.status).toBe(200);
      expect((res.json as { customer_name: string }[]).some((r) => r.customer_name === "HealCheck Real")).toBe(false);
    }
    await healerPage.goto("/?role=front");
    await waitHydrated(healerPage);
    await expect(healerPage.getByText("HealCheck Real")).toBeVisible({ timeout: 15000 });
    console.log("[test-clear-1172] local-only real order survived a reload while blocked (not dropped)");
    await healerPage.unroute("**/rest/v1/orders*");
    await healerPage.goto("/?role=front");
    await waitHydrated(healerPage);
    await pollFor("healed real order in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_name");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      return (res.json as { customer_name: string }[]).some((r) => r.customer_name === "HealCheck Real")
        ? res.json
        : null;
    });
    console.log("[test-clear-1172] heal confirmed: local-only real order landed after unblock");
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    // Order matters (FK): real orders, then test rows, then feeds.
    // Never throws: cleanup must not mask the body error.
    await bestEffort("real-orders", cleanupRealOrders);
    await bestEffort("test-rows", cleanupTestRows);
    await bestEffort("test-feeds", cleanupTestFeeds);
  }
});
