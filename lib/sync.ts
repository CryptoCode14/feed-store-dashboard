// Local-first board; sync is best-effort; last-writer-wins by updated_at.
// Local-only when unconfigured or unsigned-in. The auth UI signs in through
// getSupabaseClient(); its session lands in syncStorageKey(), and this sync
// layer picks it up without a rewrite.
//
// v1 limit: a remote DELETE only reaches devices subscribed when it happens.
// Pull-absence alone never deletes locally; a device that was offline keeps
// the stale row until it next mutates it.
//
// §117.2 qualifies that: pull-absence DOES drop a local order when the
// absence is authoritative — the pull completed (pullBoard returns null
// on ANY query error, so a merge only ever runs on a complete pull) and
// the order is either adopted (its local id IS its remote uuid, so it
// landed remotely at least once) or its mapped remote id is in the
// seen-remote set (this device confirmed the row existed). A local
// order whose mapped id was never seen is still healed when recent:
// absence there means "never landed", not "deleted elsewhere".

import type { Customer, FeedItem, FeedLine, Order, SaleRecord } from "./data";
import { feedName } from "./data";
import { enqueueSync, flushSync, feedSyncRow, purgeOutboxEntries, type SyncEntry } from "./backend";
import {
  loadSeenRemoteOrderIds,
  loadSeenRemoteWeighInIds,
  markSeenRemoteOrderIds,
  markSeenRemoteWeighInIds,
} from "./seenRemote";
import { TEST_CUSTOMER_NUMBERS } from "./testMode";
import { getSupabaseClient } from "./supabaseClient";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface WeighNotification {
  id: string;
  customerNumber: number;
  lines: { feedNumber: number; fullWeightLb: number; netLb: number }[];
  receivedAt: number;
  dismissed?: boolean;
}

export const SYNC_ID_MAP_KEY = "feedstore-v2-sync-idmap-v1";
export const SYNC_TOMBSTONE_KEY = "feedstore-v2-sync-tombstones-v1";

export interface SyncTombstone {
  table: string;
  remoteId: string;
  deletedAtMs: number;
}

const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function loadIdMap(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};

  try {
    const raw = localStorage.getItem(SYNC_ID_MAP_KEY);
    if (!raw) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch (error) {
    console.warn("loadIdMap failed", error);
    return {};
  }
}

export function saveIdMap(map: Record<string, string>): void {
  if (typeof localStorage === "undefined") return;

  try {
    localStorage.setItem(SYNC_ID_MAP_KEY, JSON.stringify(map));
  } catch (error) {
    console.warn("saveIdMap failed", error);
  }
}

function freshUuid(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch (error) {
    console.warn("freshUuid failed", error);
  }
  return `remote-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

export function ensureRemoteId(localId: string): string {
  const map = loadIdMap();
  if (map[localId]) return map[localId];

  const remoteId = freshUuid();
  map[localId] = remoteId;
  saveIdMap(map);
  return remoteId;
}

export function adoptRemoteId(remoteUuid: string): void {
  const map = loadIdMap();
  if (!(remoteUuid in map)) {
    map[remoteUuid] = remoteUuid;
    saveIdMap(map);
  }
}

export function remoteIdFor(localId: string): string | undefined {
  return loadIdMap()[localId];
}

export function dropRemoteId(localId: string): void {
  const map = loadIdMap();
  if (localId in map) {
    delete map[localId];
    saveIdMap(map);
  }
}

export function localIdForRemote(remoteUuid: string, map: Record<string, string>): string | undefined {
  if (map[remoteUuid] === remoteUuid) return remoteUuid;

  for (const [localId, remoteId] of Object.entries(map)) {
    if (remoteId === remoteUuid) return localId;
  }
  return undefined;
}

export function loadTombstones(): SyncTombstone[] {
  if (typeof localStorage === "undefined") return [];

  try {
    const raw = localStorage.getItem(SYNC_TOMBSTONE_KEY);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const now = Date.now();
    return parsed.filter((item): item is SyncTombstone => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Partial<SyncTombstone>;
      return (
        typeof candidate.table === "string" &&
        typeof candidate.remoteId === "string" &&
        typeof candidate.deletedAtMs === "number" &&
        now - candidate.deletedAtMs <= TOMBSTONE_TTL_MS
      );
    });
  } catch (error) {
    console.warn("loadTombstones failed", error);
    return [];
  }
}

export function saveTombstones(list: SyncTombstone[]): void {
  if (typeof localStorage === "undefined") return;

  try {
    localStorage.setItem(SYNC_TOMBSTONE_KEY, JSON.stringify(list));
  } catch (error) {
    console.warn("saveTombstones failed", error);
  }
}

export function recordTombstone(table: string, remoteId: string): void {
  const now = Date.now();
  const next = loadTombstones().filter(
    (entry) => !(entry.table === table && entry.remoteId === remoteId),
  );
  next.push({ table, remoteId, deletedAtMs: now });

  const pruned = next.filter((entry) => now - entry.deletedAtMs <= TOMBSTONE_TTL_MS);
  saveTombstones(pruned);
}

export function isTombstoned(table: string, remoteId: string): boolean {
  const now = Date.now();
  return loadTombstones().some(
    (entry) =>
      entry.table === table &&
      entry.remoteId === remoteId &&
      now - entry.deletedAtMs <= TOMBSTONE_TTL_MS,
  );
}

export function dropTombstone(table: string, remoteId: string): void {
  const next = loadTombstones().filter(
    (entry) => !(entry.table === table && entry.remoteId === remoteId),
  );
  saveTombstones(next);
}

/** Tombstone check against an explicit list (the merges take the list
 *  as a parameter so they stay pure and unit-testable without
 *  localStorage; isTombstoned above is the localStorage-backed twin
 *  for callers that already loaded the list). Expired entries do not
 *  count. */
function tombstonedIn(list: SyncTombstone[], table: string, remoteId: string): boolean {
  const now = Date.now();
  return list.some(
    (entry) =>
      entry.table === table &&
      entry.remoteId === remoteId &&
      now - entry.deletedAtMs <= TOMBSTONE_TTL_MS,
  );
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function parseMs(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function orderToRemoteRow(
  order: Order,
  remoteId: string,
  updatedAtIso: string,
): Record<string, unknown> {
  return {
    id: remoteId,
    customer_number: order.customerNumber,
    customer_name: order.customerName,
    customer_phone: order.customerPhone ?? "",
    customer_address: order.customerAddress ?? "",
    status: order.status,
    delivery: order.delivery,
    scheduled: order.scheduled,
    show_at: null,
    acknowledged: order.acknowledged,
    created_at: iso(order.createdAtMs ?? Date.now()),
    done_at: order.doneAtMs != null ? iso(order.doneAtMs) : null,
    updated_at: updatedAtIso,
  };
}

export function orderLinesToRemoteRows(
  order: Order,
  remoteId: string,
  updatedAtIso: string,
): Record<string, unknown>[] {
  return order.lines.map((line) => ({
    // §117.1 deterministic id: a heal re-enqueue upserts the SAME row
    // instead of minting a fresh uuid per re-enqueue (the old
    // freshUuid() here is what let a heal duplicate lines remotely).
    id: orderLineId(remoteId, line.feedNumber),
    order_id: remoteId,
    feed_number: line.feedNumber,
    qty_lb: line.qtyLb,
    price_per_lb: line.pricePerLb,
    updated_at: updatedAtIso,
  }));
}

export function captureToRemoteRow(input: {
  id: string;
  customerNumber: number;
  feedNumber: number;
  tareLb: number | null;
  fullWeightLb: number;
  netLb: number;
  orderRemoteId: string | null;
  createdAtMs: number;
  updatedAtIso: string;
}): Record<string, unknown> {
  return {
    id: input.id,
    customer_number: input.customerNumber,
    feed_number: input.feedNumber,
    tare_lb: input.tareLb,
    full_weight_lb: input.fullWeightLb,
    net_lb: input.netLb,
    created_at: iso(input.createdAtMs),
    order_id: input.orderRemoteId,
    updated_at: input.updatedAtIso,
  };
}

export function weighInToRemoteRow(input: {
  id: string;
  customerNumber: number;
  orderRemoteId: string | null;
  receivedAtMs: number;
  tareLb: number | null;
}): Record<string, unknown> {
  return {
    id: input.id,
    order_id: input.orderRemoteId,
    customer_number: input.customerNumber,
    received_at: iso(input.receivedAtMs),
    tare_lb: input.tareLb,
  };
}

export function weighInLinesToRemoteRows(
  weighInId: string,
  lines: { feedNumber: number; feedName: string; fullWeightLb: number; netLb: number; pricePerLb: number }[],
): Record<string, unknown>[] {
  return lines.map((line) => ({
    id: freshUuid(),
    weigh_in_id: weighInId,
    feed_number: line.feedNumber,
    feed_name: line.feedName,
    full_weight_lb: line.fullWeightLb,
    net_lb: line.netLb,
    price_per_lb: line.pricePerLb,
    amount: line.netLb * line.pricePerLb,
  }));
}

export interface FeedLineRef { feedNumber: number; feedName: string; pricePerLb: number; }
export function enqueueFeedUpserts(lines: FeedLineRef[]): void {
  try {
    const seen = new Set<number>();
    for (const line of lines) {
      if (seen.has(line.feedNumber)) continue;
      seen.add(line.feedNumber);
      enqueueSync("feeds", feedSyncRow(line), {
        op: "upsert",
        dedupeKey: `feed-${line.feedNumber}`,
        onConflict: "ignore",
      });
    }
  } catch (error) {
    console.warn("enqueueFeedUpserts failed", error);
  }
}

export function enqueueOrderSync(order: Order, updatedAtIso?: string): string | null {
  return enqueueOrderRows(order, updatedAtIso, true);
}

/**
 * §117.1 heal path: feeds-first + order upsert + line upserts, with NO
 * delete-lines entry. A heal re-enqueues an order whose remote lines
 * are a SUBSET of the local lines (line win) or absent entirely
 * (missing-remote win), so there is nothing to delete — and the delete
 * is the corruption vector: queueAdd's dedupe-replace puts a
 * re-enqueued line in the OLD line's slot while the new delete is
 * APPENDED after it, so a heal landing mid-flush-pass leaves the
 * surviving queue [line, delete] — inverted. The next pass then sends
 * the line first (transient duplicate with fresh uuids) and the delete
 * second (transient zero), and the tie never advances, so the next
 * pull heals again: a self-sustaining loop (verified live, §117.1).
 * With deterministic line ids (orderLineId) the re-enqueue upserts
 * the same rows, and without the delete there is no delete→re-post
 * gap to manufacture new deficits. Callers: applyPulled for
 * localOrderWins / localLineWins / localMissingRemoteWins.
 */
export function enqueueOrderHeal(order: Order, updatedAtIso?: string): string | null {
  return enqueueOrderRows(order, updatedAtIso, false);
}

function enqueueOrderRows(order: Order, updatedAtIso: string | undefined, includeDelete: boolean): string | null {
  try {
    const remoteId = ensureRemoteId(order.id);
    const stamp = updatedAtIso ?? new Date().toISOString();

    // feeds first so the line upserts never hit the feed FK
    enqueueFeedUpserts(order.lines);

    const orderEntry = enqueueSync("orders", orderToRemoteRow(order, remoteId, stamp), {
      op: "upsert",
      dedupeKey: `order-${order.id}`,
    });
    if (!orderEntry) return null;

    if (includeDelete) {
      // Mutation path only (initial send / status / weigh re-enqueue):
      // the delete is what removes a line dropped by a line edit, and
      // no caller today ever shrinks an order's lines (every
      // re-enqueue carries the identical line set), so it is
      // belt-and-braces for a future editor, not a live need. It
      // carries a dedupeKey so repeated enqueues coalesce to one
      // delete instead of accumulating, and queueAdd (§117.1) enforces
      // delete-before-lines for the order, so a re-enqueue landing
      // mid-flush-pass can never invert it into [line, delete].
      enqueueSync("order_lines", {}, {
        op: "delete",
        dedupeKey: `order-lines-delete-${remoteId}`,
        deleteKey: { column: "order_id", value: remoteId },
      });
    }

    const lineRows = orderLinesToRemoteRows(order, remoteId, stamp);
    for (const row of lineRows) {
      enqueueSync("order_lines", row, {
        op: "upsert",
        dedupeKey: `order-line-${remoteId}-${row.feed_number}`,
      });
    }

    return remoteId;
  } catch (error) {
    console.warn("enqueueOrderSync failed", error);
    return null;
  }
}
export function enqueueOrderDelete(localId: string): boolean {
  try {
    const remoteId = remoteIdFor(localId);
    if (!remoteId) return false;

    recordTombstone("orders", remoteId);
    dropRemoteId(localId);
    enqueueSync("orders", {}, {
      op: "delete",
      deleteKey: { column: "id", value: remoteId },
    });
    return true;
  } catch (error) {
    console.warn("enqueueOrderDelete failed", error);
    return false;
  }
}

export function enqueueCaptureSync(input: {
  id: string;
  customerNumber: number;
  feedNumber: number;
  tareLb: number | null;
  fullWeightLb: number;
  netLb: number;
  orderLocalId: string | null;
  createdAtMs: number;
  updatedAtIso: string;
  feedName?: string;
  pricePerLb?: number;
}): void {
  try {
    const orderRemoteId = input.orderLocalId ? remoteIdFor(input.orderLocalId) ?? null : null;

    if (input.feedName !== undefined && input.pricePerLb !== undefined) {
      enqueueFeedUpserts([{ feedNumber: input.feedNumber, feedName: input.feedName, pricePerLb: input.pricePerLb }]);
    }

    enqueueSync(
      "captures",
      captureToRemoteRow({
        id: input.id,
        customerNumber: input.customerNumber,
        feedNumber: input.feedNumber,
        tareLb: input.tareLb,
        fullWeightLb: input.fullWeightLb,
        netLb: input.netLb,
        orderRemoteId,
        createdAtMs: input.createdAtMs,
        updatedAtIso: input.updatedAtIso,
      }),
      {
        op: "upsert",
        dedupeKey: `capture-${input.id}`,
      },
    );
  } catch (error) {
    console.warn("enqueueCaptureSync failed", error);
  }
}
export function enqueueWeighInSync(input: {
  id: string;
  customerNumber: number;
  orderLocalId: string | null;
  receivedAtMs: number;
  tareLb: number | null;
  lines: { feedNumber: number; feedName: string; fullWeightLb: number; netLb: number; pricePerLb: number }[];
}): void {
  try {
    if (!isUuid(input.id)) return;

    const orderRemoteId = input.orderLocalId ? remoteIdFor(input.orderLocalId) ?? null : null;

    // Feeds first. The live schema has no FK on weigh_in_lines.feed_number
    // (verified 2026-11-29 via pg_constraint), but feeds-first is kept so the
    // invariant holds uniformly: a writer never references a feed it did not enqueue.
    enqueueFeedUpserts(input.lines);

    enqueueSync(
      "weigh_ins",
      weighInToRemoteRow({
        id: input.id,
        customerNumber: input.customerNumber,
        orderRemoteId,
        receivedAtMs: input.receivedAtMs,
        tareLb: input.tareLb,
      }),
      {
        op: "upsert",
        dedupeKey: `weigh-in-${input.id}`,
      },
    );

    for (const line of input.lines) {
      enqueueSync(
        "weigh_in_lines",
        weighInLinesToRemoteRows(input.id, [line])[0],
        {
          op: "upsert",
          dedupeKey: `weigh-in-line-${input.id}-${line.feedNumber}`,
        },
      );
    }
  } catch (error) {
    console.warn("enqueueWeighInSync failed", error);
  }
}
export function enqueueFeedDeleteSync(feedNumber: number): void {
  try {
    recordTombstone("feeds", String(feedNumber));
    enqueueSync("feeds", {}, {
      op: "delete",
      deleteKey: { column: "feed_number", value: feedNumber },
    });
  } catch (error) {
    console.warn("enqueueFeedDeleteSync failed", error);
  }
}

// ---------------------------------------------------------------------------
// Test clear (§117.1, Westin 2026-11-29): remove EVERYTHING test from
// Supabase in one action. Direct deletes through the Supabase client,
// NOT the outbox: the old clear enqueued its deletes into the same
// outbox, so a poisoned head stranded them too and they never landed.
// Direct deletes land even with a stuck queue. The outbox deletes are
// still enqueued (the fallback if a direct delete fails), but the
// queued UPSERTS for test data are purged first, so a stale upsert
// can never resurrect a row the clear just deleted — and a poisoned
// head that IS a test upsert stops blocking the queue.
// ---------------------------------------------------------------------------

export interface TestClearRemoteInput {
  /** Remote uuids of test orders known on this device (id map). */
  testOrderRemoteIds: string[];
  /** Remote uuids of remaining REAL orders. A real order can share a
   *  test customer number (per-day sequence, or sent from the filled
   *  test form), so rows linked to these ids are kept even when the
   *  customer number matches. */
  keepOrderRemoteIds: string[];
  /** Test customer numbers whose customer rows go (caller's guard:
   *  only those with no remaining real order). */
  removeCustomerNumbers: number[];
  /** Test feed numbers to remove (caller's guard: not in use by any
   *  remaining order, any status — a feed delete fails the FK while
   *  any order line references it). */
  removeFeedNumbers: number[];
}

export interface TestClearRemoteResult {
  deleted: Record<string, number>;
  errors: string[];
}

interface TestRowRef {
  id: string;
  order_id?: string | null;
  customer_number?: number;
}

async function fetchTestRefs(
  client: SupabaseClient,
  table: string,
  columns: string,
  errors: string[],
): Promise<TestRowRef[]> {
  try {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .in("customer_number", [...TEST_CUSTOMER_NUMBERS]);
    if (error) {
      errors.push(`${table} fetch: ${error.message}`);
      return [];
    }
    return Array.isArray(data) ? (data as unknown as TestRowRef[]) : [];
  } catch (err) {
    errors.push(`${table} fetch threw: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

async function deleteByIds(
  client: SupabaseClient,
  table: string,
  column: string,
  ids: (string | number)[],
  deleted: Record<string, number>,
  errors: string[],
): Promise<void> {
  if (ids.length === 0) return;
  try {
    const { error } = await client.from(table).delete().in(column, ids);
    if (error) {
      errors.push(`${table} delete: ${error.message}`);
      return;
    }
    deleted[table] = (deleted[table] ?? 0) + ids.length;
  } catch (err) {
    errors.push(`${table} delete threw: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Deletes every test row from Supabase, in FK-safe order (verified
 * live 2026-11-29: order_lines / sale_lines / weigh_in_lines cascade,
 * captures do NOT — order delete SET NULLs them — and feed deletes
 * fail while any line references the feed, so lines, sales and
 * captures go before feeds). Best-effort per table: one table's
 * failure is recorded and the rest still run. Never throws.
 *
 * Discovery keys off customer numbers 901-903 (the test reservation),
 * NOT just the local id map: a test order stranded by another device
 * (Westin's 901, whose remote uuid this device never saw) is still
 * found and removed. The keep-set is what protects a real order that
 * shares a test customer number.
 */
export async function deleteTestRowsRemote(
  client: SupabaseClient,
  input: TestClearRemoteInput,
): Promise<TestClearRemoteResult> {
  const deleted: Record<string, number> = {};
  const errors: string[] = [];
  try {
    const keep = new Set(input.keepOrderRemoteIds);

    const orderRefs = await fetchTestRefs(client, "orders", "id", errors);
    const testOrderIds = [...new Set([
      ...input.testOrderRemoteIds,
      ...orderRefs.map((r) => r.id),
    ])].filter((id) => !keep.has(id));

    const saleRefs = await fetchTestRefs(client, "sales", "id,order_id", errors);
    const testSaleIds = saleRefs
      .filter((r) => !(typeof r.order_id === "string" && keep.has(r.order_id)))
      .map((r) => r.id);

    const weighInRefs = await fetchTestRefs(client, "weigh_ins", "id,order_id", errors);
    const testWeighInIds = weighInRefs
      .filter((r) => !(typeof r.order_id === "string" && keep.has(r.order_id)))
      .map((r) => r.id);

    const captureRefs = await fetchTestRefs(client, "captures", "id,order_id", errors);
    const testCaptureIds = captureRefs
      .filter((r) => !(typeof r.order_id === "string" && keep.has(r.order_id)))
      .map((r) => r.id);

    // FK-safe order: children before parents, feeds last.
    await deleteByIds(client, "sale_lines", "sale_id", testSaleIds, deleted, errors);
    await deleteByIds(client, "sales", "id", testSaleIds, deleted, errors);
    await deleteByIds(client, "weigh_in_lines", "weigh_in_id", testWeighInIds, deleted, errors);
    await deleteByIds(client, "weigh_ins", "id", testWeighInIds, deleted, errors);
    await deleteByIds(client, "captures", "id", testCaptureIds, deleted, errors);
    await deleteByIds(client, "order_lines", "order_id", testOrderIds, deleted, errors);
    await deleteByIds(client, "orders", "id", testOrderIds, deleted, errors);
    await deleteByIds(client, "customers", "customer_number", input.removeCustomerNumbers, deleted, errors);
    await deleteByIds(client, "feeds", "feed_number", input.removeFeedNumbers, deleted, errors);
  } catch (err) {
    errors.push(`clear threw: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { deleted, errors };
}

export interface TestPurgeContext {
  testOrderRemoteIds: ReadonlySet<string>;
  testCustomerNumbers: readonly number[];
  removedFeedNumbers: readonly number[];
  testSaleIds: ReadonlySet<string>;
  testWeighInIds: ReadonlySet<string>;
}

/**
 * True for a queued UPSERT that would re-create test data the clear
 * just deleted. Deletes are never purged: they are the fallback that
 * re-deletes if a direct delete failed. A real order sharing a test
 * customer number is safe: its order upsert carries its own remote
 * uuid (not in testOrderRemoteIds) and its sale carries its own id.
 */
export function isTestSyncEntry(entry: SyncEntry, ctx: TestPurgeContext): boolean {
  if (entry.op !== "upsert") return false;
  const row = entry.row as Record<string, unknown>;
  switch (entry.table) {
    case "orders":
      return typeof row.id === "string" && ctx.testOrderRemoteIds.has(row.id);
    case "order_lines":
      return typeof row.order_id === "string" && ctx.testOrderRemoteIds.has(row.order_id);
    case "captures":
    case "weigh_ins":
    case "customers":
      return (
        typeof row.customer_number === "number" &&
        ctx.testCustomerNumbers.includes(row.customer_number)
      );
    case "weigh_in_lines":
      return typeof row.weigh_in_id === "string" && ctx.testWeighInIds.has(row.weigh_in_id);
    case "feeds":
      return (
        typeof row.feed_number === "number" && ctx.removedFeedNumbers.includes(row.feed_number)
      );
    case "sales":
      return (
        (typeof row.id === "string" && ctx.testSaleIds.has(row.id)) ||
        (typeof row.customer_number === "number" &&
          ctx.testCustomerNumbers.includes(row.customer_number))
      );
    case "sale_lines":
      return typeof row.sale_id === "string" && ctx.testSaleIds.has(row.sale_id);
    default:
      return false;
  }
}

export function purgeTestOutboxEntries(ctx: TestPurgeContext): number {
  return purgeOutboxEntries((entry) => isTestSyncEntry(entry, ctx));
}


export type PriceLookup = (feedNumber: number) => { feedName: string; pricePerLb: number } | undefined;

export type RemoteOrderStatus = "incoming" | "weighing" | "ready" | "done";

export interface RemoteOrderRow {
  id: string;
  customer_number: number;
  customer_name: string;
  customer_phone: string;
  customer_address: string;
  status: string;
  delivery: boolean;
  scheduled: boolean;
  show_at: string | null;
  acknowledged: boolean;
  created_at: string;
  done_at: string | null;
  updated_at: string;
}

export interface RemoteOrderLineRow {
  id: string;
  order_id: string;
  feed_number: number;
  qty_lb: number;
  price_per_lb: number;
  updated_at: string;
}

export interface RemoteCaptureRow {
  id: string;
  customer_number: number;
  feed_number: number;
  tare_lb: number | null;
  full_weight_lb: number;
  net_lb: number;
  created_at: string;
  order_id: string | null;
  updated_at: string;
}

export interface RemoteFeedRow {
  feed_number: number;
  feed_name: string;
  price_per_lb: number;
  updated_at: string;
}

export interface RemoteCustomerRow {
  customer_number: number;
  name: string;
  phone: string;
  address: string;
  first_seen_at: string;
  last_seen_at: string;
}

export interface RemoteSaleRow {
  id: string;
  order_id: string | null;
  customer_number: number;
  customer_name: string;
  customer_phone: string;
  customer_address: string;
  delivery: boolean;
  total_amount: number;
  rung_up_at: string;
  day: string;
}

export interface RemoteSaleLineRow {
  id: string;
  sale_id: string;
  feed_number: number;
  feed_name: string;
  qty_lb: number;
  price_per_lb: number;
  amount: number;
}

export interface RemoteWeighInRow {
  id: string;
  order_id: string | null;
  customer_number: number;
  received_at: string;
  tare_lb: number | null;
}

export interface RemoteWeighInLineRow {
  id: string;
  weigh_in_id: string;
  feed_number: number;
  feed_name: string;
  full_weight_lb: number;
  net_lb: number;
  price_per_lb: number;
  amount: number;
}

const ORDER_STATUS_VALUES: readonly RemoteOrderStatus[] = ["incoming", "weighing", "ready", "done"];

function normalizeOrderStatus(value: string | null | undefined): RemoteOrderStatus {
  if (typeof value === "string" && (ORDER_STATUS_VALUES as readonly string[]).includes(value)) {
    return value as RemoteOrderStatus;
  }
  return "incoming";
}

function finiteNumber(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function optionalNumber(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function compareCaptures(a: RemoteCaptureRow, b: RemoteCaptureRow): number {
  const aCreated = parseMs(a.created_at) ?? 0;
  const bCreated = parseMs(b.created_at) ?? 0;
  if (aCreated !== bCreated) return aCreated - bCreated;
  const aUpdated = parseMs(a.updated_at) ?? 0;
  const bUpdated = parseMs(b.updated_at) ?? 0;
  return aUpdated - bUpdated;
}

function indexByKey<T>(items: T[], key: (item: T) => string | null | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const value = key(item);
    if (value === null || value === undefined || value === "") continue;
    const bucket = map.get(value);
    if (bucket) bucket.push(item);
    else map.set(value, [item]);
  }
  return map;
}

export function capturedLinesFromCaptures(
  orderLines: FeedLine[],
  captures: RemoteCaptureRow[],
  priceLookup: PriceLookup
): FeedLine[] | undefined {
  if (!captures || captures.length === 0) return undefined;

  const latestByFeed = new Map<number, RemoteCaptureRow>();
  for (const capture of captures) {
    if (typeof capture.feed_number !== "number" || !Number.isFinite(capture.feed_number)) continue;
    const current = latestByFeed.get(capture.feed_number);
    if (!current || compareCaptures(capture, current) >= 0) {
      latestByFeed.set(capture.feed_number, capture);
    }
  }
  if (latestByFeed.size === 0) return undefined;

  const orderLineByFeed = new Map<number, FeedLine>();
  for (const line of orderLines) {
    if (!orderLineByFeed.has(line.feedNumber)) orderLineByFeed.set(line.feedNumber, line);
  }

  const result: FeedLine[] = [];
  latestByFeed.forEach((capture, feedNumber) => {
    const orderLine = orderLineByFeed.get(feedNumber);
    const price = priceLookup(feedNumber);
    result.push({
      feedNumber,
      feedName: orderLine?.feedName ?? price?.feedName ?? feedName(feedNumber),
      qtyLb: finiteNumber(capture.net_lb),
      pricePerLb: orderLine?.pricePerLb ?? price?.pricePerLb ?? 0,
    });
  });

  result.sort((a, b) => a.feedNumber - b.feedNumber);
  return result;
}

export function remoteOrderToLocal(
  row: RemoteOrderRow,
  lines: RemoteOrderLineRow[],
  captures: RemoteCaptureRow[],
  priceLookup: PriceLookup
): Order {
  const now = Date.now();
  const createdAtMs = parseMs(row.created_at) ?? now;
  const updatedAtMs = parseMs(row.updated_at) ?? createdAtMs;
  const doneAtMs = row.done_at ? parseMs(row.done_at) : undefined;
  const ageMin = Math.max(0, Math.floor((now - createdAtMs) / 60000));
  const doneMinAgo =
    doneAtMs !== undefined ? Math.max(0, Math.floor((now - doneAtMs) / 60000)) : undefined;

  const orderLines: FeedLine[] = [];
  for (const line of lines) {
    if (line.order_id !== row.id) continue;
    const price = priceLookup(line.feed_number);
    orderLines.push({
      feedNumber: line.feed_number,
      feedName: price?.feedName ?? feedName(line.feed_number),
      qtyLb: finiteNumber(line.qty_lb),
      pricePerLb: finiteNumber(line.price_per_lb),
    });
  }
  orderLines.sort((a, b) => a.feedNumber - b.feedNumber);

  const orderCaptures: RemoteCaptureRow[] = [];
  for (const capture of captures) {
    if (capture.order_id !== row.id) continue;
    orderCaptures.push(capture);
  }
  orderCaptures.sort(compareCaptures);

  const capturedLines = capturedLinesFromCaptures(orderLines, orderCaptures, priceLookup);

  let tareLb: number | undefined;
  let fullWeightLb: number | undefined;
  let netLb: number | undefined;
  if (orderCaptures.length > 0) {
    const firstCapture = orderCaptures[0];
    const lastCapture = orderCaptures[orderCaptures.length - 1];
    tareLb = optionalNumber(firstCapture.tare_lb);
    fullWeightLb = optionalNumber(lastCapture.full_weight_lb);
    netLb = orderCaptures.reduce((sum, capture) => sum + finiteNumber(capture.net_lb), 0);
  }

  return {
    id: row.id,
    customerNumber: finiteNumber(row.customer_number),
    customerName: row.customer_name ?? "",
    ...(row.customer_phone ? { customerPhone: row.customer_phone } : {}),
    ...(row.customer_address ? { customerAddress: row.customer_address } : {}),
    status: normalizeOrderStatus(row.status),
    delivery: row.delivery === true,
    scheduled: row.scheduled === true,
    acknowledged: row.acknowledged === true,
    lines: orderLines,
    ...(capturedLines ? { capturedLines } : {}),
    createdAtMs,
    updatedAtMs,
    ...(doneAtMs !== undefined ? { doneAtMs } : {}),
    ageMin,
    ...(doneMinAgo !== undefined ? { doneMinAgo } : {}),
    ...(tareLb !== undefined ? { tareLb } : {}),
    ...(fullWeightLb !== undefined ? { fullWeightLb } : {}),
    ...(netLb !== undefined ? { netLb } : {}),
  };
}

export interface CaptureHealInput {
  orderLocalId: string;
  customerNumber: number;
  feedNumber: number;
  tareLb: number | null;
  fullWeightLb: number;
  netLb: number;
  createdAtMs: number;
  updatedAtIso: string;
}

// A local order with no remote row is healed only when it was created/modified
// within this window; an older order absent remotely was most likely deleted by
// another device, and healing it would resurrect a deleted order (pull-absence
// alone never deletes locally, so a stale device keeps showing it locally anyway).
export const MISSING_REMOTE_HEAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function healHash32(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995) >>> 0;
    h ^= h >>> 15;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

// Deterministic uuid from a namespaced source string. Repeated heals
// must upsert the SAME row id, not mint duplicate rows.
export function deterministicUuid(source: string): string {
  let hex = [
    healHash32(source, 0x811c9dc5),
    healHash32(source, 0x9e3779b9),
    healHash32(source, 0x85ebca6b),
    healHash32(source, 0xc2b2ae35),
  ]
    .map((part) => part.toString(16).padStart(8, "0"))
    .join("");

  hex = `${hex.slice(0, 12)}4${hex.slice(13, 16)}8${hex.slice(17)}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Deterministic uuid for a healed capture row. Repeated heals before the
// capture lands must upsert the SAME row id, not mint duplicate capture rows.
export function healCaptureId(orderRemoteId: string, feedNumber: number): string {
  return deterministicUuid(`capture-heal:${orderRemoteId}:${feedNumber}`);
}

// §117.1 deterministic uuid for an order line row, from (order, feed).
// The line heal re-enqueues the same (order, feed) pair on every pull
// while the tie holds, so the row id must be stable across re-enqueues:
// a re-enqueue UPDATES the same row (merge-duplicates) instead of
// delete + reinsert with a fresh uuid, which is what let the old heal
// loop transiently duplicate lines. Distinct namespace from
// healCaptureId, so a line id can never collide with a capture id.
export function orderLineId(orderRemoteId: string, feedNumber: number): string {
  return deterministicUuid(`order-line:${orderRemoteId}:${feedNumber}`);
}
export function mergeOrders(
  local: Order[],
  remoteOrders: RemoteOrderRow[],
  remoteLines: RemoteOrderLineRow[],
  remoteCaptures: RemoteCaptureRow[],
  idMap: Record<string, string>,
  tombstones: SyncTombstone[],
  priceLookup: PriceLookup,
  seenRemoteOrderIds: Set<string> = new Set()
): {
  orders: Order[];
  idMap: Record<string, string>;
  localWins: Order[];
  lineWins: Order[];
  missingRemoteWins: Order[];
  captureWins: CaptureHealInput[];
  droppedIds: string[];
} {
  const nextIdMap: Record<string, string> = { ...idMap };
  const working: Order[] = local.slice();
  const linesByOrder = indexByKey(remoteLines, (line) => line.order_id);
  const capturesByOrder = indexByKey(remoteCaptures, (capture) => capture.order_id);

  const localIndexById = new Map<string, number>();
  working.forEach((order, index) => {
    if (!localIndexById.has(order.id)) localIndexById.set(order.id, index);
  });

  const localWins: Order[] = [];
  const lineWins: Order[] = [];
  const missingRemoteWins: Order[] = [];
  const captureWins: CaptureHealInput[] = [];
  const adopted: { order: Order; createdAtMs: number }[] = [];

  for (const row of remoteOrders) {
    if (!row || typeof row.id !== "string" || row.id === "") continue;
    if (tombstonedIn(tombstones, "orders", row.id)) continue;

    const lines = linesByOrder.get(row.id) ?? [];
    const captures = capturesByOrder.get(row.id) ?? [];

    const mappedLocalId = localIdForRemote(row.id, nextIdMap);
    const matchedIndex = mappedLocalId !== undefined ? localIndexById.get(mappedLocalId) : undefined;

    if (matchedIndex !== undefined) {
      const current = working[matchedIndex];
      const remoteUpdatedAtMs = parseMs(row.updated_at) ?? 0;
      const localUpdatedAtMs = current.updatedAtMs ?? 0;

      if (remoteUpdatedAtMs < localUpdatedAtMs) {
        localWins.push(current);

        // The local copy survives; heal a missing single-line capture only.
        // The caller reuses the order's existing stamp, never a fresh one.
        const captured = current.capturedLines;
        if (captured?.length === 1 && captures.length === 0) {
          captureWins.push({
            orderLocalId: current.id,
            customerNumber: current.customerNumber,
            feedNumber: captured[0].feedNumber,
            tareLb: current.tareLb ?? null,
            fullWeightLb: current.fullWeightLb ?? 0,
            netLb: captured[0].qtyLb,
            createdAtMs: current.createdAtMs ?? Date.now(),
            updatedAtIso: iso(current.updatedAtMs ?? current.createdAtMs ?? Date.now()),
          });
        }

        continue;
      }

      if (remoteUpdatedAtMs === localUpdatedAtMs) {
        // Tie: same version on both sides. The common case is this
        // device's own echo, or a row this device already adopted —
        // its local updatedAtMs IS the remote updated_at, so the next
        // pull always ties. Treating a tie as a local win used to heal
        // it with a FRESH stamp, which re-wrote the row with a newer
        // timestamp; every other device then adopted the stale values
        // and healed in turn, so the order's updated_at ratcheted up
        // forever and a genuinely newer change from another device
        // (a phone's mark-done) was out-stamped and reverted (§116.16
        // probe: the done upsert landed, then "weighing" kept
        // re-appearing with a newer updated_at). A tie now keeps the
        // local copy and never re-stamps the order row: the local
        // values are already on the remote row. Missing LINES are the
        // exception (§117 lineWins below): they are re-enqueued with
        // the order's EXISTING stamp, which cannot ratchet. Only a
        // strictly newer local copy re-enqueues the order row with a
        // fresh stamp. Same-millisecond divergent writes stay split
        // until one side writes a newer stamp.
        if (lines.length < current.lines.length) {
          // Tie-only line heal: when local is strictly newer, localWins
          // already re-enqueues the order and its lines. The caller reuses
          // the order's existing stamp, so this cannot ratchet.
          lineWins.push(current);
        }

        const captured = current.capturedLines;
        if (captured?.length === 1 && captures.length === 0) {
          captureWins.push({
            orderLocalId: current.id,
            customerNumber: current.customerNumber,
            feedNumber: captured[0].feedNumber,
            tareLb: current.tareLb ?? null,
            fullWeightLb: current.fullWeightLb ?? 0,
            netLb: captured[0].qtyLb,
            createdAtMs: current.createdAtMs ?? Date.now(),
            updatedAtIso: iso(current.updatedAtMs ?? current.createdAtMs ?? Date.now()),
          });
        }

        continue;
      }

      working[matchedIndex] = {
        ...remoteOrderToLocal(row, lines, captures, priceLookup),
        id: current.id,
      };
      continue;
    }

    const adoptedOrder = remoteOrderToLocal(row, lines, captures, priceLookup);
    nextIdMap[adoptedOrder.id] = row.id;
    adopted.push({ order: adoptedOrder, createdAtMs: parseMs(row.created_at) ?? 0 });
  }

  // Missing-remote detection: a recent local order with no remote row was
  // stranded by a lost outbox entry. An order that was never synced has no
  // mapped id and is healed when recent, which restores stranded orders.
  // §117.1: an ADOPTED order is never healed. An adopted order's local
  // id IS its remote uuid (remoteOrderToLocal), recorded in the id map
  // as an identity entry (map[id] === id) — so it landed remotely at
  // least once, and its absence now means it was DELETED elsewhere
  // (a clear from another device), not stranded. Healing it would
  // resurrect the delete on every pull (seen live: a fresh profile
  // adopted Westin's stranded 901, and its heal would have re-created
  // the row the clear just deleted). A locally-created order has a
  // different mapped id (or none) and is still healed: the creating
  // device's own clear removes the local copy too, so it cannot heal
  // its own delete. Note the id alone cannot distinguish: the New
  // order form mints bare-uuid ids for real orders as well.
  //
  // §117.2: "never healed" was not enough — the adopted order was
  // KEPT locally forever, because this loop only ever decided heal
  // vs keep, and the merge has no drop path (proven live 2026-11-30:
  // front cleared, TV still showed all 3 test tickets after 60 s
  // with no reload, realtime DELETEs arriving and pulls finishing).
  // An adopted order absent remotely after a complete pull is now
  // DROPPED: removed from the merged list and its id-map entry
  // deleted, so the store (which replaces state with the merged
  // list) drops it with no reload. Same for a locally-created order
  // whose mapped remote id is in the seen-remote set: this device
  // confirmed the row existed, so its absence means another device
  // deleted it, and healing it would resurrect that delete on every
  // pull. A mapped id NEVER seen is still healed when recent — the
  // row may never have landed, which is the §117 heal case (Westin's
  // random order). The drop only ever runs inside mergeOrders, which
  // pullBoard calls only after ALL nine SELECTs succeed, so a failed
  // or partial pull can never drop anything.
  const remoteIds = new Set(remoteOrders.map((r) => r.id));
  const droppedIds: string[] = [];
  for (const order of local) {
    const mappedId = nextIdMap[order.id];
    if (mappedId !== undefined && remoteIds.has(mappedId)) continue;
    if (mappedId !== undefined && tombstonedIn(tombstones, "orders", mappedId)) continue;
    if (mappedId === order.id) {
      // Adopted: the row landed remotely at least once and is gone now.
      droppedIds.push(order.id);
      delete nextIdMap[order.id];
      continue;
    }
    if (mappedId !== undefined && seenRemoteOrderIds.has(mappedId)) {
      // Locally created, but this device confirmed the row existed
      // remotely (flush 2xx or an earlier pull saw it) and it is gone
      // now: deleted elsewhere. Drop, never heal — healing would
      // resurrect the other device's clear on every pull.
      droppedIds.push(order.id);
      delete nextIdMap[order.id];
      continue;
    }
    if (Date.now() - (order.updatedAtMs ?? order.createdAtMs ?? 0) > MISSING_REMOTE_HEAL_WINDOW_MS) continue;
    missingRemoteWins.push(order);
  }

  adopted.sort((a, b) => b.createdAtMs - a.createdAtMs);

  const dropped = new Set(droppedIds);
  return {
    orders: [...adopted.map((entry) => entry.order), ...working.filter((order) => !dropped.has(order.id))],
    idMap: nextIdMap,
    localWins,
    lineWins,
    missingRemoteWins,
    captureWins,
    droppedIds,
  };
}
export function mergeFeeds(
  local: FeedItem[],
  remote: RemoteFeedRow[],
  tombstones: SyncTombstone[]
): { feeds: FeedItem[]; localWins: FeedItem[] } {
  const working: FeedItem[] = local.slice();
  const localIndexByFeedNumber = new Map<number, number>();
  working.forEach((feed, index) => {
    if (!localIndexByFeedNumber.has(feed.feedNumber)) localIndexByFeedNumber.set(feed.feedNumber, index);
  });

  const localWins: FeedItem[] = [];

  for (const row of remote) {
    if (!row || typeof row.feed_number !== "number" || !Number.isFinite(row.feed_number)) continue;
    if (tombstonedIn(tombstones, "feeds", String(row.feed_number))) continue;

    const remoteUpdatedAtMs = parseMs(row.updated_at) ?? 0;
    const matchedIndex = localIndexByFeedNumber.get(row.feed_number);

    if (matchedIndex === undefined) {
      const updatedAtMs = parseMs(row.updated_at);
      const adopted: FeedItem = {
        feedNumber: row.feed_number,
        feedName: row.feed_name ?? feedName(row.feed_number),
        pricePerLb: finiteNumber(row.price_per_lb),
        ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
      };
      localIndexByFeedNumber.set(row.feed_number, working.length);
      working.push(adopted);
      continue;
    }

    const current = working[matchedIndex];
    const localUpdatedAtMs = current.updatedAtMs ?? 0;
    if (remoteUpdatedAtMs < localUpdatedAtMs) {
      localWins.push(current);
      continue;
    }

    if (remoteUpdatedAtMs === localUpdatedAtMs) {
      // Tie: same version on both sides — keep the local copy and
      // heal nothing. See mergeOrders: healing a tie with a fresh
      // stamp re-writes the row with a newer timestamp and every
      // device heals in turn, ratcheting updated_at forever and
      // out-stamping a genuinely newer change from another device.
      continue;
    }

    const updatedAtMs = parseMs(row.updated_at);
    working[matchedIndex] = {
      feedNumber: row.feed_number,
      feedName: row.feed_name ?? feedName(row.feed_number),
      pricePerLb: finiteNumber(row.price_per_lb),
      ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
    };
  }

  return { feeds: working, localWins };
}

// ---------------------------------------------------------------------------
// Customers, sales and weigh-in notifications (pure merges)
// ---------------------------------------------------------------------------

/**
 * Customer master data is last-write-wins on `last_seen_at`, but only the
 * descriptive fields travel: orderCount / totalSpent are local aggregates the
 * remote row does not carry, so they are never zeroed for a known customer.
 */
export function mergeCustomers(local: Customer[], remote: RemoteCustomerRow[], tombstones: SyncTombstone[] = []): Customer[] {
  const remoteByNumber = new Map<number, RemoteCustomerRow>();
  for (const row of remote ?? []) {
    const customerNumber = Number(row.customer_number);
    if (!Number.isFinite(customerNumber)) continue;
    // A customer this device deleted (test clear) stays deleted even
    // when the remote delete has not flushed yet.
    if (tombstonedIn(tombstones, "customers", String(customerNumber))) continue;
    remoteByNumber.set(customerNumber, row);
  }

  const out: Customer[] = [];
  const matched = new Set<number>();

  for (const customer of local ?? []) {
    const row = remoteByNumber.get(customer.customerNumber);
    if (!row) {
      out.push(customer);
      continue;
    }
    matched.add(customer.customerNumber);

    const remoteSeen = Number(parseMs(row.last_seen_at));
    const localSeen = Number(customer.lastSeenAtMs) || 0;

    if (Number.isFinite(remoteSeen) && remoteSeen > localSeen) {
      out.push({
        ...customer,
        name: row.name ?? customer.name,
        phone: row.phone ?? customer.phone,
        address: row.address ?? customer.address,
        lastSeenAtMs: remoteSeen,
      });
    } else {
      out.push(customer);
    }
  }

  for (const [customerNumber, row] of remoteByNumber) {
    if (matched.has(customerNumber)) continue;
    out.push({
      customerNumber,
      name: row.name ?? "",
      phone: row.phone ?? "",
      address: row.address ?? "",
      lastSeenAtMs: Number(parseMs(row.last_seen_at)) || 0,
      orderCount: 0,
      totalSpent: 0,
    });
  }

  return out;
}

/**
 * Sales are immutable: a remote sale is adopted only when the local list has no
 * sale with that id. The remote `order_id` is mapped back through the id map so
 * the sale attaches to the local order; when this device never saw the order we
 * keep the raw remote uuid (the sale still shows, it just matches no order).
 */
export function mergeSales(
  local: SaleRecord[],
  remote: RemoteSaleRow[],
  remoteLines: RemoteSaleLineRow[],
  idMap: Record<string, string>,
  tombstones: SyncTombstone[] = [],
): SaleRecord[] {
  const knownIds = new Set<string>(local.map((sale) => sale.id));

  const reverseIdMap = new Map<string, string>();
  for (const [localId, remoteId] of Object.entries(idMap ?? {})) {
    if (typeof remoteId !== "string" || remoteId.length === 0) continue;
    if (!reverseIdMap.has(remoteId)) reverseIdMap.set(remoteId, localId);
  }

  const linesBySale = new Map<string, RemoteSaleLineRow[]>();
  for (const line of remoteLines ?? []) {
    const key = String(line.sale_id);
    const bucket = linesBySale.get(key);
    if (bucket) bucket.push(line);
    else linesBySale.set(key, [line]);
  }

  const out: SaleRecord[] = [...local];

  for (const row of remote ?? []) {
    if (knownIds.has(row.id)) continue;
    // A sale this device removed (undo / bring-back / test clear) stays
    // removed even when the remote delete has not flushed yet.
    if (tombstonedIn(tombstones, "sales", row.id)) continue;
    const rawLines = linesBySale.get(String(row.id)) ?? [];
    const lines = rawLines.map((line) => ({
      feedName: line.feed_name ?? "",
      qtyLb: Number(line.qty_lb) || 0,
      amount: Number(line.amount) || 0,
      feedNumber: Number(line.feed_number) || 0,
      pricePerLb: Number(line.price_per_lb) || 0,
    }));

    out.push({
      id: row.id,
      orderId: row.order_id ? (reverseIdMap.get(row.order_id) ?? row.order_id) : "",
      customerNumber: Number(row.customer_number) || 0,
      customerName: row.customer_name ?? "",
      phone: row.customer_phone ?? "",
      address: row.customer_address ?? "",
      delivery: Boolean(row.delivery),
      lines,
      totalAmount: Number(row.total_amount) || 0,
      rungUpAtMs: Number(parseMs(row.rung_up_at)) || 0,
      day: row.day ?? "",
    });
    knownIds.add(row.id);
  }

  return out;
}

/**
 * Weigh-in notifications are adopted once by id and displayed ascending by
 * received time. Pruning (today / last 20) is the store's job after applying,
 * never the merge's. `_idMap` is accepted only to keep the merge signatures
 * uniform; it is intentionally unused here.
 *
 * §117.2: a notification whose weigh-in id is in the seen-remote set and
 * is absent remotely is dropped — the weigh-in existed and was deleted
 * elsewhere (a test clear deletes weigh-ins), so a TV that showed the
 * banner must lose it with no reload, same as its orders. A notification
 * never seen remotely is kept: it may be a local weigh-in whose upsert
 * has not landed yet, and dropping it would eat a fresh weigh-in.
 */
export function mergeNotifications(
  local: WeighNotification[],
  remoteWeighIns: RemoteWeighInRow[],
  remoteLines: RemoteWeighInLineRow[],
  _idMap: Record<string, string>,
  seenRemoteWeighInIds: Set<string> = new Set()
): WeighNotification[] {
  const remoteIds = new Set<string>((remoteWeighIns ?? []).map((row) => String(row.id)));
  const knownIds = new Set<string>(local.map((notification) => notification.id));

  const linesByWeighIn = new Map<string, RemoteWeighInLineRow[]>();
  for (const line of remoteLines ?? []) {
    const key = String(line.weigh_in_id);
    const bucket = linesByWeighIn.get(key);
    if (bucket) bucket.push(line);
    else linesByWeighIn.set(key, [line]);
  }

  const out: WeighNotification[] = [];
  for (const notification of local) {
    if (seenRemoteWeighInIds.has(notification.id) && !remoteIds.has(notification.id)) continue;
    out.push(notification);
  }

  for (const row of remoteWeighIns ?? []) {
    if (knownIds.has(row.id)) continue;
    const rawLines = linesByWeighIn.get(String(row.id)) ?? [];
    out.push({
      id: row.id,
      customerNumber: Number(row.customer_number) || 0,
      lines: rawLines.map((line) => ({
        feedNumber: Number(line.feed_number) || 0,
        fullWeightLb: Number(line.full_weight_lb) || 0,
        netLb: Number(line.net_lb) || 0,
      })),
      receivedAt: Number(parseMs(row.received_at)) || 0,
    });
    knownIds.add(row.id);
  }

  out.sort((a, b) => a.receivedAt - b.receivedAt);
  return out;
}

// ---------------------------------------------------------------------------
// Pull + realtime engine
// ---------------------------------------------------------------------------

export interface SyncSnapshot {
  orders: Order[];
  feeds: FeedItem[];
  customers: Customer[];
  sales: SaleRecord[];
  notifications: WeighNotification[];
}

export interface PulledState {
  orders: Order[];
  feeds: FeedItem[];
  customers: Customer[];
  sales: SaleRecord[];
  notifications: WeighNotification[];
  localOrderWins: Order[];
  localLineWins: Order[];
  localMissingRemoteWins: Order[];
  localCaptureWins: CaptureHealInput[];
  localFeedWins: FeedItem[];
  /** Local order ids the merge dropped (§117.2): adopted or seen-remote
   *  orders absent remotely after a complete pull. The store replaces
   *  state with `orders`, which already excludes them; this list is
   *  for logging / tests. */
  droppedOrderIds: string[];
}
export interface SyncHost {
  getSnapshot: () => SyncSnapshot;
  priceLookup: PriceLookup;
  applyPulled: (pulled: PulledState) => void;
  isActive: () => boolean;
}

export interface SyncEngine {
  stop: () => void;
  pullNow: () => Promise<void>;
}

/**
 * Reads one table with a bare select. Returns null only when the query actually
 * failed; a missing/non-array payload is treated as an empty table so a table
 * with no rows yet never blocks the pull.
 */
async function selectAllRows<T>(client: SupabaseClient, table: string): Promise<T[] | null> {
  try {
    const { data, error } = await client.from(table).select("*");
    if (error) {
      console.warn(`board sync: pull failed on table "${table}"`, error);
      return null;
    }
    return Array.isArray(data) ? (data as T[]) : [];
  } catch (err) {
    console.warn(`board sync: pull threw on table "${table}"`, err);
    return null;
  }
}

/**
 * Pulls the whole board and merges it into the local snapshot.
 *
 * No filters and no pagination: a feed store's board holds tens of rows, so a
 * single select("*") per table is the whole dataset. If that assumption ever
 * breaks (hundreds of orders), this is the place to add range paging.
 *
 * Any query error - or anything thrown - returns null, which means "keep local
 * state untouched". Tombstones are consulted inside mergeOrders/mergeFeeds via
 * isTombstoned(); the id map is loaded here and re-saved after adoptions.
 */
/**
 * Pulls the whole board from Supabase and merges it against LOCAL state.
 *
 * The local snapshot is taken LAZILY, after every SELECT has returned,
 * not at call time: the nine sequential SELECTs take seconds through a
 * slow proxy, and a feed/order added locally during that round trip
 * must survive the pull. A snapshot taken at call time would be stale
 * by merge time, and applyPulled replaces the live lists with the
 * merged result — so a stale snapshot silently DROPS the just-added
 * local record (seen live: a feed added in Settings vanished before
 * Send, so the order refused with "has no price yet", and the price
 * only came back on the next event-triggered pull; same shape as the
 * TV staying on 130 lbs after a weigh). Taking the snapshot after the
 * fetch means the merge sees every local mutation that landed during
 * the round trip, and last-writer-wins protects it. The merge and the
 * apply run synchronously after the last await, so nothing can
 * interleave between the snapshot and the apply.
 */
export async function pullBoard(
  client: SupabaseClient,
  getLocal: () => SyncSnapshot,
  priceLookup: PriceLookup,
): Promise<PulledState | null> {
  try {
    const remoteOrders = await selectAllRows<RemoteOrderRow>(client, "orders");
    if (!remoteOrders) return null;

    const remoteOrderLines = await selectAllRows<RemoteOrderLineRow>(client, "order_lines");
    if (!remoteOrderLines) return null;

    const remoteCaptures = await selectAllRows<RemoteCaptureRow>(client, "captures");
    if (!remoteCaptures) return null;

    const remoteFeeds = await selectAllRows<RemoteFeedRow>(client, "feeds");
    if (!remoteFeeds) return null;

    const remoteCustomers = await selectAllRows<RemoteCustomerRow>(client, "customers");
    if (!remoteCustomers) return null;

    const remoteSales = await selectAllRows<RemoteSaleRow>(client, "sales");
    if (!remoteSales) return null;

    const remoteSaleLines = await selectAllRows<RemoteSaleLineRow>(client, "sale_lines");
    if (!remoteSaleLines) return null;

    const remoteWeighIns = await selectAllRows<RemoteWeighInRow>(client, "weigh_ins");
    if (!remoteWeighIns) return null;

    const remoteWeighInLines = await selectAllRows<RemoteWeighInLineRow>(client, "weigh_in_lines");
    if (!remoteWeighInLines) return null;

    const idMap = loadIdMap() ?? {};
    const tombstones = loadTombstones();
    // §117.2 seen sets: loaded BEFORE the merge (the merge decides
    // drop-vs-heal against what this device had confirmed BEFORE this
    // pull), then extended with this pull's remote ids and saved —
    // only here, after all nine SELECTs succeeded, so a failed or
    // partial pull neither drops nor marks anything seen.
    const seenOrderIds = loadSeenRemoteOrderIds();
    const seenWeighInIds = loadSeenRemoteWeighInIds();

    // Snapshot local state HERE, after the fetch — see the doc comment
    // above. Anything added locally during the round trip is in this
    // snapshot and survives the merge.
    const local = getLocal();

    // Feeds merge first: the order merge resolves feed names/prices
    // through the MERGED feed list, so an order adopted in the same
    // pull as its feed still renders the real feed name, not "Feed N".
    const feedMerge = mergeFeeds(local.feeds, remoteFeeds, tombstones);
    const mergedFeedLookup: PriceLookup = (feedNumber) => {
      const merged = feedMerge.feeds.find((f) => f.feedNumber === feedNumber);
      if (merged) return { feedName: merged.feedName, pricePerLb: merged.pricePerLb };
      return priceLookup(feedNumber);
    };

    const orderMerge = mergeOrders(
      local.orders,
      remoteOrders,
      remoteOrderLines,
      remoteCaptures,
      idMap,
      tombstones,
      mergedFeedLookup,
      seenOrderIds,
    );

    const customers = mergeCustomers(local.customers, remoteCustomers, tombstones);
    const sales = mergeSales(local.sales, remoteSales, remoteSaleLines, orderMerge.idMap, tombstones);
    const notifications = mergeNotifications(
      local.notifications,
      remoteWeighIns,
      remoteWeighInLines,
      orderMerge.idMap,
      seenWeighInIds,
    );

    // §117.2: this pull completed, so every remote id in it is now
    // confirmed to exist. Mark them seen for the NEXT pull's
    // drop-vs-heal decision. (The merge above already ran against
    // the pre-pull sets.)
    try {
      markSeenRemoteOrderIds(remoteOrders.map((row) => row.id));
      markSeenRemoteWeighInIds(remoteWeighIns.map((row) => row.id));
    } catch (err) {
      console.warn("board sync: could not persist seen-remote sets after pull", err);
    }

    try {
      saveIdMap(orderMerge.idMap);
    } catch (err) {
      console.warn("board sync: could not persist id map after pull", err);
    }

return {
      orders: orderMerge.orders,
      feeds: feedMerge.feeds,
      customers,
      sales,
      notifications,
      localOrderWins: orderMerge.localWins,
      localLineWins: orderMerge.lineWins,
      localMissingRemoteWins: orderMerge.missingRemoteWins,
      localCaptureWins: orderMerge.captureWins,
      localFeedWins: feedMerge.localWins,
      droppedOrderIds: orderMerge.droppedIds,
    };
  } catch (err) {
    console.warn("board sync: pull failed", err);
    return null;
  }
}

/**
 * Starts the board sync engine: flush the outbox, pull once, then listen on a
 * single realtime channel and pull on a 400 ms debounce, on re-subscribe and
 * when the tab becomes visible again.
 *
 * The engine never clobbers newer local data: every record passes through the
 * merges above, which keep whichever side is newer (or already present). Local
 * rows that win the merge are handed back to the store via localOrderWins /
 * localFeedWins so the STORE - not this engine - re-enqueues them.
 *
 * There is deliberately no interval polling anywhere: freshness comes from
 * realtime events, re-subscription and tab visibility. The one exception
 * is the subscribe watchdog below: a channel that reports NO status at
 * all within 5 s of subscribing (socket stuck connecting, join never
 * acked) would otherwise stay deaf forever, with no error to trigger a
 * resubscribe — so the watchdog tears it down, resubscribes, and pulls.
 */
export async function startBoardSync(host: SyncHost): Promise<SyncEngine | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session) return null;
  } catch (err) {
    console.warn("board sync: session lookup failed", err);
    return null;
  }

  if (!host.isActive()) return null;

  const DEBOUNCE_MS = 400;
  const RESUBSCRIBE_MS = 2000;
  // Subscribe watchdog: a channel that never reports a status (SUBSCRIBED
  // or an error) within this window is stuck in limbo — the socket never
  // connected or the join was never acked — and no event will ever arrive
  // and no resubscribe will ever fire. 5 s is well past a healthy join
  // through the VM proxy (SUBSCRIBED lands in ~1 s in the green runs)
  // and well inside the spec's 15 s per-step window, so a stalled tab
  // recovers with headroom to spare.
  const SUBSCRIBE_WATCHDOG_MS = 5000;
  const CHANNEL_NAME = "board-sync-v1";
  const TABLES = [
    "orders",
    "order_lines",
    "captures",
    "feeds",
    "customers",
    "sales",
    "weigh_ins",
  ] as const;

  type BoardChannel = ReturnType<SupabaseClient["channel"]>;

  let stopped = false;
  let pullInFlight: Promise<void> | null = null;
  let pullQueued = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let resubscribeTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let subscribeGeneration = 0;
  let settledGeneration: number | null = null;
  let channel: BoardChannel | null = null;

  const doPull = async (): Promise<void> => {
    if (stopped || !host.isActive()) return;

    // The snapshot is taken inside pullBoard, AFTER the SELECTs return
    // (see pullBoard's doc comment): snapshotting here, before a
    // seconds-long round trip, would let the merge drop local records
    // added during the fetch.
    const pullStartedAt = Date.now();
    console.debug("board sync: pull start");
    const pulled = await pullBoard(client, () => host.getSnapshot(), host.priceLookup);
    console.debug(`board sync: pull finish in ${Date.now() - pullStartedAt}ms (${pulled ? "applied" : "null"})`);
    if (!pulled) return;

    // The tab may have gone inactive, or the engine been stopped, while the
    // round trip was in flight - drop the result rather than applying it.
    if (stopped || !host.isActive()) return;

    try {
      host.applyPulled(pulled);
    } catch (err) {
      console.warn("board sync: applyPulled threw", err);
    }
  };

  const pullNow = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (pullInFlight) {
      // An event landed while a pull was running: the in-flight pull
      // may have read before that row committed, so queue one more
      // pull instead of dropping the event on the floor.
      pullQueued = true;
      return pullInFlight;
    }
    const run: Promise<void> = doPull().catch((err) => {
      console.warn("board sync: pull cycle failed", err);
    });
    pullInFlight = run;
    void run.then(() => {
      if (pullInFlight === run) pullInFlight = null;
      if (pullQueued) {
        pullQueued = false;
        void pullNow();
      }
    });
    return run;
  };

  const schedulePull = (): void => {
    if (stopped || !host.isActive()) return;
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void pullNow();
    }, DEBOUNCE_MS);
  };

  const clearWatchdog = (): void => {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  // Tear the current channel down, subscribe fresh, and pull: the pull
  // recovers any rows that changed while this tab was deaf. Shared by
  // the delayed resubscribe path and the watchdog, so both recover the
  // same way.
  const resubscribeNow = (): void => {
    if (stopped || !host.isActive()) return;
    clearWatchdog();

    const stale = channel;
    channel = null;
    if (stale) {
      try {
        void Promise.resolve(client.removeChannel(stale)).catch(() => undefined);
      } catch (err) {
        console.warn("board sync: removeChannel failed", err);
      }
    }

    subscribe();
    void pullNow();
  };

  // If no status callback arrived within the window, the channel is in
  // limbo: no event will ever arrive and no error will ever schedule a
  // resubscribe. Tear it down and try again; the pull recovers anything
  // missed while the tab was deaf.
  const armWatchdog = (): void => {
    if (settledGeneration === subscribeGeneration) return;
    clearWatchdog();
    const generation = subscribeGeneration;
    watchdogTimer = setTimeout(() => {
      watchdogTimer = null;
      if (stopped || !host.isActive()) return;
      if (settledGeneration === generation) return;
      if (generation !== subscribeGeneration) return;
      console.debug(
        "board sync: subscribe watchdog fired — channel never reached SUBSCRIBED, resubscribing",
      );
      resubscribeNow();
    }, SUBSCRIBE_WATCHDOG_MS);
  };

  const scheduleResubscribe = (): void => {
    if (stopped || !host.isActive()) return;
    if (resubscribeTimer !== null) return;
    resubscribeTimer = setTimeout(() => {
      resubscribeTimer = null;
      resubscribeNow();
    }, RESUBSCRIBE_MS);
  };

  const subscribe = (): void => {
    if (stopped || !host.isActive()) return;
    try {
      subscribeGeneration += 1;
      const generation = subscribeGeneration;
      let next = client.channel(CHANNEL_NAME);
      for (const table of TABLES) {
        next = next.on(
          "postgres_changes",
          { event: "*", schema: "public", table },
          () => {
            console.debug(`board sync: realtime event on ${table}`);
            schedulePull();
          },
        );
      }

      channel = next.subscribe((status: string) => {
        console.debug(`board sync: channel status ${status}`);
        // Any status at all proves THIS channel is not in limbo: record
        // the generation it settled and stand the watchdog down. The
        // generation is captured, so a stale channel's late callback
        // can never mark a newer channel settled.
        settledGeneration = generation;
        clearWatchdog();
        if (stopped || !host.isActive()) return;
        if (status === "SUBSCRIBED") {
          void pullNow();
          return;
        }
        if (status === "CLOSED" || status === "TIMED_OUT" || status === "CHANNEL_ERROR") {
          scheduleResubscribe();
        }
      });
      armWatchdog();
    } catch (err) {
      console.warn("board sync: realtime subscribe failed", err);
      scheduleResubscribe();
    }
  };

  const onVisibilityChange = (): void => {
    if (stopped) return;
    if (typeof document === "undefined") return;
    if (document.visibilityState === "visible") void pullNow();
  };

  const stop = (): void => {
    if (stopped) return;
    stopped = true;

    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (resubscribeTimer !== null) {
      clearTimeout(resubscribeTimer);
      resubscribeTimer = null;
    }
    clearWatchdog();

    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }

    const stale = channel;
    channel = null;
    if (stale) {
      try {
        void Promise.resolve(client.removeChannel(stale)).catch(() => undefined);
      } catch (err) {
        console.warn("board sync: removeChannel failed on stop", err);
      }
    }
  };

  // Flush first so queued local writes land before the pull reads them back.
  try {
    await flushSync();
  } catch (err) {
    console.warn("board sync: outbox flush before pull failed", err);
  }

  await pullNow();

  if (!host.isActive()) {
    stop();
    return null;
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  subscribe();

  return { stop, pullNow };
}
