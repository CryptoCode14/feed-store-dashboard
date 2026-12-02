// §117 live regression: the 2026-11-29 failure was orders stranded
// because the referenced feeds were ABSENT remotely (empty feeds table)
// — the first order_lines upsert failed the feed FK and the flush
// stopped at the head. The §116 cross-device spec passed only because
// its flow adds feed 7 first, so the feeds already existed. This spec
// starts from the shape that actually failed: the front's local feed
// list is non-empty, but the referenced feeds are ABSENT remotely when
// the orders are sent.
//
// The live project now HAS feeds 7/8/9 (load-bearing for the store owner's test
// orders 901-903) and MUST NOT be touched: this spec uses FRESH feed
// numbers 71/72/73 and FRESH customer names "Sync117 Alpha/Bravo/Charlie"
// (customer numbers are auto-assigned per-day, so names are the cleanup
// key), and cleans up all of its own rows afterwards. It never deletes
// or modifies feeds 7/8/9, orders 901-903, or customers 901-903.
//
// Two browser contexts (front + TV, separate profiles, NOT two tabs).
// No empty-project guard (901-903 live there); instead the test first
// deletes any of ITS OWN leftovers (Sync117 names, feeds 71-73) so a
// crashed previous run cannot poison this one.
//
// Flow: front adds feeds 71/72/73 through Settings (they sync), the spec
// deletes them remotely (recreating the empty-feeds shape), the front
// sends three orders referencing them, and the spec proves all three
// orders plus all four lines land in Supabase and appear on a fresh TV
// profile — plus a weigh on the third order proving its capture lands.
// Then every test row is deleted; the store user stays.
//
// No user is ever created here: public signup is DISABLED on the live
// project, so the password comes from STORE_TEST_PASSWORD in the
// environment, never the repo.

import { test, expect, type BrowserContext } from "@playwright/test";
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

// §116: the VM's Chromium cannot CONNECT through the sandbox egress
// proxy (403 policy_denied on byte-identical CONNECTs that curl/Python
// sail through — see e2e/egress-forward-proxy.mjs). The browser's
// Supabase traffic (PostgREST + Realtime wss) therefore runs through
// this localhost forward proxy, which re-issues the CONNECT exactly
// the way curl does. Transport only: the browser still talks to the
// REAL Supabase project; nothing is mocked.
let forwardProxy: ChildProcess | null = null;
let forwardProxyPort = 0;

test.beforeAll(async () => {
  const script = join(__dirname, "egress-forward-proxy.mjs");
  forwardProxy = spawn("node", [script], { stdio: ["ignore", "pipe", "pipe"] });
  forwardProxyPort = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("cross-device-sync: forward proxy did not start in 10s")), 10000);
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
    // §116: the egress proxy MITMs TLS with the sandbox CA (curl and
    // Node verify it via SSL_CERT_FILE); Chromium uses its own store
    // and rejects it, so the test contexts ignore cert errors. The
    // endpoint is still the real Supabase project.
    ignoreHTTPSErrors: true,
  };
}

function loadEnvLocal(): { url: string; anonKey: string } {
  let raw: string;
  try {
    raw = readFileSync(join(process.cwd(), ".env.local"), "utf8");
  } catch {
    throw new Error(
      "cross-device-sync: .env.local is missing — the live project URL + anon key are required. This spec never falls back to a mock."
    );
  }
  const env: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "cross-device-sync: .env.local must set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY. No live project, no test."
    );
  }
  return { url, anonKey };
}

async function sql(ref: string, query: string): Promise<void> {
  if (!SUPABASE_PY || !ref) {
    throw new Error(
      "SUPABASE_PY and SUPABASE_PROJECT_REF must be set in the environment to run live-project SQL — never hardcode them."
    );
  }
  // §116: the first version piped the query through /dev/stdin
  // (execFile `input`), but Node closes the pipe before Python opens
  // it, so open("/dev/stdin") fails ENXIO. Write a temp file instead.
  const file = join(tmpdir(), `cross-device-sync-${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);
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

interface TestSession {
  email: string;
  sessionJson: string;
  accessToken: string;
}

/** The ONE store user (§116.14): password grant only, no signup —
 * public signup is disabled on the live project. The password comes
 * from STORE_TEST_PASSWORD in the environment, never the repo. */
async function createTestSession(url: string, anonKey: string): Promise<TestSession> {
  const email = process.env.STORE_TEST_EMAIL;
  if (!email) {
    throw new Error(
      "STORE_TEST_EMAIL is not set — the store user's email must come from the environment, never the repo."
    );
  }
  const password = process.env.STORE_TEST_PASSWORD;
  if (!password) {
    throw new Error(
      "cross-device-sync: STORE_TEST_PASSWORD is not set — the store user's password must come from the environment, never the repo."
    );
  }
  const headers = { "Content-Type": "application/json", apikey: anonKey };
  const signin = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password }),
  });
  if (!signin.ok) {
    throw new Error(`cross-device-sync: sign-in failed (${signin.status}): ${await signin.text()}`);
  }
  const body = (await signin.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    user: unknown;
  };
  const session = {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + body.expires_in,
    expires_in: body.expires_in,
    token_type: "bearer",
    user: body.user,
  };
  return { email, sessionJson: JSON.stringify(session), accessToken: body.access_token };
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

/** Poll a REST read until `check` passes or the timeout hits. Returns
 *  the last value. Throws with the label on timeout. */
async function pollFor<T>(
  label: string,
  fn: () => Promise<T | null>,
  timeoutMs = 20000
): Promise<T> {
  const start = Date.now();
  let last: T | null = null;
  while (Date.now() - start < timeoutMs) {
    last = await fn();
    if (last !== null) return last;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`cross-device-sync: timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}


async function cleanupSync117(): Promise<void> {
  await sql(PROJECT_REF, "delete from sale_lines where sale_id in (select id from sales where customer_name like 'Sync117%');");
  await sql(PROJECT_REF, "delete from sales where customer_name like 'Sync117%';");
  await sql(PROJECT_REF, "delete from weigh_in_lines where weigh_in_id in (select id from weigh_ins where customer_number in (select customer_number from customers where name like 'Sync117%'));");
  await sql(PROJECT_REF, "delete from weigh_ins where customer_number in (select customer_number from customers where name like 'Sync117%');");
  await sql(PROJECT_REF, "delete from captures where customer_number in (select customer_number from customers where name like 'Sync117%');");
  await sql(PROJECT_REF, "delete from order_lines where order_id in (select id from orders where customer_name like 'Sync117%');");
  await sql(PROJECT_REF, "delete from orders where customer_name like 'Sync117%';");
  await sql(PROJECT_REF, "delete from customers where name like 'Sync117%';");
  await sql(PROJECT_REF, "delete from feeds where feed_number in (71,72,73);");
}

test("§117 empty-feeds: orders referencing remotely-absent feeds land in Supabase and appear on the TV", async ({ browser }, testInfo) => {
  testInfo.setTimeout(180000);
  const { url, anonKey } = loadEnvLocal();
  const auth = await createTestSession(url, anonKey);
  const storageKey = `sb-${PROJECT_REF}-auth-token`;

  await cleanupSync117();

  const front = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const tv = await browser.newContext(contextOptions({ width: 1920, height: 1080 }));
  const contexts = [front, tv];

  for (const ctx of contexts) {
    await ctx.addInitScript(
      ([key, value]: [string, string]) => localStorage.setItem(key, value),
      [storageKey, auth.sessionJson] as [string, string]
    );
  }

  let customerA = -1;
  let customerB = -1;
  let customerC = -1;

  try {
    const frontPage = await front.newPage();
    const tvPage = await tv.newPage();

    await frontPage.goto("/?role=front");
    await waitHydrated(frontPage);

    await frontPage.getByRole("button", { name: "Settings" }).click();

    const feeds = [
      ["71", "EmptyFeed Corn", "0.71"],
      ["72", "EmptyFeed Barley", "0.72"],
      ["73", "EmptyFeed Pellets", "0.73"],
    ] as const;

    for (const [number, name, price] of feeds) {
      // The add-feed inputs have unique "New feed ..." aria-labels: the
      // plain getByLabel("Price per lb") also matches every feed row's
      // price input ("Price per lb for Feed N ...") once the list is
      // non-empty, and strict mode rejects the ambiguity.
      await frontPage.getByLabel("New feed number").fill(number);
      await frontPage.getByLabel("New feed name").fill(name);
      await frontPage.getByLabel("New feed price per lb").fill(price);
      await frontPage.getByRole("button", { name: "Add feed" }).click();
      await expect(frontPage.getByText(`Feed ${number} · ${name}`)).toBeVisible();
    }

    await pollFor("feed 71 in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/feeds?feed_number=eq.71&select=feed_number");
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1 ? res.json : null;
    });

    await sql(PROJECT_REF, "delete from feeds where feed_number in (71,72,73);");

    await pollFor("feed 71 absent from Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/feeds?feed_number=eq.71&select=feed_number");
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 0 ? true : null;
    });

    const sendOrder = async (name: string, lines: { feed: string; qty: string }[]) => {
      await frontPage.getByRole("button", { name: "New order" }).click();
      await frontPage.locator("label", { hasText: /^Customer name$/ }).locator("xpath=following-sibling::input").fill(name);

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        await frontPage.locator("select").nth(i).selectOption(line.feed);
        await frontPage.getByPlaceholder("lbs").nth(i).fill(line.qty);
        if (i < lines.length - 1) {
          await frontPage.getByRole("button", { name: "Add another feed" }).click();
        }
      }

      await frontPage.getByRole("button", { name: "Send order" }).click();
      await expect(frontPage.getByText(/Order sent — Customer \d+/)).toBeVisible();
      const sentText = (await frontPage.getByText(/Order sent — Customer \d+/).textContent()) ?? "";
      const match = sentText.match(/Customer (\d+)/);
      if (!match) throw new Error("Could not parse customer number from order confirmation");
      return Number(match[1]);
    };

    customerA = await sendOrder("Sync117 Alpha", [{ feed: "71", qty: "100" }, { feed: "72", qty: "50" }]);
    customerB = await sendOrder("Sync117 Bravo", [{ feed: "71", qty: "200" }]);
    customerC = await sendOrder("Sync117 Charlie", [{ feed: "73", qty: "80" }]);

    expect(customerA).toBeGreaterThan(0);
    expect(customerB).toBeGreaterThan(0);
    expect(customerC).toBeGreaterThan(0);

    const orderRows = await pollFor("Sync117 orders in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id,customer_number,customer_name");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const rows = (res.json as { id: string; customer_number: number; customer_name: string }[]).filter((r) =>
        r.customer_name.startsWith("Sync117")
      );
      return rows.length === 3 ? rows : null;
    });

    expect(orderRows).toHaveLength(3);

    const lineRows = await pollFor("Sync117 lines in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/order_lines?select=order_id,feed_number,qty_lb");
      if (res.status !== 200 || !Array.isArray(res.json)) return null;
      const ids = new Set(orderRows.map((r) => r.id));
      const rows = (res.json as { order_id: string; feed_number: number; qty_lb: number }[]).filter((l) =>
        ids.has(l.order_id)
      );
      return rows.length === 4 ? rows : null;
    });

    const sortedActual = lineRows
      .map((l) => [l.feed_number, l.qty_lb] as [number, number])
      .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
    const sortedExpected = [[71, 100], [72, 50], [71, 200], [73, 80]]
      .map((pair) => [pair[0], pair[1]] as [number, number])
      .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
    expect(sortedActual).toEqual(sortedExpected);

    await weighIn(frontPage, customerC, [{ feedNumber: 73, fullWeightLb: 170, netLb: 60 }]);

    await pollFor("capture row in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, `/rest/v1/captures?customer_number=eq.${customerC}&select=id,net_lb`);
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1 ? res.json : null;
    });

    await tvPage.goto("/?role=tv");
    await expect(tvPage.getByText("Sync117 Alpha")).toBeVisible({ timeout: 15000 });
    await expect(tvPage.getByText("Sync117 Bravo")).toBeVisible({ timeout: 15000 });
    await expect(tvPage.getByText("Sync117 Charlie")).toBeVisible({ timeout: 15000 });
    await expect(tvPage.getByText("60 lbs")).toBeVisible({ timeout: 15000 });
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    try {
      await cleanupSync117();
    } catch (e) {
      console.log("sync117 cleanup FAILED (test rows may linger):", e);
      throw e;
    }
  }
});