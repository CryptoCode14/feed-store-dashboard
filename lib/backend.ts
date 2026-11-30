// Supabase sync path (§112) — local-first, best-effort, no new npm
// dependency: plain fetch to the Supabase REST API.
//
// The app works with NO backend at all: when the two env vars below
// are unset, isBackendConfigured() is false, enqueueSync still records
// into the local outbox (so nothing is lost if the vars appear later),
// and flushSync is a no-op. Nothing here ever throws or blocks the UI:
// a failed flush leaves the queue in place for the next attempt, and
// the board keeps working from localStorage either way.
//
// Env vars (Vercel project settings, optional — see README.md):
//   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY

import type { Customer, FeedItem, SaleRecord } from "./data";

export interface BackendConfig {
  url: string;
  anonKey: string;
}

/** The backend config, or null when the project is not plugged in.
 *  Both vars are required: a URL with no key (or a key with no URL)
 *  is not a working backend. The trailing slash is trimmed so the
 *  request builder can append /rest/v1/... unconditionally. */
export function getBackendConfig(): BackendConfig | null {
  const url =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_URL : undefined;
  const anonKey =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY : undefined;
  if (!url || !anonKey) return null;
  return { url: url.replace(/\/$/, ""), anonKey };
}

export function isBackendConfigured(): boolean {
  return getBackendConfig() !== null;
}

export type SyncOp = "upsert" | "delete";

/** One queued write. `dedupeKey` coalesces repeat upserts for the
 *  same row (a feed re-priced three times syncs once, with the latest
 *  values); `deleteKey` is the `?column=eq.value` filter a DELETE
 *  needs. `attempts` counts failed flushes for this entry. */
export interface SyncEntry {
  id: string;
  table: string;
  op: SyncOp;
  row: Record<string, unknown>;
  dedupeKey?: string;
  deleteKey?: { column: string; value: string | number };
  enqueuedAt: number;
  attempts: number;
}

export function createSyncEntry(
  table: string,
  row: Record<string, unknown>,
  opts: { op?: SyncOp; dedupeKey?: string; deleteKey?: { column: string; value: string | number }; id?: string; enqueuedAt?: number } = {}
): SyncEntry {
  return {
    id:
      opts.id ??
      (typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `sync-${Date.now()}-${Math.floor(Math.random() * 1e9)}`),
    table,
    op: opts.op ?? "upsert",
    row,
    dedupeKey: opts.dedupeKey,
    deleteKey: opts.deleteKey,
    enqueuedAt: opts.enqueuedAt ?? Date.now(),
    attempts: 0,
  };
}

/** Pure queue helpers (no storage, no network — the unit-tested part).
 *  queueAdd replaces an existing upsert for the same table +
 *  dedupeKey instead of appending a second one; a delete never
 *  coalesces with an upsert. */
export function queueAdd(queue: SyncEntry[], entry: SyncEntry): SyncEntry[] {
  if (entry.dedupeKey) {
    const idx = queue.findIndex(
      (e) => e.table === entry.table && e.op === entry.op && e.dedupeKey === entry.dedupeKey
    );
    if (idx >= 0) {
      const next = [...queue];
      next[idx] = { ...entry, id: queue[idx].id, enqueuedAt: queue[idx].enqueuedAt };
      return next;
    }
  }
  return [...queue, entry];
}

export function queueRemove(queue: SyncEntry[], id: string): SyncEntry[] {
  return queue.filter((e) => e.id !== id);
}

/** Pure request builder: the exact fetch a flush would make for one
 *  entry, or null when the entry cannot be sent (a delete with no
 *  key). Upserts POST with merge-duplicates so a re-sent row updates
 *  instead of conflicting. `accessToken` is the session token when
 *  one exists (the authenticated role — anon can only read feeds, so
 *  anon-key writes fail RLS); it defaults to the anon key, which is
 *  what the unit tests assert and what an unauthenticated read-only
 *  caller would send. */
export interface SyncRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}
export function buildSyncRequest(
  config: BackendConfig,
  entry: SyncEntry,
  accessToken: string = config.anonKey
): SyncRequest | null {
  const auth = { apikey: config.anonKey, Authorization: `Bearer ${accessToken}` };
  if (entry.op === "delete") {
    if (!entry.deleteKey) return null;
    return {
      url: `${config.url}/rest/v1/${entry.table}?${entry.deleteKey.column}=eq.${encodeURIComponent(String(entry.deleteKey.value))}`,
      method: "DELETE",
      headers: auth,
    };
  }
  return {
    url: `${config.url}/rest/v1/${entry.table}`,
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(entry.row),
  };
}

/** Row mappers: local records to the 002 table shapes. The sale row
 *  carries the store-minted uuid id, so its lines can reference it
 *  without waiting on an insert response. */
export function feedSyncRow(feed: FeedItem): Record<string, unknown> {
  return {
    feed_number: feed.feedNumber,
    feed_name: feed.feedName,
    price_per_lb: feed.pricePerLb,
    // Last-writer-wins stamp (§116): present only when the store
    // stamped the mutation; without it the DB default (now()) applies.
    ...(feed.updatedAtMs != null ? { updated_at: new Date(feed.updatedAtMs).toISOString() } : {}),
  };
}

export function customerSyncRow(customer: Customer): Record<string, unknown> {
  return {
    customer_number: customer.customerNumber,
    name: customer.name,
    phone: customer.phone,
    address: customer.address,
    // The merge compares last_seen_at, so the row must carry the
    // store's stamp instead of letting the DB default it to now():
    // a re-sent older record must not look newer than it is.
    last_seen_at: new Date(customer.lastSeenAtMs).toISOString(),
  };
}

export function saleSyncRows(
  sale: SaleRecord,
  remoteOrderId?: string
): {
  sale: Record<string, unknown>;
  lines: Record<string, unknown>[];
} {
  return {
    sale: {
      id: sale.id,
      // sales.order_id is a uuid FK to orders(id): the caller passes
      // the order's REMOTE uuid when it has one; the local id is only
      // the fallback for the un-synced (test-only) path.
      order_id: remoteOrderId ?? sale.orderId,
      customer_number: sale.customerNumber,
      customer_name: sale.customerName,
      customer_phone: sale.phone,
      customer_address: sale.address,
      delivery: sale.delivery,
      total_amount: sale.totalAmount,
      rung_up_at: new Date(sale.rungUpAtMs).toISOString(),
      day: sale.day,
    },
    lines: sale.lines.map((l) => ({
      sale_id: sale.id,
      feed_number: l.feedNumber,
      feed_name: l.feedName,
      qty_lb: l.qtyLb,
      price_per_lb: l.pricePerLb,
      amount: l.amount,
    })),
  };
}

// ---- localStorage-backed outbox ----

export const SYNC_OUTBOX_KEY = "feedstore-v2-sync-outbox-v1";

export function loadOutbox(): SyncEntry[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(SYNC_OUTBOX_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(queue: SyncEntry[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SYNC_OUTBOX_KEY, JSON.stringify(queue));
  } catch {
    /* storage full/blocked: the queue stays in memory for this session */
  }
}

/** Queue one write. Never throws; returns the entry, or null when
 *  storage is unavailable. Queuing does NOT send anything — flushSync
 *  does, and only when a backend is configured. */
export function enqueueSync(
  table: string,
  row: Record<string, unknown>,
  opts: { op?: SyncOp; dedupeKey?: string; deleteKey?: { column: string; value: string | number } } = {}
): SyncEntry | null {
  try {
    const entry = createSyncEntry(table, row, opts);
    saveOutbox(queueAdd(loadOutbox(), entry));
    return entry;
  } catch {
    return null;
  }
}

export type SyncFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string }
) => Promise<{ ok: boolean; status: number }>;

// ---- flush retry: a single failed POST must not strand the outbox ----
//
// flushSync stops at the first failure and leaves the rest queued, and
// the store only flushes on mutation — so one failed POST (a proxy
// blip, a dropped socket) used to strand a write until the next
// mutation, which for a mark-done could be never inside a 20 s
// window. When a flush ends with entries still queued because a send
// failed, schedule one retry flush with backoff; the timer re-arms
// while the queue is non-empty and resets when it drains. The retry
// reuses the fetch + token the failing call used, so tests can stub
// both. No retry is scheduled when there is no backend or no session:
// the queue waits for sign-in, which flushes. A head entry that has
// failed 10 times stops re-arming the timer (a poisoned row must not
// retry forever); a later mutation-triggered flush still tries it.

const FLUSH_RETRY_DELAYS_MS = [2000, 4000, 8000, 16000, 30000];
const FLUSH_RETRY_MAX_ATTEMPTS = 10;

let flushRetryTimer: ReturnType<typeof setTimeout> | null = null;
let flushRetryDelayIndex = 0;
let flushRetryFetch: SyncFetch | null = null;
let flushRetryGetToken: (() => Promise<string | null>) | null = null;

/** Cancel any pending retry flush and forget the stored impls.
 *  Tests call this in afterEach; production never needs it (a retry
 *  without a session is a no-op). */
export function cancelFlushRetry(): void {
  if (flushRetryTimer !== null) {
    clearTimeout(flushRetryTimer);
    flushRetryTimer = null;
  }
  flushRetryFetch = null;
  flushRetryGetToken = null;
  flushRetryDelayIndex = 0;
}

function scheduleFlushRetry(
  fetchImpl: SyncFetch,
  getAccessToken: () => Promise<string | null>
): void {
  if (flushRetryTimer !== null) return;
  flushRetryFetch = fetchImpl;
  flushRetryGetToken = getAccessToken;
  const delay =
    FLUSH_RETRY_DELAYS_MS[Math.min(flushRetryDelayIndex, FLUSH_RETRY_DELAYS_MS.length - 1)];
  flushRetryDelayIndex = Math.min(flushRetryDelayIndex + 1, FLUSH_RETRY_DELAYS_MS.length - 1);
  flushRetryTimer = setTimeout(() => {
    flushRetryTimer = null;
    const impl = flushRetryFetch;
    const token = flushRetryGetToken;
    flushRetryFetch = null;
    flushRetryGetToken = null;
    if (impl && token) void flushSync(impl, token);
  }, delay);
}

/** Best-effort flush, oldest first. Sends entries in order until one
 *  fails (or the fetch itself throws), then stops and leaves the rest
 *  queued. Never throws. When no backend is configured it is a no-op
 *  that reports the queue untouched. Writes run as the AUTHENTICATED
 *  role (§116): the access token comes from the Supabase session (see
 *  lib/supabaseClient.ts); with no session the flush is a no-op and
 *  the queue waits for sign-in — anon can only read feeds, so an
 *  anon-key write would fail RLS anyway. `getAccessToken` is an
 *  injectable seam for tests; production passes nothing and the
 *  default resolves the live session (dynamic import, so this module
 *  never statically imports the client). */
export async function flushSync(
  fetchImpl: SyncFetch = fetch as unknown as SyncFetch,
  getAccessToken: () => Promise<string | null> = async () =>
    (await import("./supabaseClient")).getSyncAccessToken()
): Promise<{ flushed: number; remaining: number }> {
  const config = getBackendConfig();
  let queue = loadOutbox();
  if (!config) return { flushed: 0, remaining: queue.length };
  let accessToken: string | null;
  try {
    accessToken = await getAccessToken();
  } catch {
    return { flushed: 0, remaining: queue.length };
  }
  if (!accessToken) return { flushed: 0, remaining: queue.length };
  let flushed = 0;
  let failed = false;
  try {
    while (queue.length > 0) {
      const entry = queue[0];
      const req = buildSyncRequest(config, entry, accessToken);
      if (!req) {
        queue = queue.slice(1);
        continue;
      }
      let res: { ok: boolean; status: number };
      try {
        res = await fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body });
      } catch {
        failed = true;
        queue[0] = { ...queue[0], attempts: queue[0].attempts + 1 };
        break;
      }
      if (!res.ok) {
        failed = true;
        queue[0] = { ...queue[0], attempts: queue[0].attempts + 1 };
        break;
      }
      queue = queue.slice(1);
      flushed++;
    }
  } catch {
    /* never throw: the queue stays for the next attempt */
    failed = true;
  }
  saveOutbox(queue);
  if (queue.length === 0) {
    flushRetryDelayIndex = 0;
  } else if (failed && queue[0].attempts < FLUSH_RETRY_MAX_ATTEMPTS) {
    scheduleFlushRetry(fetchImpl, getAccessToken);
  }
  return { flushed, remaining: queue.length };
}
