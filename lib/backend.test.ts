import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  getBackendConfig,
  isBackendConfigured,
  createSyncEntry,
  queueAdd,
  queueRemove,
  buildSyncRequest,
  feedSyncRow,
  customerSyncRow,
  saleSyncRows,
  enqueueSync,
  flushSync,
  cancelFlushRetry,
  loadOutbox,
  saveOutbox,
  loadDeadLetter,
  purgeOutboxEntries,
  isPermanentFailure,
  SYNC_OUTBOX_KEY,
  type BackendConfig,
  type SyncEntry,
} from "./backend";
import { saleRecordForOrder, type Order } from "./data";
import { loadSeenRemoteOrderIds, loadSeenRemoteWeighInIds } from "./seenRemote";

const CONFIG: BackendConfig = { url: "https://example.supabase.co", anonKey: "anon-key" };

const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cancelFlushRetry();
  vi.useRealTimers();
  if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
  if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
  vi.unstubAllEnvs?.();
});

describe("getBackendConfig / isBackendConfigured", () => {
  it("is null when neither var is set", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(getBackendConfig()).toBeNull();
    expect(isBackendConfigured()).toBe(false);
  });

  it("is null when only one var is set", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(getBackendConfig()).toBeNull();
  });

  it("returns the config and trims a trailing slash", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co/";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    expect(getBackendConfig()).toEqual(CONFIG);
    expect(isBackendConfigured()).toBe(true);
  });
});

describe("buildSyncRequest", () => {
  it("upserts POST to /rest/v1/<table> with merge-duplicates", () => {
    const entry = createSyncEntry("feeds", { feed_number: 7, feed_name: "Feed 7", price_per_lb: 0.32 });
    const req = buildSyncRequest(CONFIG, entry)!;
    expect(req.url).toBe("https://example.supabase.co/rest/v1/feeds");
    expect(req.method).toBe("POST");
    expect(req.headers.Authorization).toBe("Bearer anon-key");
    expect(req.headers.apikey).toBe("anon-key");
    expect(req.headers.Prefer).toContain("resolution=merge-duplicates");
    expect(JSON.parse(req.body!)).toEqual({ feed_number: 7, feed_name: "Feed 7", price_per_lb: 0.32 });
  });

  it("deletes with an eq filter, and refuses a delete with no key", () => {
    const entry = createSyncEntry(
      "feeds",
      { feed_number: 7 },
      { op: "delete", deleteKey: { column: "feed_number", value: 7 } }
    );
    const req = buildSyncRequest(CONFIG, entry)!;
    expect(req.method).toBe("DELETE");
    expect(req.url).toBe("https://example.supabase.co/rest/v1/feeds?feed_number=eq.7");
    expect(req.body).toBeUndefined();
    expect(buildSyncRequest(CONFIG, createSyncEntry("feeds", {}, { op: "delete" }))).toBeNull();
  });
});

describe("queueAdd / queueRemove (pure)", () => {
  const entry = (table: string, dedupeKey?: string): SyncEntry =>
    createSyncEntry(table, { n: 1 }, { dedupeKey, id: `e-${table}-${dedupeKey ?? "x"}` });

  it("coalesces a repeat upsert for the same table + dedupeKey, keeping the first id", () => {
    const first = entry("feeds", "feed-7");
    const second = createSyncEntry("feeds", { n: 2 }, { dedupeKey: "feed-7", id: "e-second" });
    const q = queueAdd(queueAdd([], first), second);
    expect(q).toHaveLength(1);
    expect(q[0].id).toBe(first.id);
    expect(q[0].row).toEqual({ n: 2 });
  });

  it("does not coalesce across tables, ops, or missing keys", () => {
    const q = queueAdd(queueAdd(queueAdd([], entry("feeds", "k")), entry("customers", "k")), entry("feeds"));
    expect(q).toHaveLength(3);
  });

  it("queueRemove drops only the named entry", () => {
    const a = entry("feeds", "a");
    const b = entry("feeds", "b");
    expect(queueRemove([a, b], a.id)).toEqual([b]);
  });

  it("purgeOutboxEntries removes only matching entries and reports the count", () => {
    saveOutbox([entry("feeds", "feed-7"), entry("orders", "order-1"), entry("feeds", "feed-8")]);
    expect(purgeOutboxEntries((e) => e.table === "feeds")).toBe(2);
    expect(loadOutbox().map((e) => e.dedupeKey)).toEqual(["order-1"]);
    expect(purgeOutboxEntries(() => true)).toBe(1);
    expect(loadOutbox()).toEqual([]);
  });
});

describe("§117.1 queueAdd — a delete-lines entry always precedes its order's line upserts", () => {
  const ORDER = "11111111-1111-4111-8111-111111111111";
  const OTHER = "22222222-2222-4222-8222-222222222222";
  const line = (feed: number, orderId = ORDER, id = `line-${orderId}-${feed}`): SyncEntry =>
    createSyncEntry("order_lines", { id: `row-${feed}`, order_id: orderId, feed_number: feed, qty_lb: 100 }, {
      dedupeKey: `order-line-${orderId}-${feed}`,
      id,
    });
  const del = (orderId = ORDER, id = `del-${orderId}`): SyncEntry =>
    createSyncEntry("order_lines", {}, {
      op: "delete",
      dedupeKey: `order-lines-delete-${orderId}`,
      deleteKey: { column: "order_id", value: orderId },
      id,
    });
  const feedEntry = (feed: number): SyncEntry =>
    createSyncEntry("feeds", { n: 1 }, { dedupeKey: `feed-${feed}`, id: `e-feeds-feed-${feed}` });

  it("lines enqueued first, delete appended later: the delete moves before the lines", () => {
    const q = queueAdd(queueAdd(queueAdd([], line(7)), line(8)), del());
    expect(q.map((e) => e.id)).toEqual([`del-${ORDER}`, `line-${ORDER}-7`, `line-${ORDER}-8`]);
  });

  it("the verified-live inversion: a heal replacing a line in place while a delete sits after it puts the line back after the delete", () => {
    // Pass 1's surviving queue, as the verify agent traced it: the
    // new line entry in the OLD line's slot, the new delete appended
    // after it. Any later queueAdd must repair that order.
    const inverted = [line(7), del()];
    const q = queueAdd(inverted, feedEntry(7));
    expect(q.map((e) => e.id)).toEqual([`del-${ORDER}`, `line-${ORDER}-7`, "e-feeds-feed-7"]);
  });

  it("replacing a line upsert in place never moves it before its delete", () => {
    const q0 = queueAdd(queueAdd([], del()), line(7));
    const replaced = createSyncEntry(
      "order_lines",
      { id: "row-7-new", order_id: ORDER, feed_number: 7, qty_lb: 200 },
      { dedupeKey: `order-line-${ORDER}-7`, id: "line-new" }
    );
    const q = queueAdd(q0, replaced);
    expect(q.map((e) => e.id)).toEqual([`del-${ORDER}`, `line-${ORDER}-7`]);
    expect(q[1].row).toMatchObject({ qty_lb: 200 });
  });

  it("repeated deletes for one order coalesce to a single delete, still before the lines", () => {
    const q = queueAdd(queueAdd(queueAdd([], line(7)), del()), del());
    expect(q.filter((e) => e.op === "delete")).toHaveLength(1);
    expect(q.map((e) => e.id)).toEqual([`del-${ORDER}`, `line-${ORDER}-7`]);
  });

  it("a delete never moves lines belonging to another order", () => {
    const q = queueAdd(queueAdd(queueAdd([], line(7, OTHER)), line(7)), del());
    expect(q.map((e) => e.id)).toEqual([
      `line-${OTHER}-7`,
      `del-${ORDER}`,
      `line-${ORDER}-7`,
    ]);
  });
});

describe("row mappers", () => {
  it("feedSyncRow / customerSyncRow use the DB column names", () => {
    expect(feedSyncRow({ feedNumber: 7, feedName: "Feed 7", pricePerLb: 0.32 })).toEqual({
      feed_number: 7,
      feed_name: "Feed 7",
      price_per_lb: 0.32,
    });
    expect(
      customerSyncRow({ customerNumber: 16, name: "Customer 16", phone: "555", address: "1 Main St", lastSeenAtMs: 0, orderCount: 1, totalSpent: 0 })
    ).toEqual({ customer_number: 16, name: "Customer 16", phone: "555", address: "1 Main St", last_seen_at: new Date(0).toISOString() });
  });

  it("saleSyncRows carries the sale uuid into every line", () => {
    const order: Order = {
      id: "ord-1",
      customerNumber: 16,
      customerName: "Customer 16",
      customerPhone: "555",
      customerAddress: "1 Main St",
      lines: [{ feedNumber: 7, feedName: "Feed 7", qtyLb: 100, pricePerLb: 0.32 }],
      status: "done",
      delivery: false,
      scheduled: false,
      ageMin: 0,
      acknowledged: true,
      doneAtMs: new Date(2026, 10, 25, 12, 0, 0).getTime(),
    };
    const sale = saleRecordForOrder(order, undefined, "00000000-0000-4000-8000-000000000001");
    const { sale: row, lines } = saleSyncRows(sale);
    expect(row.id).toBe("00000000-0000-4000-8000-000000000001");
    expect(row.order_id).toBe("ord-1");
    expect(row.total_amount).toBeCloseTo(32, 2);
    expect(row.day).toBe("2026-11-25");
    expect(lines).toHaveLength(1);
    expect(lines[0].sale_id).toBe("00000000-0000-4000-8000-000000000001");
    expect(lines[0]).toMatchObject({ feed_number: 7, qty_lb: 100, amount: 32 });
  });
});

describe("outbox + flushSync (no network in tests: stub fetch)", () => {
  // §116: writes run as the authenticated role, so every flush test
  // passes a stub session token. The no-session case is its own test
  // below: the flush is a no-op and fetch is never called.
  const sessionToken = async () => "session-token";

  it("enqueueSync stores the entry and loadOutbox reads it back", () => {
    const entry = enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    expect(entry).not.toBeNull();
    expect(loadOutbox()).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(SYNC_OUTBOX_KEY)!)).toHaveLength(1);
  });

  it("flushSync is a no-op without a backend and never calls fetch", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => ({ ok: true, status: 200 }));
    const result = await flushSync(fetchStub, sessionToken);
    expect(fetchStub).not.toHaveBeenCalled();
    expect(result).toEqual({ flushed: 0, remaining: 1 });
    expect(loadOutbox()).toHaveLength(1);
  });

  it("flushSync is a no-op with no session and never calls fetch", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => ({ ok: true, status: 200 }));
    const result = await flushSync(fetchStub, async () => null);
    expect(fetchStub).not.toHaveBeenCalled();
    expect(result).toEqual({ flushed: 0, remaining: 1 });
    expect(loadOutbox()).toHaveLength(1);
  });

  it("flushSync sends entries in order, with the session token, and empties the outbox on success", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    enqueueSync("customers", { customer_number: 16 }, { dedupeKey: "cust-16" });
    const seen: string[] = [];
    const authHeaders: string[] = [];
    const fetchStub = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(url);
      authHeaders.push(init?.headers?.Authorization ?? "");
      return { ok: true, status: 201 };
    });
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 2, remaining: 0 });
    expect(seen).toEqual([
      "https://example.supabase.co/rest/v1/feeds",
      "https://example.supabase.co/rest/v1/customers",
    ]);
    expect(authHeaders).toEqual(["Bearer session-token", "Bearer session-token"]);
    expect(loadOutbox()).toEqual([]);
  });

  it("flushSync marks a 2xx orders/weigh_ins upsert seen (§117.2) and never marks a failure", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    enqueueSync("orders", { id: "11111111-1111-4111-8111-111111111111" }, { op: "upsert", dedupeKey: "order-1" });
    enqueueSync("weigh_ins", { id: "22222222-2222-4222-8222-222222222222" }, { op: "upsert", dedupeKey: "weigh-in-1" });
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    const fetchStub = vi.fn(async () => ({ ok: true, status: 201 }));
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 3, remaining: 0 });
    expect(loadSeenRemoteOrderIds()).toEqual(new Set(["11111111-1111-4111-8111-111111111111"]));
    expect(loadSeenRemoteWeighInIds()).toEqual(new Set(["22222222-2222-4222-8222-222222222222"]));
  });

  it("flushSync never marks seen when the upsert fails", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    enqueueSync("orders", { id: "11111111-1111-4111-8111-111111111111" }, { op: "upsert", dedupeKey: "order-1" });
    const fetchStub = vi.fn(async () => ({ ok: false, status: 500 }));
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 0, remaining: 1 });
    expect(loadSeenRemoteOrderIds().size).toBe(0);
  });

  it("flushSync stops at the first failure and keeps the rest queued", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    enqueueSync("feeds", { feed_number: 8 }, { dedupeKey: "feed-8" });
    const fetchStub = vi.fn(async (url: string) =>
      url.endsWith("/feeds") ? { ok: false, status: 500 } : { ok: true, status: 201 }
    );
    // Both entries POST to /rest/v1/feeds, so the first fails and the
    // flush stops: nothing is flushed, both stay queued.
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 0, remaining: 2 });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("flushSync never throws when fetch itself throws", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(flushSync(fetchStub, sessionToken)).resolves.toEqual({ flushed: 0, remaining: 1 });
    expect(loadOutbox()).toHaveLength(1);
  });

  it("saveOutbox tolerates a corrupt stored value on load", () => {
    localStorage.setItem(SYNC_OUTBOX_KEY, "{not json");
    expect(loadOutbox()).toEqual([]);
    saveOutbox([]);
    expect(loadOutbox()).toEqual([]);
  });
});

describe("flushSync retry (§116.15: a failed POST must not strand the outbox)", () => {
  // §116.15: the two-pass live spec failed because the phone's
  // mark-done write never landed — one failed POST stranded the
  // order status, and nothing retried it until the next mutation.
  const sessionToken = async () => "session-token";

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cancelFlushRetry();
    vi.useRealTimers();
  });

  function configured() {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  }

  it("retries a failed flush and drains the outbox once the POST succeeds", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    let calls = 0;
    const fetchStub = vi.fn(async () => {
      calls += 1;
      return calls < 3 ? { ok: false, status: 500 } : { ok: true, status: 201 };
    });
    const first = await flushSync(fetchStub, sessionToken);
    expect(first).toEqual({ flushed: 0, remaining: 1 });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(loadOutbox()[0].attempts).toBe(1);
    // First retry at 2 s: fails again (call 2), re-arms at 4 s.
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(loadOutbox()).toHaveLength(1);
    // Second retry at 4 s: succeeds, queue drains.
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchStub).toHaveBeenCalledTimes(3);
    expect(loadOutbox()).toEqual([]);
  });

  it("re-arms with backoff while the POST keeps failing, and cancelFlushRetry stops it", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => ({ ok: false, status: 500 }));
    await flushSync(fetchStub, sessionToken);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchStub).toHaveBeenCalledTimes(3);
    expect(loadOutbox()[0].attempts).toBe(3);
    cancelFlushRetry();
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchStub).toHaveBeenCalledTimes(3);
    expect(loadOutbox()).toHaveLength(1);
  });

  it("schedules no retry when there is no session", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => ({ ok: true, status: 200 }));
    const result = await flushSync(fetchStub, async () => null);
    expect(result).toEqual({ flushed: 0, remaining: 1 });
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

describe("§117: poison head, dead-letter, single-flight flush", () => {
  // The 2026-11-29 live failure: a feed-FK 409 on the first order_lines
  // upsert stranded the whole outbox, and concurrent fire-and-forget
  // flushes raced on the same localStorage queue. These tests lock the
  // three fixes: permanent 4xx goes to a dead-letter and the flush
  // continues past it; 5xx/408/429 keep retrying; concurrent flushes
  // serialize and a mid-flush enqueue is picked up, never clobbered.
  const sessionToken = async () => "session-token";

  function configured() {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  }

  it("isPermanentFailure: 4xx except 408/429; 5xx and network are retryable", () => {
    expect(isPermanentFailure(400)).toBe(true);
    expect(isPermanentFailure(409)).toBe(true);
    expect(isPermanentFailure(403)).toBe(true);
    expect(isPermanentFailure(408)).toBe(false);
    expect(isPermanentFailure(429)).toBe(false);
    expect(isPermanentFailure(500)).toBe(false);
    expect(isPermanentFailure(201)).toBe(false);
  });

  it("buildSyncRequest uses ignore-duplicates when onConflict is ignore", () => {
    const ignored = createSyncEntry("feeds", { feed_number: 7 }, { onConflict: "ignore" });
    expect(buildSyncRequest(CONFIG, ignored)!.headers.Prefer).toBe(
      "resolution=ignore-duplicates,return=minimal"
    );
    const merged = createSyncEntry("feeds", { feed_number: 7 });
    expect(buildSyncRequest(CONFIG, merged)!.headers.Prefer).toBe(
      "resolution=merge-duplicates,return=minimal"
    );
  });

  it("a permanent 409 head is dead-lettered (logged) and the flush continues past it", async () => {
    configured();
    enqueueSync("order_lines", { feed_number: 7 }, { dedupeKey: "order-line-x-7" });
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    enqueueSync("customers", { customer_number: 902 }, { dedupeKey: "cust-902" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen: string[] = [];
    const fetchStub = vi.fn(async (url: string) => {
      seen.push(url);
      return url.endsWith("/order_lines") ? { ok: false, status: 409 } : { ok: true, status: 201 };
    });
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 2, remaining: 0, deadLettered: 1 });
    expect(seen).toEqual([
      "https://example.supabase.co/rest/v1/order_lines",
      "https://example.supabase.co/rest/v1/feeds",
      "https://example.supabase.co/rest/v1/customers",
    ]);
    expect(loadOutbox()).toEqual([]);
    const dead = loadDeadLetter();
    expect(dead).toHaveLength(1);
    expect(dead[0]).toMatchObject({ status: 409 });
    expect(dead[0].entry).toMatchObject({ table: "order_lines", dedupeKey: "order-line-x-7" });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a 500 head stays queued, is not dead-lettered, and keeps its attempts", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => ({ ok: false, status: 500 }));
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 0, remaining: 1 });
    expect(loadOutbox()).toHaveLength(1);
    expect(loadOutbox()[0].attempts).toBe(1);
    expect(loadDeadLetter()).toEqual([]);
  });

  it("429 (rate limit) retries instead of dead-lettering", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 });
    const fetchStub = vi.fn(async () => ({ ok: false, status: 429 }));
    const result = await flushSync(fetchStub, sessionToken);
    expect(result).toEqual({ flushed: 0, remaining: 1 });
    expect(loadDeadLetter()).toEqual([]);
  });

  it("an entry enqueued while a flush is sending is picked up, not clobbered", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    let resolveFirst!: (v: { ok: boolean; status: number }) => void;
    const first = new Promise<{ ok: boolean; status: number }>((r) => {
      resolveFirst = r;
    });
    let calls = 0;
    const fetchStub = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return first;
      return { ok: true, status: 201 };
    });
    const p1 = flushSync(fetchStub, sessionToken);
    // Let the flush start and issue its first POST, then land a second
    // write while that POST is still in flight: pre-§117 the flush's
    // final saveOutbox(snapshot) overwrote exactly this entry.
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchStub).toHaveBeenCalledTimes(1);
    enqueueSync("customers", { customer_number: 16 }, { dedupeKey: "cust-16" });
    resolveFirst({ ok: true, status: 201 });
    const result = await p1;
    expect(result).toEqual({ flushed: 2, remaining: 0 });
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(loadOutbox()).toEqual([]);
  });

  it("concurrent flushSync calls serialize: the second waits and nothing is sent twice", async () => {
    configured();
    enqueueSync("feeds", { feed_number: 7 }, { dedupeKey: "feed-7" });
    enqueueSync("customers", { customer_number: 16 }, { dedupeKey: "cust-16" });
    let resolveFirst!: (v: { ok: boolean; status: number }) => void;
    const first = new Promise<{ ok: boolean; status: number }>((r) => {
      resolveFirst = r;
    });
    let slowCalls = 0;
    const slowFetch = vi.fn(async () => {
      slowCalls += 1;
      if (slowCalls === 1) return first;
      return { ok: true, status: 201 };
    });
    const fastFetch = vi.fn(async () => ({ ok: true, status: 201 }));
    const p1 = flushSync(slowFetch, sessionToken);
    const p2 = flushSync(fastFetch, sessionToken);
    await new Promise((r) => setTimeout(r, 0));
    resolveFirst({ ok: true, status: 201 });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(slowFetch).toHaveBeenCalledTimes(2);
    expect(fastFetch).not.toHaveBeenCalled();
    expect(r1.flushed).toBe(2);
    expect(r2).toEqual({ flushed: 0, remaining: 0 });
    expect(loadOutbox()).toEqual([]);
  });

  it("anomaly (2026-11-29): concurrent flushes never let a customer overtake a failed head", async () => {
    // Reproduction of the exact loadTestOrders interleaving: per order,
    // enqueue the order row + delete-lines + line upserts, then the
    // customer upsert, then a fire-and-forget flush — three times, plus
    // one final flush — with the OLD queue shape (no feeds-first) and
    // a RETRYABLE failure on the lines. The 500 stands in for the old
    // 409: the new code dead-letters a 409 and continues past it, which
    // is the intended fix, so a 409 cannot reproduce the old stall; a
    // 500 keeps the old stop-at-head behavior and is the faithful
    // stand-in for "a flush that cannot pass the head". The per-POST
    // latency makes the four flushes genuinely interleave.
    //
    // Result: NO customer POST is ever issued, while the order row
    // (which precedes the head) does land. A concurrent-flush race
    // therefore CANNOT explain the live anomaly — customers 902/903 in
    // Supabase while orders 902/903 and all lines are absent. The live
    // timestamps prove two episodes instead: customers inserted
    // 01:07:55-56Z, order 901 inserted 01:09:19Z (83 s later), with
    // last_seen_at == first_seen_at (no re-upsert after 01:07:56).
    // The customers landed in an earlier episode; the order row landed
    // in a later flush that sent the head and died at the line FK.
    // (See DESIGN.md §117 for the full evidence.)
    configured();
    const posts: { url: string; body: Record<string, unknown> }[] = [];
    const failLines = { current: true };
    const fetchStub = vi.fn(async (url: string, init?: { body?: string }) => {
      await new Promise((r) => setTimeout(r, 5));
      posts.push({ url, body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} });
      if (failLines.current && url.endsWith("/order_lines")) return { ok: false, status: 500 };
      return { ok: true, status: 201 };
    });
    // Token getter with a real async hop, like the production dynamic import.
    const slowToken = async () => {
      await new Promise((r) => setTimeout(r, 0));
      return "session-token";
    };
    const flushes: Promise<unknown>[] = [];
    const remoteIds = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ];
    const customers = [
      { customerNumber: 901, name: "TEST - Patel" },
      { customerNumber: 902, name: "TEST - Garcia" },
      { customerNumber: 903, name: "TEST - Thompson" },
    ];
    const lineFeeds = [[7, 8], [7], [9]];
    for (let i = 0; i < 3; i++) {
      const remoteId = remoteIds[i];
      enqueueSync(
        "orders",
        { id: remoteId, customer_number: customers[i].customerNumber, status: "incoming" },
        { dedupeKey: `order-test-${customers[i].customerNumber}` }
      );
      enqueueSync("order_lines", {}, { op: "delete", deleteKey: { column: "order_id", value: remoteId } });
      for (const feed of lineFeeds[i]) {
        enqueueSync(
          "order_lines",
          { id: `line-${customers[i].customerNumber}-${feed}`, order_id: remoteId, feed_number: feed, qty_lb: 100 },
          { dedupeKey: `order-line-${remoteId}-${feed}` }
        );
      }
      enqueueSync(
        "customers",
        customerSyncRow({
          customerNumber: customers[i].customerNumber,
          name: customers[i].name,
          phone: "",
          address: "",
          lastSeenAtMs: Date.parse("2026-11-29T12:00:00.000Z"),
          orderCount: 1,
          totalSpent: 0,
        }),
        { dedupeKey: `cust-${customers[i].customerNumber}` }
      );
      flushes.push(flushSync(fetchStub, slowToken));
    }
    flushes.push(flushSync(fetchStub, slowToken));
    await Promise.all(flushes);
    expect(posts.filter((p) => p.url.endsWith("/customers"))).toEqual([]);
    expect(posts.filter((p) => p.url.endsWith("/orders"))).toHaveLength(1);
    expect(posts.filter((p) => p.url.endsWith("/orders"))[0].body).toMatchObject({
      customer_number: 901,
    });
    // Once the failure clears, a fresh flush drains everything behind
    // the head — including all three customers, in queue order.
    failLines.current = false;
    const drained = await flushSync(fetchStub, sessionToken);
    expect(drained.remaining).toBe(0);
    expect(
      posts
        .filter((p) => p.url.endsWith("/customers"))
        .map((p) => p.body.customer_number)
    ).toEqual([901, 902, 903]);
    expect(loadOutbox()).toEqual([]);
  });
});
