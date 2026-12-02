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
import { markSeenRemoteOrderIds, markSeenRemoteWeighInIds } from "./seenRemote";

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
  onConflict?: "merge" | "ignore";
  enqueuedAt: number;
  attempts: number;
}

export function createSyncEntry(
  table: string,
  row: Record<string, unknown>,
  opts: { op?: SyncOp; dedupeKey?: string; deleteKey?: { column: string; value: string | number }; id?: string; enqueuedAt?: number; onConflict?: "merge" | "ignore" } = {}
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
    ...(opts.onConflict ? { onConflict: opts.onConflict } : {}),
    enqueuedAt: opts.enqueuedAt ?? Date.now(),
    attempts: 0,
  };
}

/** Pure queue helpers (no storage, no network — the unit-tested part).
 *  queueAdd replaces an existing upsert for the same table +
 *  dedupeKey instead of appending a second one; a delete never
 *  coalesces with an upsert.
 *
 *  §117.1 delete-before-lines invariant: for one order, a
 *  delete-lines entry must always precede that order's line upserts
 *  in the queue. Without it, a re-enqueue landing mid-flush-pass
 *  inverts the pair — the line's dedupe-replace lands in the OLD
 *  line's slot while the new delete is APPENDED after it — and the
 *  next pass sends the line first and the delete second, deleting
 *  the line it just sent (transient zero, and a front closed
 *  mid-churn strands the order lineless). Every queueAdd therefore
 *  normalizes: any line upsert for an order that sits BEFORE that
 *  order's pending delete is moved to just after the delete, in
 *  relative order. Lines for other orders are never moved. */
function isOrderLinesDelete(entry: SyncEntry): boolean {
  return (
    entry.table === "order_lines" &&
    entry.op === "delete" &&
    entry.deleteKey?.column === "order_id"
  );
}

function isOrderLineUpsertFor(entry: SyncEntry, orderRemoteId: string | number): boolean {
  return (
    entry.table === "order_lines" &&
    entry.op === "upsert" &&
    (entry.row as Record<string, unknown>).order_id === orderRemoteId
  );
}

function enforceDeleteBeforeLines(queue: SyncEntry[]): SyncEntry[] {
  let next = [...queue];
  for (const del of next.filter(isOrderLinesDelete)) {
    const value = del.deleteKey?.value;
    if (value === undefined) continue;
    const delIdx = next.findIndex((e) => e.id === del.id);
    if (delIdx < 0) continue;
    const before = next.filter((e, i) => i < delIdx && isOrderLineUpsertFor(e, value));
    if (before.length === 0) continue;
    const rest = next.filter((e) => !before.some((b) => b.id === e.id));
    const newDelIdx = rest.findIndex((e) => e.id === del.id);
    next = [...rest.slice(0, newDelIdx + 1), ...before, ...rest.slice(newDelIdx + 1)];
  }
  return next;
}

export function queueAdd(queue: SyncEntry[], entry: SyncEntry): SyncEntry[] {
  if (entry.dedupeKey) {
    const idx = queue.findIndex(
      (e) => e.table === entry.table && e.op === entry.op && e.dedupeKey === entry.dedupeKey
    );
    if (idx >= 0) {
      const next = [...queue];
      next[idx] = { ...entry, id: queue[idx].id, enqueuedAt: queue[idx].enqueuedAt };
      return enforceDeleteBeforeLines(next);
    }
  }
  return enforceDeleteBeforeLines([...queue, entry]);
}

export function queueRemove(queue: SyncEntry[], id: string): SyncEntry[] {
  return queue.filter((e) => e.id !== id);
}

/**
 * Remove every outbox entry the predicate matches and persist the
 * rest. Returns the number removed. §117.1 test clear: the clear's
 * direct deletes supersede the queued upserts for test data, so a
 * stale test upsert left in the queue must not resurrect a row the
 * clear just deleted — and a poisoned head that IS a test upsert
 * must not keep blocking the queue after the clear. Delete entries
 * are never purged by the clear's predicate (they are the fallback
 * that re-deletes if a direct delete failed); upserts are.
 */
export function purgeOutboxEntries(predicate: (entry: SyncEntry) => boolean): number {
  const queue = loadOutbox();
  const kept = queue.filter((entry) => !predicate(entry));
  const removed = queue.length - kept.length;
  if (removed > 0) saveOutbox(kept);
  return removed;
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
    headers: {
      ...auth,
      "Content-Type": "application/json",
      Prefer:
        entry.onConflict === "ignore"
          ? "resolution=ignore-duplicates,return=minimal"
          : "resolution=merge-duplicates,return=minimal",
    },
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
  opts: { op?: SyncOp; dedupeKey?: string; deleteKey?: { column: string; value: string | number }; onConflict?: "merge" | "ignore" } = {}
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
// flushSync stops at the first retryable failure and leaves the rest
// queued, and the store only flushes on mutation — so one failed POST
// (a proxy blip, a dropped socket) used to strand a write until the
// next mutation, which for a mark-done could be never inside a 20 s
// window. When a flush ends with entries still queued because a send
// failed, schedule one retry flush with backoff; the timer re-arms
// while the queue is non-empty and resets when it drains. The retry
// reuses the fetch + token the failing call used, so tests can stub
// both. No retry is scheduled when there is no backend or no session:
// the queue waits for sign-in, which flushes. A head entry that has
// failed 10 times stops re-arming the timer (a poisoned row must not
// retry forever); a later mutation-triggered flush still tries it.
//
// §117: the flush loop itself now does four more things.
//   1. Single-flight: concurrent flushSync calls are serialized on a
//      module-level promise chain, and every queued caller re-loads a
//      FRESH queue once it gets its turn — two flushes can no longer
//      race the same outbox and double-send a row.
//   2. Dead-letter: a permanent 4xx (RLS rejection, malformed row —
//      anything but 408/429) is never going to succeed on retry, so
//      the entry is moved to a separate capped dead-letter list
//      instead of blocking the head of the queue forever.
//   3. Merge-aware save: the outbox is not written back from the
//      in-memory pass copy. After each pass the CURRENT stored queue
//      is re-read and only the entries this pass actually sent or
//      dropped are removed, and only while the stored row JSON still
//      matches the row JSON that was sent. A queueAdd that replaced an
//      entry mid-pass keeps its id but carries a newer row, and that
//      newer row must survive.
//   4. Multi-pass pickup: every pass re-loads the queue, so entries
//      enqueued while a flush is running get sent by the same call
//      rather than waiting for the next mutation.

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

// ---- dead-letter: permanent rejections leave the live queue ----
//
// A 4xx that is not 408/429 will fail identically on every retry, so
// keeping it at the head of the outbox blocks every write behind it.
// It is moved here instead: kept for inspection / a future replay UI,
// capped so storage cannot grow without bound (oldest dropped first).

export const SYNC_DEAD_LETTER_KEY = "feedstore-v2-sync-dead-letter-v1";

const SYNC_DEAD_LETTER_MAX = 100;

export interface DeadLetterEntry {
  entry: SyncEntry;
  status: number;
  deadAtMs: number;
}

export function loadDeadLetter(): DeadLetterEntry[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(SYNC_DEAD_LETTER_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is DeadLetterEntry => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as { entry?: unknown; status?: unknown; deadAtMs?: unknown };
      if (typeof candidate.status !== "number") return false;
      if (typeof candidate.deadAtMs !== "number") return false;
      const entry = candidate.entry;
      if (!entry || typeof entry !== "object") return false;
      return typeof (entry as { id?: unknown }).id === "string";
    });
  } catch {
    return [];
  }
}

export function saveDeadLetter(list: DeadLetterEntry[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SYNC_DEAD_LETTER_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable: the dead-letter list is advisory only */
  }
}

function appendDeadLetter(item: DeadLetterEntry): void {
  const list = loadDeadLetter();
  list.push(item);
  while (list.length > SYNC_DEAD_LETTER_MAX) list.shift();
  saveDeadLetter(list);
}

/** True for 4xx responses that retrying cannot fix. 408 (timeout) and
 *  429 (rate limit) are 4xx but explicitly retryable. */
export function isPermanentFailure(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// ---- single-flight serialization ----
//
// Every flushSync call chains onto the previous one. The stored chain
// promise is normalized so a rejection anywhere can never break it,
// and the caller gets the real result (or a safe fallback) of its own
// turn only.

let flushChain: Promise<void> = Promise.resolve();

function runSerialized<T>(task: () => Promise<T>): Promise<T> {
  const run = flushChain.then(task, task);
  flushChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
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
 *  never statically imports the client).
 *
 *  Concurrent callers are serialized (§117): a call made while another
 *  flush is in flight waits for it, then loads a fresh queue and runs,
 *  so two flushes never send the same row twice. */
export async function flushSync(
  fetchImpl: SyncFetch = fetch as unknown as SyncFetch,
  getAccessToken: () => Promise<string | null> = async () =>
    (await import("./supabaseClient")).getSyncAccessToken()
): Promise<{ flushed: number; remaining: number; deadLettered?: number }> {
  return runSerialized(() => flushSyncInner(fetchImpl, getAccessToken));
}

async function flushSyncInner(
  fetchImpl: SyncFetch,
  getAccessToken: () => Promise<string | null>
): Promise<{ flushed: number; remaining: number; deadLettered?: number }> {
  try {
    return await flushSyncPasses(fetchImpl, getAccessToken);
  } catch {
    /* never throw: the queue stays for the next attempt */
    return { flushed: 0, remaining: loadOutbox().length };
  }
}

async function flushSyncPasses(
  fetchImpl: SyncFetch,
  getAccessToken: () => Promise<string | null>
): Promise<{ flushed: number; remaining: number; deadLettered?: number }> {
  const config = getBackendConfig();
  if (!config) return { flushed: 0, remaining: loadOutbox().length };

  let accessToken: string | null;
  try {
    accessToken = await getAccessToken();
  } catch {
    return { flushed: 0, remaining: loadOutbox().length };
  }
  if (!accessToken) return { flushed: 0, remaining: loadOutbox().length };

  let flushed = 0;
  let deadLettered = 0;
  let failed = false;

  // Multi-pass: each pass re-loads the queue so entries enqueued mid-
  // flush are picked up by this same call.
  while (true) {
    const passQueue = loadOutbox();
    if (passQueue.length === 0) break;

    // What this pass actually resolved (sent 2xx, or dropped because
    // there was nothing to send), with the row JSON as it was at send
    // time — the merge step matches on it.
    const settled: { id: string; rowJson: string }[] = [];
    let passFailed = false;
    let failedId: string | null = null;
    let failedRowJson: string | null = null;
    let failedAttempts = 0;

    for (const entry of passQueue) {
      const rowJson = JSON.stringify(entry.row);
      const req = buildSyncRequest(config, entry, accessToken);
      if (!req) {
        // A delete of a row that never got a server key: nothing to send.
        settled.push({ id: entry.id, rowJson });
        continue;
      }

      let res: { ok: boolean; status: number };
      try {
        res = await fetchImpl(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body,
        });
      } catch {
        failed = true;
        passFailed = true;
        failedId = entry.id;
        failedRowJson = rowJson;
        failedAttempts = entry.attempts + 1;
        break;
      }

      if (!res.ok) {
        if (isPermanentFailure(res.status)) {
          appendDeadLetter({ entry, status: res.status, deadAtMs: Date.now() });
          console.warn("sync dead-letter", entry.table, entry.op, entry.dedupeKey, res.status);
          deadLettered++;
          settled.push({ id: entry.id, rowJson });
          continue;
        }
        failed = true;
        passFailed = true;
        failedId = entry.id;
        failedRowJson = rowJson;
        failedAttempts = entry.attempts + 1;
        break;
      }

      // §117.2: a 2xx upsert is proof the row exists remotely. Mark
      // its id seen, so a later pull that finds it absent knows it
      // was DELETED elsewhere (drop) instead of never landed (heal).
      // Only on res.ok — a failure or a dead-letter never marks.
      // Deletes never mark: a deleted row must not become "seen".
      if (entry.op === "upsert" && entry.row && typeof entry.row.id === "string") {
        if (entry.table === "orders") markSeenRemoteOrderIds([entry.row.id]);
        else if (entry.table === "weigh_ins") markSeenRemoteWeighInIds([entry.row.id]);
      }

      settled.push({ id: entry.id, rowJson });
      flushed++;
    }

    persistPass(settled, failedId, failedRowJson, failedAttempts);
    if (passFailed) break;
  }

  const remainingQueue = loadOutbox();
  if (remainingQueue.length === 0) {
    flushRetryDelayIndex = 0;
  } else if (failed && remainingQueue[0].attempts < FLUSH_RETRY_MAX_ATTEMPTS) {
    scheduleFlushRetry(fetchImpl, getAccessToken);
  }

  return {
    flushed,
    remaining: remainingQueue.length,
    ...(deadLettered > 0 ? { deadLettered } : {}),
  };
}

/** Merge-aware write-back (§117). Re-reads the stored queue instead of
 *  saving the pass copy, removes only entries this pass resolved while
 *  the stored row JSON still matches the row JSON that was sent, and
 *  bumps attempts on the retryable-failed head under the same guard —
 *  so a row replaced mid-pass (same id, newer row) survives. */
function persistPass(
  settled: { id: string; rowJson: string }[],
  failedId: string | null,
  failedRowJson: string | null,
  failedAttempts: number
): void {
  const stored = loadOutbox();
  const merged: SyncEntry[] = [];
  for (const storedEntry of stored) {
    const rowJson = JSON.stringify(storedEntry.row);
    const resolved = settled.some((s) => s.id === storedEntry.id && s.rowJson === rowJson);
    if (resolved) continue;
    if (
      failedId !== null &&
      storedEntry.id === failedId &&
      failedRowJson !== null &&
      rowJson === failedRowJson
    ) {
      merged.push({ ...storedEntry, attempts: failedAttempts });
      continue;
    }
    merged.push(storedEntry);
  }
  saveOutbox(merged);
}
