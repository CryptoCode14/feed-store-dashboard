import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  SYNC_ID_MAP_KEY,
  SYNC_TOMBSTONE_KEY,
  loadIdMap,
  saveIdMap,
  ensureRemoteId,
  adoptRemoteId,
  remoteIdFor,
  dropRemoteId,
  localIdForRemote,
  loadTombstones,
  recordTombstone,
  isTombstoned,
  dropTombstone,
  iso,
  parseMs,
  isUuid,
  orderToRemoteRow,
  orderLinesToRemoteRows,
  captureToRemoteRow,
  weighInLinesToRemoteRows,
  enqueueOrderSync,
  enqueueOrderHeal,
  orderLineId,
  deterministicUuid,
  deleteTestRowsRemote,
  isTestSyncEntry,
  purgeTestOutboxEntries,
  enqueueOrderDelete,
  enqueueCaptureSync,
  enqueueWeighInSync,
  enqueueFeedUpserts,
  healCaptureId,
  MISSING_REMOTE_HEAL_WINDOW_MS,
  capturedLinesFromCaptures,
  mergeOrders,
  mergeFeeds,
  mergeCustomers,
  mergeSales,
  mergeNotifications,
  pullBoard,
  startBoardSync,
  type PriceLookup,
  type PulledState,
  type SyncHost,
  type RemoteOrderRow,
  type RemoteOrderLineRow,
  type RemoteCaptureRow,
  type RemoteFeedRow,
  type RemoteCustomerRow,
  type RemoteSaleRow,
  type RemoteSaleLineRow,
  type RemoteWeighInRow,
  type RemoteWeighInLineRow,
} from "./sync";
import { loadOutbox, saveOutbox, createSyncEntry } from "./backend";
import {
  loadSeenRemoteOrderIds,
  loadSeenRemoteWeighInIds,
  markSeenRemoteOrderIds,
  markSeenRemoteWeighInIds,
} from "./seenRemote";
import type { Order, FeedLine, Customer, SaleRecord } from "./data";
import type { SupabaseClient } from "@supabase/supabase-js";

// The sync engine reads its client through ./supabaseClient; the holder
// below lets each watchdog test inject its own stub channel. vi.hoisted
// (not a plain `let`) because the mock factory runs before the file body.
const { stubClientHolder } = vi.hoisted(() => ({
  stubClientHolder: { current: null as unknown },
}));
vi.mock("./supabaseClient", () => ({
  getSupabaseClient: () => stubClientHolder.current as SupabaseClient,
}));

const STAMP = "2026-11-29T12:00:00.000Z";
const OLDER = "2026-11-29T11:00:00.000Z";
const NEWER = "2026-11-29T13:00:00.000Z";
const REMOTE_UUID = "11111111-1111-4111-8111-111111111111";
const REMOTE_UUID_2 = "22222222-2222-4222-8222-222222222222";

const lookup: PriceLookup = (n) =>
  n === 7
    ? { feedName: "Cracked Corn", pricePerLb: 0.32 }
    : n === 8
      ? { feedName: "Barley", pricePerLb: 0.28 }
      : undefined;

function testOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "ord-16-1",
    customerNumber: 16,
    customerName: "Customer 16",
    lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 }],
    status: "incoming",
    delivery: false,
    scheduled: false,
    ageMin: 0,
    acknowledged: true,
    createdAtMs: Date.parse(STAMP),
    ...overrides,
  };
}

function remoteOrderRow(overrides: Partial<RemoteOrderRow> = {}): RemoteOrderRow {
  return {
    id: REMOTE_UUID,
    customer_number: 16,
    customer_name: "Customer 16",
    customer_phone: "",
    customer_address: "",
    status: "incoming",
    delivery: false,
    scheduled: false,
    show_at: null,
    acknowledged: true,
    created_at: STAMP,
    done_at: null,
    updated_at: STAMP,
    ...overrides,
  };
}

function remoteLineRow(overrides: Partial<RemoteOrderLineRow> = {}): RemoteOrderLineRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    order_id: REMOTE_UUID,
    feed_number: 7,
    qty_lb: 130,
    price_per_lb: 0.32,
    updated_at: STAMP,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe("id map", () => {
  it("ensureRemoteId mints a uuid, persists it, returns the same value twice", () => {
    const first = ensureRemoteId("ord-16-1");
    expect(isUuid(first)).toBe(true);
    expect(ensureRemoteId("ord-16-1")).toBe(first);
    expect(loadIdMap()["ord-16-1"]).toBe(first);
    expect(JSON.parse(localStorage.getItem(SYNC_ID_MAP_KEY)!)).toEqual({ "ord-16-1": first });
  });

  it("remoteIdFor returns undefined for unknown ids; dropRemoteId removes", () => {
    expect(remoteIdFor("ord-nope")).toBeUndefined();
    ensureRemoteId("ord-16-1");
    dropRemoteId("ord-16-1");
    expect(remoteIdFor("ord-16-1")).toBeUndefined();
  });

  it("adoptRemoteId records the identity entry; localIdForRemote finds both kinds", () => {
    adoptRemoteId(REMOTE_UUID);
    expect(loadIdMap()[REMOTE_UUID]).toBe(REMOTE_UUID);
    expect(localIdForRemote(REMOTE_UUID, loadIdMap())).toBe(REMOTE_UUID);
    ensureRemoteId("ord-16-1");
    const map = loadIdMap();
    expect(localIdForRemote(map["ord-16-1"], map)).toBe("ord-16-1");
    expect(localIdForRemote("no-such-uuid", map)).toBeUndefined();
  });
});

describe("tombstones", () => {
  it("record/isTombstoned round-trip; dropTombstone removes", () => {
    expect(isTombstoned("orders", REMOTE_UUID)).toBe(false);
    recordTombstone("orders", REMOTE_UUID);
    expect(isTombstoned("orders", REMOTE_UUID)).toBe(true);
    expect(loadTombstones()).toHaveLength(1);
    dropTombstone("orders", REMOTE_UUID);
    expect(isTombstoned("orders", REMOTE_UUID)).toBe(false);
  });

  it("entries older than 30 days are pruned on the next record", () => {
    const stale = Date.now() - 31 * 24 * 60 * 60 * 1000;
    localStorage.setItem(
      SYNC_TOMBSTONE_KEY,
      JSON.stringify([{ table: "orders", remoteId: "stale-uuid", deletedAtMs: stale }])
    );
    recordTombstone("orders", REMOTE_UUID);
    expect(loadTombstones().map((t) => t.remoteId)).toEqual([REMOTE_UUID]);
  });
});

describe("mappers", () => {
  it("orderToRemoteRow maps every field; done_at null when not done", () => {
    const row = orderToRemoteRow(testOrder(), REMOTE_UUID, STAMP);
    expect(row).toEqual({
      id: REMOTE_UUID,
      customer_number: 16,
      customer_name: "Customer 16",
      customer_phone: "",
      customer_address: "",
      status: "incoming",
      delivery: false,
      scheduled: false,
      show_at: null,
      acknowledged: true,
      created_at: STAMP,
      done_at: null,
      updated_at: STAMP,
    });
  });

  it("orderToRemoteRow carries done_at when the order is done", () => {
    const row = orderToRemoteRow(
      testOrder({ status: "done", doneAtMs: Date.parse(NEWER) }),
      REMOTE_UUID,
      NEWER
    );
    expect(row.done_at).toBe(NEWER);
    expect(row.status).toBe("done");
  });

  it("orderLinesToRemoteRows: one row per line, same order uuid and stamp", () => {
    const order = testOrder({
      lines: [
        { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
        { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
      ],
    });
    const rows = orderLinesToRemoteRows(order, REMOTE_UUID, STAMP);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ order_id: REMOTE_UUID, feed_number: 7, qty_lb: 130, price_per_lb: 0.32, updated_at: STAMP });
    expect(rows[1]).toMatchObject({ order_id: REMOTE_UUID, feed_number: 8, qty_lb: 145, price_per_lb: 0.28 });
    expect(rows[0].id).not.toBe(rows[1].id);
    expect(isUuid(rows[0].id as string)).toBe(true);
  });

  it("captureToRemoteRow maps the weigh fields", () => {
    const row = captureToRemoteRow({
      id: "44444444-4444-4444-8444-444444444444",
      customerNumber: 16,
      feedNumber: 7,
      tareLb: 100,
      fullWeightLb: 230,
      netLb: 130,
      orderRemoteId: REMOTE_UUID,
      createdAtMs: Date.parse(STAMP),
      updatedAtIso: STAMP,
    });
    expect(row).toEqual({
      id: "44444444-4444-4444-8444-444444444444",
      customer_number: 16,
      feed_number: 7,
      tare_lb: 100,
      full_weight_lb: 230,
      net_lb: 130,
      created_at: STAMP,
      order_id: REMOTE_UUID,
      updated_at: STAMP,
    });
  });

  it("weighInLinesToRemoteRows: amount is net times price", () => {
    const rows = weighInLinesToRemoteRows("55555555-5555-4555-8555-555555555555", [
      { feedNumber: 7, feedName: "Cracked Corn", fullWeightLb: 230, netLb: 130, pricePerLb: 0.32 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ weigh_in_id: "55555555-5555-4555-8555-555555555555", feed_number: 7, feed_name: "Cracked Corn", amount: 41.6 });
  });

  it("iso / parseMs round-trip; parseMs returns undefined on garbage", () => {
    expect(parseMs(iso(Date.parse(STAMP)))).toBe(Date.parse(STAMP));
    expect(parseMs("not a date")).toBeUndefined();
    expect(parseMs(null)).toBeUndefined();
  });
});

describe("enqueue helpers", () => {
  it("enqueueOrderSync writes feeds first, then order upsert + lines delete + line inserts, in order", () => {
    const remoteId = enqueueOrderSync(testOrder(), STAMP);
    expect(remoteId).not.toBeNull();
    expect(isUuid(remoteId!)).toBe(true);
    const outbox = loadOutbox();
    // §117 feeds-first: the feed upsert precedes the rows that reference
    // it (order_lines FK), and it is insert-only (ignore-duplicates) so
    // a stale order line can never re-price or rename a real feed.
    expect(outbox).toHaveLength(4);
    expect(outbox[0]).toMatchObject({ table: "feeds", op: "upsert", dedupeKey: "feed-7" });
    expect(outbox[0].onConflict).toBe("ignore");
    expect(outbox[0].row).toEqual({ feed_number: 7, feed_name: "Cracked Corn", price_per_lb: 0.32 });
    expect(outbox[1]).toMatchObject({ table: "orders", op: "upsert", dedupeKey: "order-ord-16-1" });
    expect(outbox[1].row).toMatchObject({ id: remoteId, customer_number: 16 });
    expect(outbox[2]).toMatchObject({ table: "order_lines", op: "delete", deleteKey: { column: "order_id", value: remoteId } });
    // §117.1: the delete is dedupe-keyed so repeated enqueues coalesce
    // to one delete, and the line row id is deterministic from
    // (order, feed) — a heal re-enqueue upserts the same row.
    expect(outbox[2].dedupeKey).toBe(`order-lines-delete-${remoteId}`);
    expect(outbox[3]).toMatchObject({ table: "order_lines", op: "upsert", dedupeKey: `order-line-${remoteId}-7` });
    expect(outbox[3].row).toMatchObject({ id: orderLineId(remoteId!, 7) });
  });

  it("enqueueOrderDelete returns false with no map entry and enqueues nothing", () => {
    expect(enqueueOrderDelete("ord-never")).toBe(false);
    expect(loadOutbox()).toHaveLength(0);
  });

  it("enqueueOrderDelete records the tombstone, drops the map entry, enqueues the delete", () => {
    const remoteId = ensureRemoteId("ord-16-1");
    expect(enqueueOrderDelete("ord-16-1")).toBe(true);
    expect(isTombstoned("orders", remoteId)).toBe(true);
    expect(remoteIdFor("ord-16-1")).toBeUndefined();
    const outbox = loadOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ table: "orders", op: "delete", deleteKey: { column: "id", value: remoteId } });
  });

  it("enqueueCaptureSync maps the order id when known, null when not", () => {
    const remoteId = ensureRemoteId("ord-16-1");
    enqueueCaptureSync({
      id: "44444444-4444-4444-8444-444444444444",
      customerNumber: 16,
      feedNumber: 7,
      tareLb: 100,
      fullWeightLb: 230,
      netLb: 130,
      orderLocalId: "ord-16-1",
      createdAtMs: Date.parse(STAMP),
      updatedAtIso: STAMP,
    });
    enqueueCaptureSync({
      id: "66666666-6666-4666-8666-666666666666",
      customerNumber: 16,
      feedNumber: 7,
      tareLb: null,
      fullWeightLb: 230,
      netLb: 130,
      orderLocalId: "ord-never-synced",
      createdAtMs: Date.parse(STAMP),
      updatedAtIso: STAMP,
    });
    const outbox = loadOutbox();
    expect(outbox).toHaveLength(2);
    expect(outbox[0].row).toMatchObject({ order_id: remoteId });
    expect(outbox[1].row).toMatchObject({ order_id: null });
  });

  it("enqueueWeighInSync skips a test-notif id and enqueues a uuid id", () => {
    enqueueWeighInSync({
      id: "test-notif-903",
      customerNumber: 903,
      orderLocalId: null,
      receivedAtMs: Date.parse(STAMP),
      tareLb: 100,
      lines: [{ feedNumber: 9, feedName: "Layer Pellets", fullWeightLb: 210, netLb: 110, pricePerLb: 0.41 }],
    });
    expect(loadOutbox()).toHaveLength(0);
    const weighInId = "77777777-7777-4777-8777-777777777777";
    enqueueWeighInSync({
      id: weighInId,
      customerNumber: 16,
      orderLocalId: null,
      receivedAtMs: Date.parse(STAMP),
      tareLb: 100,
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", fullWeightLb: 230, netLb: 130, pricePerLb: 0.32 }],
    });
    const outbox = loadOutbox();
    // §117 feeds-first: the feed upsert precedes the weigh-in rows.
    expect(outbox).toHaveLength(3);
    expect(outbox[0]).toMatchObject({ table: "feeds", op: "upsert", dedupeKey: "feed-7" });
    expect(outbox[0].onConflict).toBe("ignore");
    expect(outbox[1]).toMatchObject({ table: "weigh_ins", dedupeKey: `weigh-in-${weighInId}` });
    expect(outbox[2]).toMatchObject({ table: "weigh_in_lines", dedupeKey: `weigh-in-line-${weighInId}-7` });
  });
});

describe("capturedLinesFromCaptures", () => {
  const orderLines: FeedLine[] = [
    { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
  ];
  const capture = (overrides: Partial<RemoteCaptureRow>): RemoteCaptureRow => ({
    id: "88888888-8888-4888-8888-888888888888",
    customer_number: 16,
    feed_number: 7,
    tare_lb: 100,
    full_weight_lb: 230,
    net_lb: 130,
    created_at: STAMP,
    order_id: REMOTE_UUID,
    updated_at: STAMP,
    ...overrides,
  });

  it("latest capture per feed wins", () => {
    const lines = capturedLinesFromCaptures(orderLines, [
      capture({ id: "a", net_lb: 100, created_at: OLDER, updated_at: OLDER }),
      capture({ id: "b", net_lb: 130, created_at: STAMP, updated_at: STAMP }),
    ], lookup);
    expect(lines).toHaveLength(1);
    expect(lines![0]).toMatchObject({ feedNumber: 7, qtyLb: 130 });
  });

  it("price comes from the order line, not the feed list", () => {
    const richLookup: PriceLookup = () => ({ feedName: "Cracked Corn", pricePerLb: 0.99 });
    const lines = capturedLinesFromCaptures(orderLines, [capture({})], richLookup);
    expect(lines![0].pricePerLb).toBe(0.32);
  });

  it("returns undefined with no captures", () => {
    expect(capturedLinesFromCaptures(orderLines, [], lookup)).toBeUndefined();
  });
});

describe("mergeOrders", () => {
  it("remote-newer replaces status + lines but keeps the local id", () => {
    const local = [testOrder({ updatedAtMs: Date.parse(OLDER) })];
    const idMap = { "ord-16-1": REMOTE_UUID };
    const result = mergeOrders(
      local,
      [remoteOrderRow({ status: "ready", updated_at: NEWER })],
      [remoteLineRow({ feed_number: 8, qty_lb: 145, price_per_lb: 0.28, updated_at: NEWER })],
      [],
      idMap,
      [],
      lookup
    );
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0].id).toBe("ord-16-1");
    expect(result.orders[0].status).toBe("ready");
    expect(result.orders[0].lines).toEqual([{ feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 }]);
    expect(result.localWins).toHaveLength(0);
  });

  it("local-newer keeps local and lists it in localWins", () => {
    const local = [testOrder({ status: "weighing", updatedAtMs: Date.parse(NEWER) })];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ status: "ready", updated_at: STAMP })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(result.orders[0].status).toBe("weighing");
    expect(result.localWins).toHaveLength(1);
    expect(result.localWins[0].id).toBe("ord-16-1");
  });

  it("equal timestamps are a tie: local kept, NO local win (no heal loop, §116.16)", () => {
    // The probe proved the loop: a device adopts a remote row, so its
    // local updatedAtMs EQUALS the remote updated_at; the next pull
    // tied, and the old `<=` rule healed the tie with a fresh stamp,
    // re-writing the row with a newer timestamp. Every device healed
    // in turn, updated_at ratcheted up forever, and a phone's
    // genuinely newer mark-done was out-stamped and reverted. A tie
    // is the same version on both sides, so there is nothing to push
    // up: keep the local copy and heal nothing.
    const local = [testOrder({ status: "weighing", updatedAtMs: Date.parse(STAMP) })];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ status: "done", updated_at: STAMP })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(result.orders[0].status).toBe("weighing");
    expect(result.localWins).toHaveLength(0);
  });

  it("adopt then re-merge the same row is stable: no local win on the second merge (§116.16)", () => {
    // The loop in miniature: adopt a newer remote row, then merge the
    // same row again (what the next pull sees). The adopted copy's
    // updatedAtMs equals the remote updated_at, so the second merge
    // ties — and must not report a win, or the store would heal it
    // with a fresh stamp and start ratcheting updated_at.
    const first = mergeOrders(
      [testOrder({ updatedAtMs: Date.parse(OLDER) })],
      [remoteOrderRow({ status: "done", updated_at: NEWER })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(first.orders[0].status).toBe("done");
    expect(first.localWins).toHaveLength(0);
    const second = mergeOrders(
      first.orders,
      [remoteOrderRow({ status: "done", updated_at: NEWER })],
      [remoteLineRow()],
      [],
      first.idMap,
      [],
      lookup
    );
    expect(second.orders[0].status).toBe("done");
    expect(second.localWins).toHaveLength(0);
  });

  it("unmatched remote is adopted with local id = remote uuid, prepended, identity mapped", () => {
    const local = [testOrder()];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ id: REMOTE_UUID_2, customer_number: 17, customer_name: "Customer 17" })],
      [],
      [],
      {},
      [],
      lookup
    );
    expect(result.orders).toHaveLength(2);
    expect(result.orders[0].id).toBe(REMOTE_UUID_2);
    expect(result.orders[0].customerName).toBe("Customer 17");
    expect(result.idMap[REMOTE_UUID_2]).toBe(REMOTE_UUID_2);
    expect(result.orders[1].id).toBe("ord-16-1");
  });

  it("tombstoned remote is skipped; local order with no remote row is kept", () => {
    const local = [testOrder()];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ id: REMOTE_UUID_2 })],
      [],
      [],
      {},
      [{ table: "orders", remoteId: REMOTE_UUID_2, deletedAtMs: Date.now() }],
      lookup
    );
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0].id).toBe("ord-16-1");
  });

  it("a local order with no updatedAtMs loses to any remote row", () => {
    const local = [testOrder()];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ status: "done", updated_at: OLDER })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(result.orders[0].status).toBe("done");
  });
});

describe("mergeFeeds", () => {
  it("adopt appends; local-newer wins and appears in localWins", () => {
    const local = [{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32, updatedAtMs: Date.parse(NEWER) }];
    const remote: RemoteFeedRow[] = [
      { feed_number: 7, feed_name: "Cracked Corn", price_per_lb: 0.5, updated_at: STAMP },
      { feed_number: 8, feed_name: "Barley", price_per_lb: 0.28, updated_at: STAMP },
    ];
    const result = mergeFeeds(local, remote, []);
    expect(result.feeds).toHaveLength(2);
    expect(result.feeds[0].pricePerLb).toBe(0.32);
    expect(result.feeds[1]).toMatchObject({ feedNumber: 8, feedName: "Barley" });
    expect(result.localWins).toHaveLength(1);
    expect(result.localWins[0].feedNumber).toBe(7);
  });

  it("equal timestamps are a tie: local kept, NO local win (no heal loop, §116.16)", () => {
    // Same tie rule as mergeOrders: an adopted feed's updatedAtMs
    // equals the remote updated_at, so the next pull ties — and must
    // not heal with a fresh stamp, or the feed row ratchets forever.
    const local = [{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32, updatedAtMs: Date.parse(STAMP) }];
    const remote: RemoteFeedRow[] = [
      { feed_number: 7, feed_name: "Cracked Corn", price_per_lb: 0.5, updated_at: STAMP },
    ];
    const result = mergeFeeds(local, remote, []);
    expect(result.feeds[0].pricePerLb).toBe(0.32);
    expect(result.localWins).toHaveLength(0);
  });

  it("tombstoned feed is skipped", () => {
    const result = mergeFeeds([], [{ feed_number: 7, feed_name: "Cracked Corn", price_per_lb: 0.32, updated_at: STAMP }], [
      { table: "feeds", remoteId: "7", deletedAtMs: Date.now() },
    ]);
    expect(result.feeds).toHaveLength(0);
  });
});

describe("isUuid", () => {
  it("accepts a real uuid and rejects test ids", () => {
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuid("test-notif-903")).toBe(false);
    expect(isUuid("ord-1-123")).toBe(false);
  });
});

describe("mergeCustomers", () => {
  const localCustomer: Customer = {
    customerNumber: 16,
    name: "Customer 16",
    phone: "555",
    address: "1 Main St",
    lastSeenAtMs: Date.parse(STAMP),
    orderCount: 3,
    totalSpent: 100,
  };
  const remoteRow = (overrides: Partial<RemoteCustomerRow> = {}): RemoteCustomerRow => ({
    customer_number: 16,
    name: "Customer 16",
    phone: "555",
    address: "1 Main St",
    first_seen_at: OLDER,
    last_seen_at: STAMP,
    ...overrides,
  });

  it("remote-newer replaces contact but keeps local orderCount/totalSpent", () => {
    const merged = mergeCustomers([localCustomer], [
      remoteRow({ name: "Sixteen", phone: "999", last_seen_at: NEWER }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ name: "Sixteen", phone: "999", orderCount: 3, totalSpent: 100 });
    expect(merged[0].lastSeenAtMs).toBe(Date.parse(NEWER));
  });

  it("local-newer keeps local; unmatched remote is adopted with 0/0", () => {
    const merged = mergeCustomers([localCustomer], [
      remoteRow({ name: "Stale", last_seen_at: OLDER }),
      remoteRow({ customer_number: 17, name: "Customer 17", first_seen_at: STAMP, last_seen_at: STAMP }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].name).toBe("Customer 16");
    expect(merged[1]).toMatchObject({ customerNumber: 17, name: "Customer 17", orderCount: 0, totalSpent: 0 });
  });

  it("a tombstoned customer is not re-adopted", () => {
    const merged = mergeCustomers([], [remoteRow()], [
      { table: "customers", remoteId: "16", deletedAtMs: Date.now() },
    ]);
    expect(merged).toHaveLength(0);
  });
});

describe("mergeSales", () => {
  const localSale: SaleRecord = {
    id: "sale-1",
    orderId: "ord-16-1",
    customerNumber: 16,
    customerName: "Customer 16",
    phone: "",
    address: "",
    delivery: false,
    lines: [{ feedName: "Cracked Corn", qtyLb: 130, amount: 41.6, feedNumber: 7, pricePerLb: 0.32 }],
    totalAmount: 41.6,
    rungUpAtMs: Date.parse(STAMP),
    day: "2026-11-29",
  };
  const remoteSale = (overrides: Partial<RemoteSaleRow> = {}): RemoteSaleRow => ({
    id: "sale-2",
    order_id: REMOTE_UUID,
    customer_number: 16,
    customer_name: "Customer 16",
    customer_phone: "",
    customer_address: "",
    delivery: false,
    total_amount: 41.6,
    rung_up_at: STAMP,
    day: "2026-11-29",
    ...overrides,
  });
  const remoteSaleLine = (overrides: Partial<RemoteSaleLineRow> = {}): RemoteSaleLineRow => ({
    id: "99999999-9999-4999-8999-999999999999",
    sale_id: "sale-2",
    feed_number: 7,
    feed_name: "Cracked Corn",
    qty_lb: 130,
    price_per_lb: 0.32,
    amount: 41.6,
    ...overrides,
  });

  it("adopts an unseen sale, mapping order_id back through the id map", () => {
    const merged = mergeSales([localSale], [remoteSale()], [remoteSaleLine()], { "ord-16-1": REMOTE_UUID });
    expect(merged).toHaveLength(2);
    expect(merged[1]).toMatchObject({ id: "sale-2", orderId: "ord-16-1", totalAmount: 41.6 });
    expect(merged[1].lines).toEqual([{ feedName: "Cracked Corn", qtyLb: 130, amount: 41.6, feedNumber: 7, pricePerLb: 0.32 }]);
  });

  it("skips an already-known sale id; falls back to the raw uuid for an unknown order", () => {
    const merged = mergeSales(
      [localSale],
      [remoteSale({ id: "sale-1" }), remoteSale({ id: "sale-3", order_id: REMOTE_UUID_2 })],
      [remoteSaleLine({ sale_id: "sale-3" })],
      { "ord-16-1": REMOTE_UUID }
    );
    expect(merged).toHaveLength(2);
    expect(merged[1]).toMatchObject({ id: "sale-3", orderId: REMOTE_UUID_2 });
  });

  it("a tombstoned sale is not re-adopted", () => {
    const merged = mergeSales([], [remoteSale()], [remoteSaleLine()], { "ord-16-1": REMOTE_UUID }, [
      { table: "sales", remoteId: "sale-2", deletedAtMs: Date.now() },
    ]);
    expect(merged).toHaveLength(0);
  });
});

describe("mergeNotifications", () => {
  const localNote = {
    id: "notif-1",
    customerNumber: 16,
    lines: [{ feedNumber: 7, fullWeightLb: 230, netLb: 130 }],
    receivedAt: Date.parse(STAMP),
  };
  const remoteWeighIn = (overrides: Partial<RemoteWeighInRow> = {}): RemoteWeighInRow => ({
    id: "notif-2",
    order_id: null,
    customer_number: 16,
    received_at: NEWER,
    tare_lb: 100,
    ...overrides,
  });
  const remoteLine = (overrides: Partial<RemoteWeighInLineRow> = {}): RemoteWeighInLineRow => ({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    weigh_in_id: "notif-2",
    feed_number: 7,
    feed_name: "Cracked Corn",
    full_weight_lb: 230,
    net_lb: 130,
    price_per_lb: 0.32,
    amount: 41.6,
    ...overrides,
  });

  it("adopts unseen, skips known, sorts ascending by receivedAt", () => {
    const merged = mergeNotifications(
      [localNote],
      [
        remoteWeighIn({ id: "notif-1", received_at: OLDER }),
        remoteWeighIn(),
        remoteWeighIn({ id: "notif-3", received_at: STAMP }),
      ],
      [remoteLine()],
      {}
    );
    expect(merged.map((n) => n.id)).toEqual(["notif-1", "notif-3", "notif-2"]);
    expect(merged[2].lines).toEqual([{ feedNumber: 7, fullWeightLb: 230, netLb: 130 }]);
  });
});

describe("pullBoard (fake client, no network)", () => {
  function fakeClient(rowsFor: (table: string) => unknown[] | { error: string }): SupabaseClient {
    return {
      from: (table: string) => ({
        select: async () => {
          const rows = rowsFor(table);
          if (rows && typeof rows === "object" && !Array.isArray(rows) && "error" in rows) {
            return { data: null, error: { message: (rows as { error: string }).error } };
          }
          return { data: rows as unknown[], error: null };
        },
      }),
    } as unknown as SupabaseClient;
  }

  it("adopts a remote order + lines with local id = remote uuid", async () => {
    const client = fakeClient((table) => {
      if (table === "orders") return [remoteOrderRow({ status: "weighing" })];
      if (table === "order_lines") return [remoteLineRow()];
      return [];
    });
    const pulled = await pullBoard(
      client,
      () => ({ orders: [], feeds: [], customers: [], sales: [], notifications: [] }),
      lookup
    );
    expect(pulled).not.toBeNull();
    expect(pulled!.orders).toHaveLength(1);
    expect(pulled!.orders[0].id).toBe(REMOTE_UUID);
    expect(pulled!.orders[0].status).toBe("weighing");
    expect(pulled!.orders[0].lines).toEqual([{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 }]);
    expect(pulled!.localOrderWins).toHaveLength(0);
  });

  it("returns null when a table errors, leaving local state untouched", async () => {
    const client = fakeClient((table) => {
      if (table === "orders") return { error: "boom" };
      return [];
    });
    const pulled = await pullBoard(
      client,
      () => ({ orders: [testOrder()], feeds: [], customers: [], sales: [], notifications: [] }),
      lookup
    );
    expect(pulled).toBeNull();
  });

  it("keeps a local feed added DURING the fetch (snapshot is taken after the SELECTs, not at call time)", async () => {
    // Regression test for the cross-device flake: the nine sequential
    // SELECTs take seconds, and a feed added in Settings during that
    // round trip used to be dropped by the merge (snapshot taken at
    // call time), so Send refused with "has no price yet" until the
    // next event-triggered pull restored it. The fake client's first
    // SELECT flips the holder mid-fetch, simulating that local add.
    const holder: { snap: { orders: never[]; feeds: { feedNumber: number; feedName: string; pricePerLb: number }[]; customers: never[]; sales: never[]; notifications: never[] } } = {
      snap: { orders: [], feeds: [], customers: [], sales: [], notifications: [] },
    };
    const client = fakeClient((table) => {
      if (table === "orders") {
        holder.snap = {
          orders: [],
          feeds: [{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 }],
          customers: [],
          sales: [],
          notifications: [],
        };
      }
      return [];
    });
    const pulled = await pullBoard(client, () => holder.snap, lookup);
    expect(pulled).not.toBeNull();
    expect(pulled!.feeds).toHaveLength(1);
    expect(pulled!.feeds[0]).toMatchObject({ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 });
  });
});

describe("startBoardSync subscribe watchdog (stub channel, fake timers)", () => {
  // Regression test for the §116 cross-device flake (coordinator runs
  // 2026-11-29): the TV showed the order but never the weighed amount,
  // even though the capture row had landed in Supabase. The engine had
  // NO path out of a channel that never reports a status: SUBSCRIBED
  // triggers a pull, CLOSED / TIMED_OUT / CHANNEL_ERROR schedule a
  // resubscribe, but a socket stuck connecting (or a join never acked)
  // fires NEITHER callback, so the tab stays deaf past the spec's 15 s
  // window. The watchdog (5 s, lib/sync.ts) tears such a channel down,
  // resubscribes, and pulls.
  function fakeRealtimeClient(autoStatus: string | null) {
    const calls = { channel: 0, subscribe: 0, removeChannel: 0, pulls: 0 };
    const callbacks: Array<(status: string) => void> = [];
    const channelStub = {
      on: () => channelStub,
      subscribe: (cb: (status: string) => void) => {
        calls.subscribe += 1;
        callbacks.push(cb);
        if (autoStatus) cb(autoStatus);
        return channelStub;
      },
    };
    const client = {
      auth: {
        getSession: async () => ({ data: { session: {} }, error: null }),
      },
      channel: () => {
        calls.channel += 1;
        return channelStub;
      },
      removeChannel: async () => {
        calls.removeChannel += 1;
        return {};
      },
      from: () => ({
        select: async () => {
          calls.pulls += 1;
          return { data: [], error: null };
        },
      }),
    } as unknown as SupabaseClient;
    return { client, calls, callbacks };
  }

  function testHost() {
    const applied: PulledState[] = [];
    const host: SyncHost = {
      getSnapshot: () => ({ orders: [], feeds: [], customers: [], sales: [], notifications: [] }),
      priceLookup: lookup,
      applyPulled: (pulled: PulledState) => {
        applied.push(pulled);
      },
      isActive: () => true,
    };
    return { host, applied };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    stubClientHolder.current = null;
    vi.useRealTimers();
  });

  it("resubscribes and pulls when the channel never reports a status", async () => {
    const { client, calls } = fakeRealtimeClient(null);
    stubClientHolder.current = client;
    const { host, applied } = testHost();

    const engine = await startBoardSync(host);
    expect(engine).not.toBeNull();
    expect(applied).toHaveLength(1); // initial pull only
    expect(calls.channel).toBe(1);

    // Just short of the 5 s window: still limbo, still nothing.
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls.channel).toBe(1);
    expect(applied).toHaveLength(1);

    // Past the window the watchdog fires: teardown + resubscribe + pull.
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.removeChannel).toBe(1);
    expect(calls.channel).toBe(2);
    expect(applied).toHaveLength(2);
    engine!.stop();
  });

  it("does not resubscribe when the channel reports SUBSCRIBED", async () => {
    const { client, calls } = fakeRealtimeClient("SUBSCRIBED");
    stubClientHolder.current = client;
    const { host, applied } = testHost();

    const engine = await startBoardSync(host);
    expect(engine).not.toBeNull();
    // The SUBSCRIBED-triggered pull is fire-and-forget: flush it.
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toHaveLength(2); // initial pull + SUBSCRIBED pull
    expect(calls.channel).toBe(1);

    await vi.advanceTimersByTimeAsync(10000);
    expect(calls.channel).toBe(1);
    expect(calls.removeChannel).toBe(0);
    expect(applied).toHaveLength(2);
    engine!.stop();
  });

  it("an error status still resubscribes on the existing 2 s path", async () => {
    const { client, calls, callbacks } = fakeRealtimeClient(null);
    stubClientHolder.current = client;
    const { host, applied } = testHost();

    const engine = await startBoardSync(host);
    expect(engine).not.toBeNull();
    expect(applied).toHaveLength(1);

    callbacks[0]("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.channel).toBe(2);
    expect(applied).toHaveLength(2);
    engine!.stop();
  });
});

describe("§117 feeds-first + heal/reconcile", () => {
  it("enqueueFeedUpserts dedupes by feed and is insert-only", () => {
    enqueueFeedUpserts([
      { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
      { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.99 },
      { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
    ]);
    const outbox = loadOutbox();
    expect(outbox).toHaveLength(2);
    // First occurrence wins; a later re-price of the same feed does not
    // enqueue a second upsert for it.
    expect(outbox[0].row).toEqual({ feed_number: 7, feed_name: "Cracked Corn", price_per_lb: 0.32 });
    expect(outbox[0].onConflict).toBe("ignore");
    expect(outbox[1]).toMatchObject({ dedupeKey: "feed-8", onConflict: "ignore" });
  });

  it("enqueueCaptureSync enqueues the feed first when name + price are known, and nothing when they are not", () => {
    enqueueCaptureSync({
      id: "44444444-4444-4444-8444-444444444444",
      customerNumber: 16,
      feedNumber: 7,
      tareLb: 100,
      fullWeightLb: 230,
      netLb: 130,
      orderLocalId: null,
      createdAtMs: Date.parse(STAMP),
      updatedAtIso: STAMP,
      feedName: "Cracked Corn",
      pricePerLb: 0.32,
    });
    const withFeed = loadOutbox();
    expect(withFeed).toHaveLength(2);
    expect(withFeed[0]).toMatchObject({ table: "feeds", dedupeKey: "feed-7", onConflict: "ignore" });
    expect(withFeed[1]).toMatchObject({ table: "captures", dedupeKey: "capture-44444444-4444-4444-8444-444444444444" });

    localStorage.clear();
    enqueueCaptureSync({
      id: "55555555-5555-4555-8555-555555555555",
      customerNumber: 16,
      feedNumber: 7,
      tareLb: null,
      fullWeightLb: 230,
      netLb: 130,
      orderLocalId: null,
      createdAtMs: Date.parse(STAMP),
      updatedAtIso: STAMP,
    });
    expect(loadOutbox()).toHaveLength(1);
  });

  it("healCaptureId is deterministic, a valid uuid, and distinct per feed and order", () => {
    const a = healCaptureId(REMOTE_UUID, 9);
    expect(a).toBe(healCaptureId(REMOTE_UUID, 9));
    expect(isUuid(a)).toBe(true);
    expect(healCaptureId(REMOTE_UUID, 7)).not.toBe(a);
    expect(healCaptureId(REMOTE_UUID_2, 9)).not.toBe(a);
  });

  it("mergeOrders: a tie with fewer remote lines reports a line win, and no local win", () => {
    const local = [
      testOrder({
        updatedAtMs: Date.parse(STAMP),
        lines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
        ],
      }),
    ];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ updated_at: STAMP })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(result.localWins).toHaveLength(0);
    expect(result.lineWins).toHaveLength(1);
    expect(result.lineWins[0].id).toBe("ord-16-1");
  });

  it("mergeOrders: no line win when the remote copy is newer (remote is trusted)", () => {
    const local = [
      testOrder({
        updatedAtMs: Date.parse(OLDER),
        lines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
        ],
      }),
    ];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ updated_at: NEWER })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(result.lineWins).toHaveLength(0);
    expect(result.orders[0].lines).toHaveLength(1);
  });

  it("mergeOrders: an adopted order (identity id-map entry) is never missing-remote-healed, but a locally-created uuid-id order is", () => {
    const now = Date.now();
    // Adopted shape: the local id IS the remote uuid, recorded as an
    // identity entry when the row was adopted — it landed once, so its
    // absence now means deleted elsewhere, not stranded. Healing it
    // would resurrect the delete on every pull.
    const adopted = testOrder({
      id: REMOTE_UUID,
      updatedAtMs: now,
      createdAtMs: now,
    });
    const adoptedResult = mergeOrders(
      [adopted],
      [],
      [],
      [],
      { [REMOTE_UUID]: REMOTE_UUID },
      [],
      lookup
    );
    expect(adoptedResult.missingRemoteWins).toHaveLength(0);

    // Locally-created shape: the New order form mints bare-uuid ids
    // too, but the map entry points at a DIFFERENT remote uuid (or
    // there is none) — the heal must still fire for stranded orders.
    const localUuid = "99999999-9999-4999-8999-999999999999";
    const created = testOrder({ id: localUuid, updatedAtMs: now, createdAtMs: now });
    const createdResult = mergeOrders([created], [], [], [], { [localUuid]: REMOTE_UUID }, [], lookup);
    expect(createdResult.missingRemoteWins).toHaveLength(1);
    expect(createdResult.missingRemoteWins[0].id).toBe(localUuid);
    const neverSynced = testOrder({ id: localUuid, updatedAtMs: now, createdAtMs: now });
    const neverSyncedResult = mergeOrders([neverSynced], [], [], [], {}, [], lookup);
    expect(neverSyncedResult.missingRemoteWins).toHaveLength(1);
  });

  it("mergeOrders: a recent local order with no remote row is a missing-remote win; an old one is not", () => {
    const now = Date.now();
    const recent = testOrder({ updatedAtMs: now, createdAtMs: now });
    const old = testOrder({
      id: "ord-old",
      updatedAtMs: now - MISSING_REMOTE_HEAL_WINDOW_MS - 1000,
      createdAtMs: now - MISSING_REMOTE_HEAL_WINDOW_MS - 1000,
    });
    const result = mergeOrders([recent, old], [], [], [], {}, [], lookup);
    expect(result.missingRemoteWins).toHaveLength(1);
    expect(result.missingRemoteWins[0].id).toBe("ord-16-1");
  });

  it("mergeOrders: a tombstoned missing-remote order is not healed", () => {
    const now = Date.now();
    const local = [testOrder({ updatedAtMs: now, createdAtMs: now })];
    const result = mergeOrders(
      local,
      [],
      [],
      [],
      { "ord-16-1": REMOTE_UUID },
      [{ table: "orders", remoteId: REMOTE_UUID, deletedAtMs: now }],
      lookup
    );
    expect(result.missingRemoteWins).toHaveLength(0);
  });

  it("mergeOrders: a tie with a single captured line and no remote captures reports a capture win", () => {
    const local = [
      testOrder({
        updatedAtMs: Date.parse(STAMP),
        status: "weighing",
        lines: [{ feedNumber: 9, feedName: "Layer Pellets", qtyLb: 125, pricePerLb: 0.41 }],
        capturedLines: [{ feedNumber: 9, feedName: "Layer Pellets", qtyLb: 110, pricePerLb: 0.41 }],
        tareLb: 100,
        fullWeightLb: 210,
        netLb: 110,
      }),
    ];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ updated_at: STAMP })],
      [remoteLineRow({ feed_number: 9, qty_lb: 125, price_per_lb: 0.41 })],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(result.localWins).toHaveLength(0);
    expect(result.captureWins).toHaveLength(1);
    expect(result.captureWins[0]).toMatchObject({
      orderLocalId: "ord-16-1",
      customerNumber: 16,
      feedNumber: 9,
      tareLb: 100,
      fullWeightLb: 210,
      netLb: 110,
    });
  });

  it("mergeOrders: no capture win when remote captures exist, or when the remote copy is newer", () => {
    const weighed = testOrder({
      updatedAtMs: Date.parse(STAMP),
      status: "weighing",
      capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 }],
      tareLb: 100,
      fullWeightLb: 230,
      netLb: 130,
    });
    const withRemoteCapture = mergeOrders(
      [weighed],
      [remoteOrderRow({ updated_at: STAMP })],
      [remoteLineRow()],
      [
        {
          id: "88888888-8888-4888-8888-888888888888",
          customer_number: 16,
          feed_number: 7,
          tare_lb: 100,
          full_weight_lb: 230,
          net_lb: 130,
          created_at: STAMP,
          order_id: REMOTE_UUID,
          updated_at: STAMP,
        },
      ],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(withRemoteCapture.captureWins).toHaveLength(0);
    const remoteNewer = mergeOrders(
      [testOrder({ updatedAtMs: Date.parse(OLDER), status: "weighing" })],
      [remoteOrderRow({ updated_at: NEWER })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup
    );
    expect(remoteNewer.captureWins).toHaveLength(0);
  });

  it("pullBoard: a recent local order with no remote row comes back as a missing-remote win", async () => {
    const client = {
      from: () => ({ select: async () => ({ data: [], error: null }) }),
    } as unknown as SupabaseClient;
    const now = Date.now();
    const pulled = await pullBoard(
      client,
      () => ({
        orders: [testOrder({ updatedAtMs: now, createdAtMs: now })],
        feeds: [],
        customers: [],
        sales: [],
        notifications: [],
      }),
      lookup
    );
    expect(pulled).not.toBeNull();
    expect(pulled!.localMissingRemoteWins).toHaveLength(1);
    expect(pulled!.localLineWins).toHaveLength(0);
    expect(pulled!.localCaptureWins).toHaveLength(0);
  });

  it("pullBoard: a tie with missing remote lines comes back as a line win", async () => {
    // The tie needs the id map: without it the remote row looks
    // unmatched and is adopted instead of matched to the local order.
    saveIdMap({ "ord-16-1": REMOTE_UUID });
    const client = {
      from: (table: string) => ({
        select: async () => {
          if (table === "orders") return { data: [remoteOrderRow({ updated_at: STAMP })], error: null };
          if (table === "order_lines") return { data: [remoteLineRow()], error: null };
          return { data: [], error: null };
        },
      }),
    } as unknown as SupabaseClient;
    const pulled = await pullBoard(
      client,
      () => ({
        orders: [
          testOrder({
            updatedAtMs: Date.parse(STAMP),
            lines: [
              { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
              { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
            ],
          }),
        ],
        feeds: [],
        customers: [],
        sales: [],
        notifications: [],
      }),
      lookup
    );
    expect(pulled).not.toBeNull();
    expect(pulled!.localLineWins).toHaveLength(1);
    expect(pulled!.localOrderWins).toHaveLength(0);
  });
});

describe("§117.1 heal loop — deterministic line ids, no-delete heal, delete-before-lines", () => {
  it("orderLineId is deterministic, a valid uuid, distinct per feed and order, and never collides with a capture id", () => {
    const a = orderLineId(REMOTE_UUID, 7);
    expect(a).toBe(orderLineId(REMOTE_UUID, 7));
    expect(isUuid(a)).toBe(true);
    expect(orderLineId(REMOTE_UUID, 8)).not.toBe(a);
    expect(orderLineId(REMOTE_UUID_2, 7)).not.toBe(a);
    expect(orderLineId(REMOTE_UUID, 7)).not.toBe(healCaptureId(REMOTE_UUID, 7));
    // healCaptureId is unchanged by the shared-helper refactor.
    expect(healCaptureId(REMOTE_UUID, 9)).toBe(deterministicUuid(`capture-heal:${REMOTE_UUID}:9`));
  });

  it("orderLinesToRemoteRows mints the same row id on every call for the same (order, feed)", () => {
    const order = testOrder({
      lines: [
        { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
        { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
      ],
    });
    const first = orderLinesToRemoteRows(order, REMOTE_UUID, STAMP);
    const second = orderLinesToRemoteRows(order, REMOTE_UUID, STAMP);
    expect(first).toEqual(second);
    expect(first[0].id).toBe(orderLineId(REMOTE_UUID, 7));
    expect(first[1].id).toBe(orderLineId(REMOTE_UUID, 8));
  });

  it("enqueueOrderHeal enqueues feeds + order + lines with NO delete, and a repeated heal reuses the same line ids without growing the queue", () => {
    const order = testOrder({
      lines: [
        { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
        { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
      ],
    });
    const remoteId = enqueueOrderHeal(order, STAMP);
    expect(remoteId).not.toBeNull();
    const first = loadOutbox();
    expect(first).toHaveLength(5);
    expect(first[0]).toMatchObject({ table: "feeds", op: "upsert", dedupeKey: "feed-7" });
    expect(first[1]).toMatchObject({ table: "feeds", op: "upsert", dedupeKey: "feed-8" });
    expect(first[2]).toMatchObject({ table: "orders", op: "upsert", dedupeKey: "order-ord-16-1" });
    expect(first.some((e) => e.op === "delete")).toBe(false);
    expect(first[3]).toMatchObject({ table: "order_lines", op: "upsert", dedupeKey: `order-line-${remoteId}-7` });
    expect(first[3].row).toMatchObject({ id: orderLineId(remoteId!, 7) });
    expect(first[4]).toMatchObject({ table: "order_lines", op: "upsert", dedupeKey: `order-line-${remoteId}-8` });
    expect(first[4].row).toMatchObject({ id: orderLineId(remoteId!, 8) });

    // The loop's fuel was a heal that re-minted fresh line uuids and
    // re-appended a delete on every pull. A second heal now coalesces
    // onto the same entries with the same row ids.
    enqueueOrderHeal(order, STAMP);
    const second = loadOutbox();
    expect(second).toHaveLength(5);
    expect(second).toEqual(first);
  });

  it("enqueueOrderSync still carries the delete (mutation path), dedupe-keyed so repeats coalesce", () => {
    const order = testOrder();
    enqueueOrderSync(order, STAMP);
    enqueueOrderSync(order, STAMP);
    const outbox = loadOutbox();
    expect(outbox.filter((e) => e.op === "delete")).toHaveLength(1);
    expect(outbox).toHaveLength(4);
  });

  it("mergeOrders: once the healed lines have landed, the tie no longer reports a line win (heals converge)", () => {    const local = [
      testOrder({
        updatedAtMs: Date.parse(STAMP),
        lines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
        ],
      }),
    ];
    const idMap = { "ord-16-1": REMOTE_UUID };
    const before = mergeOrders(local, [remoteOrderRow({ updated_at: STAMP })], [remoteLineRow()], [], idMap, [], lookup);
    expect(before.lineWins).toHaveLength(1);
    const after = mergeOrders(
      local,
      [remoteOrderRow({ updated_at: STAMP })],
      [remoteLineRow(), remoteLineRow({ id: "44444444-4444-4444-8444-444444444444", feed_number: 8, qty_lb: 145, price_per_lb: 0.28 })],
      [],
      idMap,
      [],
      lookup
    );
    expect(after.lineWins).toHaveLength(0);
    expect(after.localWins).toHaveLength(0);
  });
});

describe("§117.1 test clear — direct deletes + outbox purge", () => {
  const STRANDED_901 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const REAL_901 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  const KNOWN_902 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";

  function fakeClearClient(
    rows: Record<string, { id: string; order_id?: string | null }[]>,
    failTables: Set<string> = new Set()
  ) {
    const deletes: { table: string; column: string; ids: unknown[] }[] = [];
    const client = {
      from: (table: string) => ({
        select: (_cols: string) => ({
          in: async (_col: string, _vals: unknown[]) => ({ data: rows[table] ?? [], error: null }),
        }),
        delete: () => ({
          in: async (column: string, ids: unknown[]) => {
            deletes.push({ table, column, ids });
            if (failTables.has(table)) return { error: { message: `boom ${table}` } };
            return { error: null };
          },
        }),
      }),
    } as unknown as SupabaseClient;
    return { client, deletes };
  }

  it("deletes in FK-safe order, finds a stranded order by customer number, and keeps a real order sharing customer 901", async () => {
    const { client, deletes } = fakeClearClient({
      orders: [
        { id: STRANDED_901 },
        { id: REAL_901 },
        { id: KNOWN_902 },
      ],
      sales: [
        { id: "sale-test-901", order_id: STRANDED_901 },
        { id: "sale-real", order_id: REAL_901 },
      ],
      weigh_ins: [
        { id: "wi-test", order_id: KNOWN_902 },
        { id: "wi-real", order_id: REAL_901 },
      ],
      captures: [
        { id: "cap-test", order_id: KNOWN_902 },
        { id: "cap-real", order_id: REAL_901 },
        { id: "cap-null", order_id: null },
      ],
    });
    const result = await deleteTestRowsRemote(client, {
      testOrderRemoteIds: [KNOWN_902],
      keepOrderRemoteIds: [REAL_901],
      removeCustomerNumbers: [901, 902, 903],
      removeFeedNumbers: [7, 8, 9],
    });
    expect(result.errors).toEqual([]);
    // Children before parents, feeds last; the real 901 order and
    // everything linked to it survives; the stranded 901 (never in
    // this device's id map) is found by customer number.
    expect(deletes).toEqual([
      { table: "sale_lines", column: "sale_id", ids: ["sale-test-901"] },
      { table: "sales", column: "id", ids: ["sale-test-901"] },
      { table: "weigh_in_lines", column: "weigh_in_id", ids: ["wi-test"] },
      { table: "weigh_ins", column: "id", ids: ["wi-test"] },
      { table: "captures", column: "id", ids: ["cap-test", "cap-null"] },
      { table: "order_lines", column: "order_id", ids: [KNOWN_902, STRANDED_901] },
      { table: "orders", column: "id", ids: [KNOWN_902, STRANDED_901] },
      { table: "customers", column: "customer_number", ids: [901, 902, 903] },
      { table: "feeds", column: "feed_number", ids: [7, 8, 9] },
    ]);
  });

  it("one failing table is recorded and the rest still run; an empty project issues no deletes", async () => {
    const { client, deletes } = fakeClearClient(
      {
        orders: [{ id: KNOWN_902 }],
        sales: [{ id: "sale-test-902", order_id: KNOWN_902 }],
        weigh_ins: [],
        captures: [],
      },
      new Set(["sales"])
    );
    const result = await deleteTestRowsRemote(client, {
      testOrderRemoteIds: [KNOWN_902],
      keepOrderRemoteIds: [],
      removeCustomerNumbers: [902],
      removeFeedNumbers: [9],
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("sales");
    expect(deletes.map((d) => d.table)).toEqual([
      "sale_lines",
      "sales",
      "order_lines",
      "orders",
      "customers",
      "feeds",
    ]);

    const empty = fakeClearClient({});
    const emptyResult = await deleteTestRowsRemote(empty.client, {
      testOrderRemoteIds: [],
      keepOrderRemoteIds: [],
      removeCustomerNumbers: [901, 902, 903],
      removeFeedNumbers: [7, 8, 9],
    });
    expect(emptyResult.errors).toEqual([]);
    expect(empty.deletes).toEqual([
      { table: "customers", column: "customer_number", ids: [901, 902, 903] },
      { table: "feeds", column: "feed_number", ids: [7, 8, 9] },
    ]);
  });

  it("purgeTestOutboxEntries removes test upserts, keeps deletes and real rows", () => {
    const ctx = {
      testOrderRemoteIds: new Set([STRANDED_901]),
      testCustomerNumbers: [902, 903],
      removedFeedNumbers: [7, 8, 9],
      testSaleIds: new Set(["sale-test-901"]),
      testWeighInIds: new Set(["test-notif-903"]),
    };
    const upsert = (table: string, row: Record<string, unknown>, id: string) =>
      createSyncEntry(table, row, { dedupeKey: id, id });
    saveOutbox([
      upsert("orders", { id: STRANDED_901 }, "u-order-test"),
      upsert("order_lines", { order_id: STRANDED_901, feed_number: 7 }, "u-line-test"),
      upsert("orders", { id: REAL_901 }, "u-order-real"),
      upsert("customers", { customer_number: 903 }, "u-cust-903"),
      upsert("customers", { customer_number: 42 }, "u-cust-42"),
      upsert("feeds", { feed_number: 7 }, "u-feed-7"),
      upsert("feeds", { feed_number: 10 }, "u-feed-10"),
      upsert("sales", { id: "sale-test-901", customer_number: 901 }, "u-sale-test"),
      upsert("captures", { customer_number: 903, order_id: null }, "u-cap-903"),
      upsert("captures", { customer_number: 901, order_id: REAL_901 }, "u-cap-real"),
      upsert("weigh_in_lines", { weigh_in_id: "test-notif-903" }, "u-wil-test"),
      createSyncEntry("orders", {}, { op: "delete", deleteKey: { column: "id", value: STRANDED_901 }, id: "u-del-test" }),
    ]);
    const removed = purgeTestOutboxEntries(ctx);
    expect(removed).toBe(7);
    expect(loadOutbox().map((e) => e.id)).toEqual([
      "u-order-real",
      "u-cust-42",
      "u-feed-10",
      "u-cap-real",
      "u-del-test",
    ]);
    // The predicate itself never matches a delete entry.
    expect(
      isTestSyncEntry(
        createSyncEntry("orders", { id: STRANDED_901 }, { op: "delete", id: "x" }),
        ctx
      )
    ).toBe(false);
  });
});

describe("§117.2 drop path — a clear must actually clear the other device", () => {
  it("mergeOrders: an adopted order absent remotely DROPS (and its id-map entry goes), never heals", () => {
    // The live 2026-11-30 probe: front cleared, TV still showed all 3
    // test tickets after 60 s with no reload. The adopted order was
    // never healed (§117.1) but never dropped either — the merge had
    // no drop path, so it stayed local forever.
    const local = [testOrder({ id: REMOTE_UUID, customerNumber: 901, customerName: "TEST - Patel" })];
    const result = mergeOrders(local, [], [], [], { [REMOTE_UUID]: REMOTE_UUID }, [], lookup);
    expect(result.orders).toHaveLength(0);
    expect(result.droppedIds).toEqual([REMOTE_UUID]);
    expect(result.missingRemoteWins).toHaveLength(0);
    expect(result.localWins).toHaveLength(0);
    expect(result.idMap[REMOTE_UUID]).toBeUndefined();
  });

  it("mergeOrders: a locally-created order whose mapped id was never seen HEALS (the §117 random-order case)", () => {
    const local = [testOrder({ updatedAtMs: Date.now() })];
    const result = mergeOrders(local, [], [], [], { "ord-16-1": REMOTE_UUID }, [], lookup);
    expect(result.orders).toHaveLength(1);
    expect(result.droppedIds).toHaveLength(0);
    expect(result.missingRemoteWins).toHaveLength(1);
    expect(result.missingRemoteWins[0].id).toBe("ord-16-1");
  });

  it("mergeOrders: a locally-created order whose mapped id WAS seen remotely DROPS and never heals", () => {
    // The resurrection case: device B created the order, its flush
    // landed (or a pull saw it), device A cleared it. B must not
    // heal it back on the next pull.
    const local = [testOrder({ updatedAtMs: Date.now() })];
    const result = mergeOrders(
      local,
      [],
      [],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup,
      new Set([REMOTE_UUID])
    );
    expect(result.orders).toHaveLength(0);
    expect(result.droppedIds).toEqual(["ord-16-1"]);
    expect(result.missingRemoteWins).toHaveLength(0);
    expect(result.idMap["ord-16-1"]).toBeUndefined();
  });

  it("mergeOrders: a real order present remotely is never dropped", () => {
    const local = [testOrder({ updatedAtMs: Date.parse(OLDER) })];
    const result = mergeOrders(
      local,
      [remoteOrderRow({ status: "incoming", updated_at: STAMP })],
      [remoteLineRow()],
      [],
      { "ord-16-1": REMOTE_UUID },
      [],
      lookup,
      new Set([REMOTE_UUID])
    );
    expect(result.orders).toHaveLength(1);
    expect(result.droppedIds).toHaveLength(0);
    expect(result.orders[0].id).toBe("ord-16-1");
  });

  it("mergeOrders: a stale never-seen local order is kept (not dropped, not healed)", () => {
    const staleMs = Date.now() - MISSING_REMOTE_HEAL_WINDOW_MS - 1000;
    const local = [testOrder({ updatedAtMs: staleMs, createdAtMs: staleMs })];
    const result = mergeOrders(local, [], [], [], { "ord-16-1": REMOTE_UUID }, [], lookup);
    expect(result.orders).toHaveLength(1);
    expect(result.droppedIds).toHaveLength(0);
    expect(result.missingRemoteWins).toHaveLength(0);
  });

  it("mergeNotifications: a seen weigh-in absent remotely drops; an unseen one is kept", () => {
    const seenNote = {
      id: "weighin-seen",
      customerNumber: 16,
      lines: [{ feedNumber: 7, fullWeightLb: 230, netLb: 130 }],
      receivedAt: Date.parse(STAMP),
    };
    const unseenNote = {
      id: "weighin-local",
      customerNumber: 16,
      lines: [{ feedNumber: 7, fullWeightLb: 230, netLb: 130 }],
      receivedAt: Date.parse(STAMP),
    };
    const merged = mergeNotifications(
      [seenNote, unseenNote],
      [],
      [],
      {},
      new Set(["weighin-seen"])
    );
    expect(merged.map((n) => n.id)).toEqual(["weighin-local"]);
  });

  function fakeClient1172(rowsFor: (table: string) => unknown[] | { error: string }): SupabaseClient {
    return {
      from: (table: string) => ({
        select: async () => {
          const rows = rowsFor(table);
          if (rows && typeof rows === "object" && !Array.isArray(rows) && "error" in rows) {
            return { data: null, error: { message: (rows as { error: string }).error } };
          }
          return { data: rows as unknown[], error: null };
        },
      }),
    } as unknown as SupabaseClient;
  }

  it("pullBoard: an adopted order absent remotely drops and is reported in droppedOrderIds", async () => {
    saveIdMap({ [REMOTE_UUID]: REMOTE_UUID });
    const client = fakeClient1172(() => []);
    const pulled = await pullBoard(
      client,
      () => ({
        orders: [testOrder({ id: REMOTE_UUID, customerNumber: 901, customerName: "TEST - Patel" })],
        feeds: [],
        customers: [],
        sales: [],
        notifications: [],
      }),
      lookup
    );
    expect(pulled).not.toBeNull();
    expect(pulled!.orders).toHaveLength(0);
    expect(pulled!.droppedOrderIds).toEqual([REMOTE_UUID]);
    // The pruned id map is persisted, so the next pull cannot re-adopt it.
    expect(loadIdMap()[REMOTE_UUID]).toBeUndefined();
  });

  it("pullBoard: a seen locally-created order drops; a never-seen one heals", async () => {
    const localOrder = testOrder({ updatedAtMs: Date.now() });
    const snapshot = () => ({
      orders: [localOrder],
      feeds: [],
      customers: [],
      sales: [],
      notifications: [],
    });
    const emptyClient = fakeClient1172(() => []);
    saveIdMap({ "ord-16-1": REMOTE_UUID });

    const healed = await pullBoard(emptyClient, snapshot, lookup);
    expect(healed).not.toBeNull();
    expect(healed!.orders).toHaveLength(1);
    expect(healed!.droppedOrderIds).toHaveLength(0);
    expect(healed!.localMissingRemoteWins).toHaveLength(1);

    markSeenRemoteOrderIds([REMOTE_UUID]);
    const dropped = await pullBoard(emptyClient, snapshot, lookup);
    expect(dropped).not.toBeNull();
    expect(dropped!.orders).toHaveLength(0);
    expect(dropped!.droppedOrderIds).toEqual(["ord-16-1"]);
    expect(dropped!.localMissingRemoteWins).toHaveLength(0);
  });

  it("pullBoard: a successful pull marks its remote ids seen; a failed pull marks nothing and drops nothing", async () => {
    const okClient = fakeClient1172((table) => {
      if (table === "orders") return [remoteOrderRow()];
      if (table === "order_lines") return [remoteLineRow()];
      return [];
    });
    const pulled = await pullBoard(okClient, () => ({ orders: [], feeds: [], customers: [], sales: [], notifications: [] }), lookup);
    expect(pulled).not.toBeNull();
    expect(loadSeenRemoteOrderIds().has(REMOTE_UUID)).toBe(true);

    localStorage.clear();
    const badClient = fakeClient1172((table) => {
      if (table === "orders") return { error: "boom" };
      return [];
    });
    const failed = await pullBoard(
      badClient,
      () => ({
        orders: [testOrder({ id: REMOTE_UUID, customerNumber: 901, customerName: "TEST - Patel" })],
        feeds: [],
        customers: [],
        sales: [],
        notifications: [],
      }),
      lookup
    );
    expect(failed).toBeNull();
    expect(loadSeenRemoteOrderIds().size).toBe(0);
  });

  it("seen-remote sets: mark/load round-trips and dedupes", () => {
    markSeenRemoteOrderIds([REMOTE_UUID, REMOTE_UUID, REMOTE_UUID_2]);
    expect(loadSeenRemoteOrderIds()).toEqual(new Set([REMOTE_UUID, REMOTE_UUID_2]));
    markSeenRemoteWeighInIds(["w-1"]);
    expect(loadSeenRemoteWeighInIds()).toEqual(new Set(["w-1"]));
    expect(loadSeenRemoteOrderIds().has("w-1")).toBe(false);
  });
});
