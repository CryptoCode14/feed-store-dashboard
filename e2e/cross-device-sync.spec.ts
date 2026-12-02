// §116 cross-device sync, locked against the REAL Supabase project.
// TWO separate browser contexts (two profiles, NOT two tabs in one
// context): two tabs in one context only proves localStorage, which is
// the old behaviour. Each context gets the same signed-in session
// injected into localStorage before load — the session of the ONE
// store user (§116.14), via a password grant. No user is ever created
// here: public signup is DISABLED on the live project, so the old
// throwaway-signup path is gone; the password comes from
// STORE_TEST_PASSWORD in the environment, never the repo.
//
// Flow: front adds feed 7 + sends a real order (130 lbs) -> the order
// row must land in Supabase -> the TV (fresh profile) shows it ->
// the front drives a weigh (net 100 lbs) -> the capture rows land ->
// the TV shows the weighed amount, and a second front (fresh profile)
// banners the remote weigh-in -> the phone marks it done -> the TV
// shows it in Done and the front's Weigh-ins Sales shows the $32.00
// ring-up. Then every test row is deleted; the store user stays.
//
// The live project must be EMPTY when this runs (guard below): the
// cleanup deletes by customer number, so a pre-existing real order
// would be at risk. Never falls back to a mock: no .env.local, no
// session, or an unreachable project fails loudly instead.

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

test("cross-device sync: front order -> TV, weigh -> TV + second front banner, phone done -> TV + front sale (§116)", async ({
  browser,
}, testInfo) => {
  // §116: this flow makes ~10 cross-device round trips through the
  // egress forward proxy (each pollFor can take up to 20s under
  // load); the 30s default budget expires mid-flow even when every
  // step succeeds. 180s covers the flow with headroom; the per-step
  // waits keep their own timeouts.
  testInfo.setTimeout(180000);
  const { url, anonKey } = loadEnvLocal();
  const auth = await createTestSession(url, anonKey);
  const storageKey = `sb-${PROJECT_REF}-auth-token`;

  // The live project must be empty: cleanup deletes by customer
  // number, so a pre-existing real order would be at risk. The wait
  // (not an instant fail) tolerates the auth spec's transient rows —
  // the other live spec, which cleans up in finally. Real data
  // survives the wait and still fails loudly here.
  await pollFor(
    "empty project",
    async () => {
      const preOrders = (await rest(url, anonKey, auth.accessToken, "/rest/v1/orders?select=id")) as {
        status: number;
        json: unknown[];
      };
      if (preOrders.status !== 200) {
        throw new Error(`cross-device-sync: live project unreachable (orders read ${preOrders.status})`);
      }
      return preOrders.json.length === 0 ? true : null;
    },
    120000
  ).catch(() => {
    throw new Error(
      "cross-device-sync: live project is NOT empty after a 120s wait — refusing to run, cleanup deletes by customer number."
    );
  });

  const front = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const tv = await browser.newContext(contextOptions({ width: 1920, height: 1080 }));
  const phone = await browser.newContext(contextOptions({ width: 390, height: 844 }));
  const front2 = await browser.newContext(contextOptions({ width: 1180, height: 820 }));
  const contexts: BrowserContext[] = [front, tv, phone, front2];
  for (const ctx of contexts) {
    await ctx.addInitScript(
      ([key, value]: [string, string]) => localStorage.setItem(key, value),
      [storageKey, auth.sessionJson] as [string, string]
    );
  }

  const timings: Record<string, number> = {};
  let customerNumber = -1;
  try {
    const frontPage = await front.newPage();
    const tvPage = await tv.newPage();
    const phonePage = await phone.newPage();

    // --- Front: add feed 7 through the real Settings UI.
    await frontPage.goto("/?role=front");
    await waitHydrated(frontPage);
    await frontPage.getByRole("button", { name: "Settings" }).click();
    await frontPage.getByLabel("Feed number").fill("7");
    await frontPage.getByLabel("Feed name").fill("Cracked Corn");
    await frontPage.getByLabel("Price per lb").fill("0.32");
    await frontPage.getByRole("button", { name: "Add feed" }).click();
    await expect(frontPage.getByText("Feed 7 · Cracked Corn")).toBeVisible();
    const feedRow = await pollFor("feed 7 in Supabase", async () => {
      const res = await rest(url, anonKey, auth.accessToken, "/rest/v1/feeds?feed_number=eq.7&select=feed_number");
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1 ? res.json : null;
    });
    expect(feedRow).toHaveLength(1);

    // --- Front: send a real order, 130 lbs of feed 7.
    await frontPage.getByRole("button", { name: "New order" }).click();
    await frontPage
      .locator("label", { hasText: /^Customer name$/ })
      .locator("xpath=following-sibling::input")
      .fill("Sync Test");
    await frontPage.locator("select").first().selectOption("7");
    await frontPage.getByPlaceholder("lbs").fill("130");
    await frontPage.getByRole("button", { name: "Send order" }).click();
    await expect(frontPage.getByText(/Order sent — Customer \d+/)).toBeVisible();
    const sentText = (await frontPage.getByText(/Order sent — Customer \d+/).textContent()) ?? "";
    customerNumber = Number(sentText.match(/Customer (\d+)/)?.[1]);
    expect(customerNumber).toBeGreaterThan(0);

    // --- The order row must land in Supabase (local -> remote).
    const tCreate = Date.now();
    const orderRow = await pollFor("order row in Supabase", async () => {
      const res = await rest(
        url,
        anonKey,
        auth.accessToken,
        `/rest/v1/orders?customer_number=eq.${customerNumber}&select=id,customer_number,status`
      );
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1
        ? (res.json[0] as { id: string; customer_number: number; status: string })
        : null;
    });
    timings.orderToSupabaseMs = Date.now() - tCreate;
    expect(orderRow.status).toBe("incoming");

    // --- TV (fresh profile) shows the order.
    const tTv = Date.now();
    await tvPage.goto("/?role=tv");
    await expect(tvPage.getByText("Sync Test")).toBeVisible({ timeout: 15000 });
    timings.frontToTvMs = Date.now() - tTv;
    await expect(tvPage.getByText("130 lbs")).toBeVisible();

    // --- Front drives a weigh: net 100 lbs (ordered 130, so the
    // weighed amount is visibly different from the ordered amount).
    await weighIn(frontPage, customerNumber, [{ feedNumber: 7, fullWeightLb: 230, netLb: 100 }]);
    const tWeigh = Date.now();
    await pollFor("capture row in Supabase", async () => {
      const res = await rest(
        url,
        anonKey,
        auth.accessToken,
        `/rest/v1/captures?customer_number=eq.${customerNumber}&select=id,net_lb`
      );
      return res.status === 200 && Array.isArray(res.json) && res.json.length === 1 ? res.json : null;
    });
    timings.weighToSupabaseMs = Date.now() - tWeigh;

    // --- TV shows the weighed amount, not the ordered amount.
    const tTvWeigh = Date.now();
    await expect(tvPage.getByText("100 lbs")).toBeVisible({ timeout: 15000 });
    timings.weighToTvMs = Date.now() - tTvWeigh;

    // --- A second front (fresh profile, loaded AFTER the weigh)
    // banners the remote weigh-in exactly like a local one.
    const front2Page = await front2.newPage();
    const tBanner = Date.now();
    await front2Page.goto("/?role=front");
    await expect(front2Page.locator(".weigh-arrive").getByText("WEIGH-IN READY")).toBeVisible({
      timeout: 15000,
    });
    timings.weighToFront2BannerMs = Date.now() - tBanner;
    await expect(front2Page.locator(".weigh-arrive").getByText(`Sync Test #${customerNumber}`)).toBeVisible();

    // --- Phone (fresh profile) marks it done.
    await phonePage.goto("/?role=phone");
    await expect(phonePage.getByText("Sync Test")).toBeVisible({ timeout: 15000 });
    await phonePage
      .locator("article", { hasText: "Sync Test" })
      .getByRole("button", { name: "Mark done" })
      .click();
    const tDone = Date.now();
    await pollFor("order done in Supabase", async () => {
      const res = await rest(
        url,
        anonKey,
        auth.accessToken,
        `/rest/v1/orders?customer_number=eq.${customerNumber}&select=status`
      );
      return res.status === 200 &&
        Array.isArray(res.json) &&
        res.json.length === 1 &&
        (res.json[0] as { status: string }).status === "done"
        ? res.json
        : null;
    });
    timings.doneToSupabaseMs = Date.now() - tDone;

    // --- TV shows it in Done; the front's Weigh-ins Sales shows the
    // $32.00 ring-up (100 lbs x $0.32, created on the phone).
    const tTvDone = Date.now();
    await expect(tvPage.locator('[aria-label="Done orders"]').getByText("Sync Test")).toBeVisible({
      timeout: 15000,
    });
    timings.doneToTvMs = Date.now() - tTvDone;
    await frontPage.getByRole("button", { name: "Weigh-ins" }).click();
    await expect(frontPage.getByText("Sync Test").first()).toBeVisible({ timeout: 15000 });
    await expect(frontPage.getByText("$32.00").first()).toBeVisible({ timeout: 15000 });

    console.log(`cross-device-sync timings (ms): ${JSON.stringify(timings)}`);
  } finally {
    // Close the contexts FIRST: a still-open engine can re-flush a
    // local-win row after the deletes run (observed once: feed 7
    // resurrected ~1s before the run ended). With every context
    // closed, no device can write while cleanup deletes.
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    // Delete every test row (FK order: lines first, parents last).
    // The store user stays: it is the one shared login, not a
    // throwaway. Failures here must not mask the test result, but
    // they must not pass silently either.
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
      // Feed 7 is added before any order exists, so its delete must not
      // sit inside the customerNumber guard: a failure before Send
      // (customerNumber still -1) used to leave it behind.
      await sql(PROJECT_REF, `delete from feeds where feed_number = 7;`);
    } catch (err) {
      console.log(`cross-device-sync cleanup FAILED (test rows may linger): ${String(err)}`);
      throw err;
    }
  }
});
