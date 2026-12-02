// §117.1 live proof — the store owner's test clear (asked 2026-11-29 ~19:38 MST):
// one Settings action ("Clear test orders") must remove EVERYTHING
// test from Supabase — test orders + lines, customers 901-903, test
// feeds 7/8/9 (even untracked), test captures, test weigh-ins +
// weigh_in_lines, test sales + sale_lines — and it must work even
// when the outbox is stuck behind a poisoned head, because the clear
// goes DIRECT (not through the outbox).
//
// Flow: load the three test orders (they sync in, feeds-first),
// create one real-looking order ("ClearCheck Real", the analog of
// the store owner's random order — it must SURVIVE the clear), weigh 903 so
// there is a real remote weigh-in + a second capture, poison the
// queue (POST /rest/v1/order_lines -> 500, then mark 901 done so a
// line upsert sticks at the head), then clear and prove the database
// has zero test rows in every table while the real order stands — on
// a fresh TV profile too. Cleanup removes the spec's own real order
// and the test feeds, leaving the project with zero test rows, the
// end state the store owner asked for.
//
// The live project MUST NOT lose anything else: the spec only ever
// deletes rows keyed to test customers 901-903 / "ClearCheck Real" /
// feeds 7/8/9 (test values). No user is ever created; the password
// comes from STORE_TEST_PASSWORD, never the repo.

import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { weighIn, waitHydrated } from "./seed";

const execFileAsync = promisify(execFile);
const SUPABASE_PY = process.env.SUPABASE_PY ?? "";
// Path to a Supabase SQL helper script — set SUPABASE_PY in the environment.
// These live-project specs never fall back to a mock or a hardcoded path.
const PROJECT_REF = process.env.SUPABASE_PROJECT_REF ?? "";
// Your Supabase project ref — set SUPABASE_PROJECT_REF in the environment.
const OUTBOX_KEY = "feedstore-v2-sync-outbox-v1";

// §116: same forward-proxy workaround as the cross-device specs.
let forwardProxy: ChildProcess | null = null;
let forwardProxyPort = 0;

test.beforeAll(async () => {
  const script = join(__dirname, "egress-forward-proxy.mjs");
  forwardProxy = spawn("node", [script], { stdio: ["ignore", "pipe", "pipe"] });
  forwardProxyPort = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("test-clear: forward proxy did not start in 10s")), 10000);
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
    throw new Error("test-clear: .env.local is missing");
  }
  const env: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("test-clear: .env.local must set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.");
  return { url, anonKey };
}

async function sql(ref: string, query: string): Promise<void> {
  if (!SUPABASE_PY || !ref) {
    throw new Error(
      "SUPABASE_PY and SUPABASE_PROJECT_REF must be set in the environment to run live-project SQL — never hardcode them."
    );
  }
  const file = join(tmpdir(), `test-clear-${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);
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
  if (!password) throw new Error("test-clear: STORE_TEST_PASSWORD is not set.");
  const headers = { "Content-Type": "application/json", apikey: anonKey };
  const signin = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(10000),
  });
  if (!signin.ok) throw new Error(`test-clear: sign-in failed (${signin.status}): ${await signin.text()}`);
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
    // A stalled request must fail fast: an unbounded fetch inside
    // pollFor hangs the whole test to its timeout with no error.
    signal: AbortSignal.timeout(10000),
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
  throw new Error(`test-clear: timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

/** Mark one order done through the live store (§50.5 fiber finder,
 *  same pattern as seed.ts driveWeigh): the front counter has no
 *  Mark done button (that lives on the phone), and the phone list can
 *  hold several same-named test cards, so the UI cannot target
 *  test-901 precisely. The store call is the exact path the phone
 *  button takes (setStatus -> enqueue + sale + flush). */
export function driveMarkDone(orderId: string) {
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
    let guard = 0;
    while (h && guard++ < 80) {
      const v = h.memoizedState;
      const val = Array.isArray(v) ? v[0] : v;
      if (val && typeof val === "object" && "addOrder" in val && "receiveWeighResult" in val) {
        (val as { setStatus: (id: string, status: string) => void }).setStatus(orderId, "done");
        return "ok";
      }
      h = h.next as { memoizedState: unknown; next: unknown } | null;
    }
    if (f.child) stack.push(f.child as Record<string, unknown>);
    if (f.sibling) stack.push(f.sibling as Record<string, unknown>);
  }
  return "store-not-found";
}

async function markDoneViaStore(page: Page, orderId: string): Promise<void> {
  const drove = await page.evaluate(driveMarkDone, orderId);
  expect(drove).toBe("ok");
}
async function cleanupRealOrder(): Promise<void> {
  await sql(PROJECT_REF, "delete from sale_lines where sale_id in (select id from sales where customer_name = 'ClearCheck Real');");
  await sql(PROJECT_REF, "delete from sales where customer_name = 'ClearCheck Real';");
  await sql(PROJECT_REF, "delete from order_lines where order_id in (select id from orders where customer_name = 'ClearCheck Real');");
  await sql(PROJECT_REF, "delete from orders where customer_name = 'ClearCheck Real';");
  await sql(PROJECT_REF, "delete from customers where name = 'ClearCheck Real';");
}

async function cleanupTestFeeds(): Promise<void> {
  await sql(PROJECT_REF, "delete from feeds where feed_number in (7,8,9);");
}

/** Everything this spec's load created, so a failed run cannot poison
 *  the next one. Feeds go last: their rows are FK-referenced by the
 *  test lines until those are gone. */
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

/** Best-effort cleanup that never throws: a cleanup failure must
 *  never mask the test body's own error (that masking cost a whole
 *  run's diagnosis once already). */
async function bestEffort(label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.log(`test-clear cleanup ${label} FAILED (left for the next run's setup):`, e);
  }
}

test("§117.1 test clear: poisoned queue, one clear, zero test rows left and the real order stands", async ({ browser }, testInfo) => {
  testInfo.setTimeout(240000);
  const { url, anonKey } = loadEnvLocal();
  const auth = await createTestSession(url, anonKey);
  const storageKey = `sb-${PROJECT_REF}-auth-token`;

  await cleanupRealOrder();

  // A stranded test order in the store owner's exact shape (2026-11-29): an
  // order row with NO lines, created by another device, whose remote
  // uuid this profile never saw. The clear must still find and delete
  // it (by customer number, not by id map). Seeded here because the
  // earlier runs' cleanups already removed the original.
  await sql(
    PROJECT_REF,
    "insert into orders (id, customer_number, customer_name, customer_phone, customer_address, status, delivery, scheduled, show_at, acknowledged, created_at, done_at, updated_at) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 901, 'TEST - Patel', '', '', 'incoming', false, false, null, true, now(), null, now());"
  );

  const front = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const tv = await browser.newContext(contextOptions({ width: 1920, height: 1080 }));
  const contexts = [front, tv];

  for (const ctx of contexts) {
    await ctx.addInitScript(
      ([key, value]: [string, string]) => localStorage.setItem(key, value),
      [storageKey, auth.sessionJson] as [string, string]
    );
  }

  try {
    const frontPage = await front.newPage();
    const tvPage = await tv.newPage();
    // Forward the front's warnings/errors AND logs: the clear reports
    // its remote result to the page console.
    frontPage.on("console", (msg) => {
      if (msg.type() === "warning" || msg.type() === "error" || msg.text().includes("clearTestOrders")) {
        console.log(`[front-console:${msg.type()}] ${msg.text()}`);
      }
    });

    await frontPage.goto("/?role=front");
    await waitHydrated(frontPage);

    // 1. Create goes in: load the three test orders, prove they sync.
    await frontPage.getByRole("button", { name: "Settings" }).click();
    await frontPage.getByRole("button", { name: "Load test orders" }).click();
    await expect(frontPage.getByText("3 test orders loaded.")).toBeVisible();

    const testOrderIds = await pollFor("test orders in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_number,customer_name");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const rows = (res.json as { id: string; customer_number: number }[]).filter((r) =>
        [901, 902, 903].includes(r.customer_number)
      );
      // Four, not three: the seeded stranded 901 plus the three fresh
      // test orders. Returning early with three ids would cap the
      // lines poll below its threshold (the stranded row has none).
      return rows.length >= 4 ? rows.map((r) => r.id) : null;
    });
    await pollFor("test lines in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/order_lines?select=order_id,feed_number,qty_lb");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const ids = new Set(testOrderIds);
      const rows = (res.json as { order_id: string }[]).filter((l) => ids.has(l.order_id));
      return rows.length >= 4 ? rows : null;
    });
    await pollFor("test feeds in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/feeds?select=feed_number");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const nums = (res.json as { feed_number: number }[]).map((f) => f.feed_number);
      return [7, 8, 9].every((n) => nums.includes(n)) ? nums : null;
    });

    // 2. One real-looking order (the store owner's random order, analog): it
    // must survive the clear. It uses feed 7, which the clear must
    // therefore NOT delete (in-use guard).
    await frontPage.getByRole("button", { name: "New order" }).click();
    await frontPage.locator("label", { hasText: /^Customer name$/ }).locator("xpath=following-sibling::input").fill("ClearCheck Real");
    await frontPage.locator("select").nth(0).selectOption("7");
    await frontPage.getByPlaceholder("lbs").nth(0).fill("50");
    await frontPage.getByRole("button", { name: "Send order" }).click();
    await expect(frontPage.getByText(/Order sent — Customer \d+/)).toBeVisible();
    const realOrderId = await pollFor("real order in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_name");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const row = (res.json as { id: string; customer_name: string }[]).find((r) => r.customer_name === "ClearCheck Real");
      return row ? row.id : null;
    });

    // 3. A real weigh for 903, so there is a remote weigh-in, its
    // lines, and a second capture for the clear to remove.
    await weighIn(frontPage, 903, [{ feedNumber: 9, fullWeightLb: 210, netLb: 110 }]);
    await pollFor("weigh-in for 903 in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/weigh_ins?select=id,customer_number");
      return res.status === 200 && Array.isArray(res.json) && (res.json as { customer_number: number }[]).some((r) => r.customer_number === 903)
        ? res.json
        : null;
    });
    const capturesBefore = await pollFor("two captures for 903 in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/captures?customer_number=eq.903&select=id");
      return res.status === 200 && Array.isArray(res.json) && res.json.length >= 2 ? res.json : null;
    });
    console.log(
      `[test-clear] capture ids before clear: ${JSON.stringify((capturesBefore as { id: string }[]).map((c) => c.id))}`
    );

    // 4. Poison the queue: line POSTs fail 500 from here on. Delete
    // the test lines remotely first, so the next pull heals them and
    // the heal's flush sticks at the head — then mark 901 done
    // through the store (the front counter has no Mark done button
    // and the phone list can hold several same-named test cards).
    // Either path sticks a line upsert at the head with the test
    // sale behind it.
    const t0 = Date.now();
    const mark = (step: string) => console.log(`[test-clear] ${step} +${Date.now() - t0}ms`);
    await frontPage.route("**/rest/v1/order_lines*", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "test-clear poison" }) });
      } else {
        await route.continue();
      }
    });
    await sql(PROJECT_REF, "delete from order_lines where order_id in (select id from orders where customer_number in (901,902,903));");
    mark("lines deleted remotely, route armed");
    await markDoneViaStore(frontPage, "test-901");
    mark("901 marked done via store");
    await frontPage.waitForTimeout(5000);
    const poisoned = await frontPage.evaluate((key: string) => {
      const queue = JSON.parse(localStorage.getItem(key) ?? "[]") as {
        table: string;
        op: string;
        attempts: number;
        dedupeKey?: string;
      }[];
      return {
        length: queue.length,
        head: queue[0] ? { table: queue[0].table, op: queue[0].op, attempts: queue[0].attempts } : null,
        hasSale: queue.some((e) => e.table === "sales"),
      };
    }, OUTBOX_KEY);
    mark(`poisoned queue: ${JSON.stringify(poisoned)}`);
    expect(poisoned.length).toBeGreaterThan(0);
    expect(poisoned.head).toMatchObject({ table: "order_lines", op: "upsert" });
    expect(poisoned.head!.attempts).toBeGreaterThanOrEqual(1);
    expect(poisoned.hasSale).toBe(true);

    // 5. The clear, with the queue still stuck. Then un-poison, let
    // the queue drain (a reload starts the engine, which flushes),
    // and prove the outbox holds nothing test-related.
    await frontPage.getByRole("button", { name: "Settings" }).click();
    await frontPage.getByRole("button", { name: "Clear test orders" }).click();
    await expect(frontPage.getByText("Test orders cleared.")).toBeVisible();
    mark("clear clicked");
    // Debug: what survived the purge? A capture upsert left here
    // would re-create the row the direct deletes just removed.
    const afterClear = await frontPage.evaluate(
      (keys: { outbox: string; dead: string }) => {
        const outbox = JSON.parse(localStorage.getItem(keys.outbox) ?? "[]") as {
          table: string;
          op: string;
          row?: Record<string, unknown>;
          deleteKey?: { column: string; value: string | number };
        }[];
        const dead = JSON.parse(localStorage.getItem(keys.dead) ?? "[]") as {
          table: string;
          op: string;
        }[];
        return {
          outbox: outbox.map((e) => ({
            table: e.table,
            op: e.op,
            row: e.row ? JSON.stringify(e.row).slice(0, 160) : undefined,
            deleteKey: e.deleteKey,
          })),
          dead: dead.map((e) => ({ table: e.table, op: e.op })),
        };
      },
      { outbox: OUTBOX_KEY, dead: "feedstore-v2-sync-dead-letter-v1" }
    );
    console.log(`[test-clear] outbox after clear: ${JSON.stringify(afterClear)}`);
    await frontPage.unroute("**/rest/v1/order_lines*");
    await frontPage.goto("/?role=front");
    await waitHydrated(frontPage);
    await expect
      .poll(
        async () =>
          frontPage.evaluate(
            (key: string) => (JSON.parse(localStorage.getItem(key) ?? "[]") as unknown[]).length,
            OUTBOX_KEY
          ),
        { timeout: 20000 }
      )
      .toBe(0);

    // 6. The database: zero test rows in every table, real order intact.
    const noTestOrders = await pollFor("test orders gone from Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_number,customer_name");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const rows = res.json as { id: string; customer_number: number; customer_name: string }[];
      const testRows = rows.filter((r) => [901, 902, 903].includes(r.customer_number));
      const realRows = rows.filter((r) => r.customer_name === "ClearCheck Real");
      return testRows.length === 0 && realRows.length === 1 ? rows : null;
    });
    expect(noTestOrders).toBeTruthy();
    const checkEmpty = async (label: string, path: string, keep: (rows: Record<string, unknown>[]) => unknown[]) => {
      return pollFor(label, async () => {
        const res = await rest(url, anonKey, auth.accessToken, path);
        if (res.status !== 200 || !Array.isArray(res.json)) return null;
        const rows = res.json as Record<string, unknown>[];
        return keep(rows).length === 0 ? rows : null;
      });
    };
    await checkEmpty("test lines gone", "/rest/v1/order_lines?select=order_id", (rows) =>
      rows.filter((l) => testOrderIds.includes(String(l.order_id)))
    );
    const realLines = await pollFor("real order line stands", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/order_lines?select=order_id,feed_number,qty_lb");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const rows = (res.json as { order_id: string; feed_number: number; qty_lb: number }[]).filter(
        (l) => l.order_id === realOrderId
      );
      return rows.length === 1 && rows[0].feed_number === 7 && rows[0].qty_lb === 50 ? rows : null;
    });
    expect(realLines).toHaveLength(1);
    // Diagnostic: log whatever captures survive, with ids — a
    // heal re-creation carries a different id than the two above.
    {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/captures?select=id,order_id,customer_number,feed_number");
      console.log(`[test-clear] captures after clear: ${JSON.stringify(res.json)}`);
    }
    await checkEmpty("test captures gone", "/rest/v1/captures?select=customer_number", (rows) =>
      rows.filter((r) => [901, 902, 903].includes(Number(r.customer_number)))
    );
    await checkEmpty("test weigh-ins gone", "/rest/v1/weigh_ins?select=customer_number", (rows) =>
      rows.filter((r) => [901, 902, 903].includes(Number(r.customer_number)))
    );
    await checkEmpty("test weigh-in lines gone", "/rest/v1/weigh_in_lines?select=weigh_in_id", (rows) => rows);
    await checkEmpty("test sales gone", "/rest/v1/sales?select=customer_number", (rows) =>
      rows.filter((r) => [901, 902, 903].includes(Number(r.customer_number)))
    );
    await checkEmpty("test customers gone", "/rest/v1/customers?select=customer_number", (rows) =>
      rows.filter((r) => [901, 902, 903].includes(Number(r.customer_number)))
    );
    await pollFor("feeds 8/9 gone, feed 7 stands", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/feeds?select=feed_number");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const nums = (res.json as { feed_number: number }[]).map((f) => f.feed_number);
      return !nums.includes(8) && !nums.includes(9) && nums.includes(7) ? nums : null;
    });

    // 7. A fresh TV profile sees the real order and no test orders.
    await tvPage.goto("/?role=tv");
    await expect(tvPage.getByText("ClearCheck Real")).toBeVisible({ timeout: 15000 });
    await expect(tvPage.getByText("TEST - Patel")).toHaveCount(0);
    await expect(tvPage.getByText("TEST - Garcia")).toHaveCount(0);
    await expect(tvPage.getByText("TEST - Thompson")).toHaveCount(0);
    mark("TV verified");
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    // Order matters (FK): real order, then test rows, then feeds.
    // Never throws: cleanup must not mask the body error.
    await bestEffort("real-order", cleanupRealOrder);
    await bestEffort("test-rows", cleanupTestRows);
    await bestEffort("test-feeds", cleanupTestFeeds);
  }
});
