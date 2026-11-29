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
  SYNC_OUTBOX_KEY,
  type BackendConfig,
  type SyncEntry,
} from "./backend";
import { saleRecordForOrder, type Order } from "./data";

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
