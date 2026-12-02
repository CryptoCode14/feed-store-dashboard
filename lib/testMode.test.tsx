// §114 test mode: pure builders, store load/clear, badges, fill-a-test-order.
// The live app starts EMPTY — these tests seed an empty board (or a
// board with one real order) and drive load/clear through the store.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import { renderHook, type RenderHookResult } from "@testing-library/react";
import { StoreProvider, useStore, LS_KEY, type Store } from "./store";
import {
  TEST_CUSTOMER_NUMBERS,
  TEST_FEED_VALUES,
  TEST_NOTIFICATION_ID,
  buildTestNotification,
  buildTestOrders,
  isTestNotificationId,
  isTestOrderId,
  testFeedsToAdd,
  testOrderId,
} from "./testMode";
import { displayLines, orderCost, perFeedAmounts, type Order, type SaleRecord } from "./data";
import { loadOutbox } from "./backend";
import { SYNC_ID_MAP_KEY } from "./sync";
import { TEST_FEEDS, fixtureState } from "../tests/fixtures";
import TvBoard from "../components/TvBoard";
import FrontApp from "../components/FrontApp";
import PhoneRemote from "../components/PhoneRemote";

// FrontApp calls useSearchParams() from next/navigation, which returns
// null outside the Next router. Mock it to an empty query string
// (same mock as components/FrontApp.test.tsx).
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = 1794000000000; // fixed "now" for the pure builders

describe("testMode pure helpers", () => {
  it("test feed values match the fixture test feeds for 7, 8, 9", () => {
    for (const f of TEST_FEED_VALUES) {
      const fixture = TEST_FEEDS.find((x) => x.feedNumber === f.feedNumber)!;
      expect(f.feedName).toBe(fixture.feedName);
      expect(f.pricePerLb).toBe(fixture.pricePerLb);
    }
  });

  it("buildTestOrders creates exactly 3 test orders with the right shapes", () => {
    const orders = buildTestOrders(NOW, []);
    expect(orders.map((o) => o.id)).toEqual(["test-901", "test-902", "test-903"]);
    expect(TEST_CUSTOMER_NUMBERS).toEqual([901, 902, 903]);

    // (a) 901 Patel, multi-feed incoming, ordered only, no capture.
    const patel = orders[0];
    expect(patel.customerName).toBe("TEST - Patel");
    expect(patel.status).toBe("incoming");
    expect(patel.delivery).toBe(false);
    expect(patel.lines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
      { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
    ]);
    expect(patel.capturedLines).toBeUndefined();
    expect(patel.acknowledged).toBe(true);
    expect(patel.ageMin).toBe(0);
    expect(patel.createdAtMs).toBe(NOW);
    expect(patel.scheduled).toBe(false);
    // Per-feed ring-up only: 130 x 0.32 + 145 x 0.28 = $82.20.
    expect(perFeedAmounts(patel)).toEqual([
      { feedName: "Cracked Corn", qtyLb: 130, amount: 41.6 },
      { feedName: "Barley", qtyLb: 145, amount: 40.6 },
    ]);
    expect(orderCost(patel)).toBeCloseTo(82.2, 2);

    // (b) 902 Garcia, DELIVERY, one line Feed 7 200 lb, incoming.
    const garcia = orders[1];
    expect(garcia.customerName).toBe("TEST - Garcia");
    expect(garcia.status).toBe("incoming");
    expect(garcia.delivery).toBe(true);
    expect(garcia.lines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 },
    ]);
    expect(orderCost(garcia)).toBeCloseTo(64, 2);

    // (c) 903 Thompson, arrives already weighed: ordered 125, captured 110.
    const thompson = orders[2];
    expect(thompson.customerName).toBe("TEST - Thompson");
    expect(thompson.status).toBe("weighing");
    expect(thompson.lines).toEqual([
      { feedNumber: 9, feedName: "Layer Pellets", qtyLb: 125, pricePerLb: 0.41 },
    ]);
    expect(thompson.capturedLines).toEqual([
      { feedNumber: 9, feedName: "Layer Pellets", qtyLb: 110, pricePerLb: 0.41 },
    ]);
    expect(thompson.tareLb).toBe(100);
    expect(thompson.fullWeightLb).toBe(210);
    expect(thompson.netLb).toBe(110);
    // Ring-up follows the capture, not the order: 110 x 0.41 = $45.10.
    expect(displayLines(thompson)).toEqual(thompson.capturedLines);
    expect(orderCost(thompson)).toBeCloseTo(45.1, 2);
  });

  it("buildTestOrders uses the existing feed list names and prices when present", () => {
    const orders = buildTestOrders(NOW, [
      { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.5 },
      { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
    ]);
    // Feed 7 at the store's price, Feed 8 falls back to the test value.
    expect(orders[0].lines[0].pricePerLb).toBe(0.5);
    expect(orders[0].lines[1]).toEqual({ feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 });
  });

  it("buildTestOrders is idempotent: existing test ids are skipped", () => {
    const first = buildTestOrders(NOW, []);
    const existing = new Set(first.map((o) => o.id));
    expect(buildTestOrders(NOW, [], existing)).toEqual([]);
    // A partial board (only 901 present) builds just the missing two.
    expect(buildTestOrders(NOW, [], new Set(["test-901"])).map((o) => o.id)).toEqual([
      "test-902",
      "test-903",
    ]);
  });

  it("buildTestNotification is the 903 weigh-in, tare 100, net 110", () => {
    const note = buildTestNotification(NOW);
    expect(note.id).toBe(TEST_NOTIFICATION_ID);
    expect(note.id).toBe("test-notif-903");
    expect(note.customerNumber).toBe(903);
    expect(note.lines).toEqual([{ feedNumber: 9, fullWeightLb: 210, netLb: 110 }]);
    expect(note.receivedAt).toBe(NOW);
    expect(isTestNotificationId(note.id)).toBe(true);
    expect(isTestNotificationId("notif-16")).toBe(false);
  });

  it("isTestOrderId matches only the test- prefix", () => {
    expect(isTestOrderId("test-901")).toBe(true);
    expect(isTestOrderId("ord-16")).toBe(false);
    expect(isTestOrderId("test")).toBe(false);
    expect(testOrderId(902)).toBe("test-902");
  });

  it("testFeedsToAdd adds 7-9 only when the list is empty", () => {
    expect(testFeedsToAdd([])).toEqual(TEST_FEED_VALUES);
    expect(testFeedsToAdd([{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 }])).toEqual([]);
  });
});

// ---- Store load / clear ----

let hook: RenderHookResult<Store, unknown>;
const getStore = () => hook.result.current;

const renderStore = (state: unknown) => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(state));
  hook = renderHook(() => useStore(), { wrapper: ({ children }: { children: React.ReactNode }) => <StoreProvider>{children}</StoreProvider> });
};

const EMPTY_STATE = () =>
  fixtureState({ orders: [], scheduled: [], feeds: [], customers: [], sales: [], notifications: [] });

const REAL_ORDER: Order = {
  id: "ord-42",
  customerNumber: 42,
  customerName: "R. Real",
  lines: [{ feedNumber: 10, feedName: "Sweet Feed", qtyLb: 150, pricePerLb: 0.36 }],
  status: "incoming",
  delivery: false,
  scheduled: false,
  ageMin: 3,
  acknowledged: true,
  createdAtMs: NOW,
};

const REAL_SALE: SaleRecord = {
  id: "sale-ord-43",
  orderId: "ord-43",
  customerNumber: 43,
  customerName: "D. Done",
  phone: "",
  address: "",
  delivery: false,
  lines: [{ feedNumber: 10, feedName: "Sweet Feed", qtyLb: 100, pricePerLb: 0.36, amount: 36 }],
  totalAmount: 36,
  rungUpAtMs: NOW,
  day: "2026-11-27",
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe("store loadTestOrders", () => {
  it("loads exactly 3 test orders, feeds 7-9, customers, and the 903 notification", () => {
    renderStore(EMPTY_STATE());
    let msg = "";
    act(() => {
      msg = getStore().loadTestOrders();
    });
    expect(msg).toBe("3 test orders loaded.");
    const s = getStore();
    expect(s.orders.map((o) => o.id)).toEqual(["test-901", "test-902", "test-903"]);
    expect(s.feeds).toEqual(TEST_FEED_VALUES);
    expect(s.customers.map((c) => c.customerNumber)).toEqual([901, 902, 903]);
    expect(s.customers.every((c) => c.orderCount === 1)).toBe(true);
    expect(s.notifications.map((n) => n.id)).toEqual([TEST_NOTIFICATION_ID]);
    expect(s.notifications[0].customerNumber).toBe(903);
    expect(s.unreadWeighCount).toBe(1);
    // The weighed order rings up on its capture on every surface.
    expect(orderCost(s.orders.find((o) => o.id === "test-903")!)).toBeCloseTo(45.1, 2);
  });

  it("second load is idempotent: no duplicate orders, customers, feeds, or notifications", () => {
    renderStore(EMPTY_STATE());
    act(() => {
      expect(getStore().loadTestOrders()).toBe("3 test orders loaded.");
    });
    let msg = "";
    act(() => {
      msg = getStore().loadTestOrders();
    });
    expect(msg).toBe("Test orders are already loaded.");
    const s = getStore();
    expect(s.orders).toHaveLength(3);
    expect(s.feeds).toHaveLength(3);
    expect(s.customers).toHaveLength(3);
    expect(s.customers.every((c) => c.orderCount === 1)).toBe(true);
    expect(s.notifications).toHaveLength(1);
  });

  it("does not duplicate or remove pre-existing feeds, and uses their prices", () => {
    renderStore(
      fixtureState({
        orders: [],
        scheduled: [],
        feeds: [{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.5 }],
        customers: [],
        sales: [],
        notifications: [],
      })
    );
    act(() => {
      expect(getStore().loadTestOrders()).toBe("3 test orders loaded.");
    });
    const s = getStore();
    expect(s.feeds).toEqual([{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.5 }]);
    expect(s.orders.find((o) => o.id === "test-901")!.lines[0].pricePerLb).toBe(0.5);
  });
});

describe("store clearTestOrders", () => {
  it("removes only test data: real order, sale, customer, and feed survive", () => {
    const state = fixtureState({
      orders: [REAL_ORDER],
      scheduled: [],
      feeds: [{ feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 }],
      customers: [
        { customerNumber: 42, name: "R. Real", phone: "", address: "", lastSeenAtMs: NOW, orderCount: 1, totalSpent: 0 },
        { customerNumber: 43, name: "D. Done", phone: "", address: "", lastSeenAtMs: NOW, orderCount: 1, totalSpent: 36 },
      ],
      sales: [REAL_SALE],
      notifications: [],
    });
    renderStore(state);
    act(() => {
      expect(getStore().loadTestOrders()).toBe("3 test orders loaded.");
    });
    // The real feed list was non-empty, so load added no test feeds;
    // the real order uses Feed 10, which must survive the clear.
    let msg = "";
    act(() => {
      msg = getStore().clearTestOrders();
    });
    expect(msg).toBe("Test orders cleared.");
    const s = getStore();
    expect(s.orders).toEqual([REAL_ORDER]);
    expect(s.sales).toEqual([REAL_SALE]);
    expect(s.customers.map((c) => c.customerNumber)).toEqual([42, 43]);
    expect(s.feeds).toEqual([{ feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 }]);
    expect(s.notifications).toHaveLength(0);
    expect(s.unreadWeighCount).toBe(0);
  });

  it("removes test feeds added by load, and clears lastDone pointing at a test order", () => {
    renderStore(EMPTY_STATE());
    act(() => {
      getStore().loadTestOrders();
    });
    expect(getStore().feeds).toHaveLength(3);
    // Mark a test order done first: its sale must go with the clear,
    // and lastDone must not resurrect it.
    act(() => getStore().setStatus("test-901", "done"));
    expect(getStore().sales.map((s) => s.orderId)).toEqual(["test-901"]);
    expect(getStore().lastDone?.id).toBe("test-901");
    let msg = "";
    act(() => {
      msg = getStore().clearTestOrders();
    });
    expect(msg).toBe("Test orders cleared.");
    const s = getStore();
    expect(s.orders).toHaveLength(0);
    expect(s.sales).toHaveLength(0);
    expect(s.feeds).toHaveLength(0);
    expect(s.customers).toHaveLength(0);
    expect(s.lastDone).toBeNull();
  });

  it("keeps a test customer who still has a real order, and keeps a test feed still in use", () => {
    renderStore(EMPTY_STATE());
    act(() => {
      getStore().loadTestOrders();
    });
    // A real order for customer 901: same customer number, but a
    // real id AND a real customer name. (The name is the signal now:
    // an order named "TEST - Patel" for 901 IS a test order, adopted
    // or not — see the adopted-order test below.)
    act(() =>
      getStore().addOrder({
        id: "ord-real-901",
        customerNumber: 901,
        customerName: "R. Real",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 50, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 0,
        acknowledged: true,
      })
    );
    act(() => {
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
    });
    const s = getStore();
    expect(s.orders.map((o) => o.id)).toEqual(["ord-real-901"]);
    // Customer 901 stays (real order), 902/903 go (no orders left).
    expect(s.customers.map((c) => c.customerNumber)).toEqual([901]);
    // Feed 7 stays: the remaining real order still uses it. Feeds 8
    // and 9 go: no remaining order uses them.
    expect(s.feeds.map((f) => f.feedNumber)).toEqual([7]);
  });

  it("clearing with nothing test present is a harmless no-op", () => {
    renderStore(EMPTY_STATE());
    let msg = "";
    act(() => {
      msg = getStore().clearTestOrders();
    });
    expect(msg).toBe("No test orders to clear.");
    expect(getStore().orders).toHaveLength(0);
  });

  it("load then clear then load works again (round trip)", () => {
    renderStore(EMPTY_STATE());
    act(() => {
      expect(getStore().loadTestOrders()).toBe("3 test orders loaded.");
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
      expect(getStore().loadTestOrders()).toBe("3 test orders loaded.");
    });
    expect(getStore().orders).toHaveLength(3);
    expect(getStore().feeds).toHaveLength(3);
  });

  it("removes untracked test feeds 7/8/9 (Westin's non-empty-list load tracked nothing)", () => {
    // Westin's shape: the feed list already had entries when he
    // loaded, so testFeedsToAdd returned [] and nothing was tracked
    // — yet feeds 7/8/9 still went remote. Seed the board that way
    // (test orders + feeds 7-9, tracked list empty) and the clear
    // must still take the feeds out, locally and from the outbox.
    renderStore(
      fixtureState({
        orders: buildTestOrders(NOW, TEST_FEED_VALUES),
        scheduled: [],
        feeds: [...TEST_FEED_VALUES],
        customers: [901, 902, 903].map((n) => ({
          customerNumber: n,
          name: `TEST - ${n}`,
          phone: "",
          address: "",
          lastSeenAtMs: NOW,
          orderCount: 1,
          totalSpent: 0,
        })),
        sales: [],
        notifications: [buildTestNotification(NOW)],
      })
    );
    act(() => {
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
    });
    const s = getStore();
    expect(s.orders).toHaveLength(0);
    expect(s.feeds).toHaveLength(0);
    expect(s.customers).toHaveLength(0);
    expect(s.notifications).toHaveLength(0);
    expect(loadOutbox().filter((e) => e.op === "upsert" && e.table === "feeds")).toHaveLength(0);
  });

  it("removes weigh notifications for test customers, including a live one (2026-11-29 reversal)", () => {
    renderStore(
      fixtureState({
        orders: buildTestOrders(NOW, TEST_FEED_VALUES),
        scheduled: [],
        feeds: [...TEST_FEED_VALUES],
        customers: [901, 902, 903].map((n) => ({
          customerNumber: n,
          name: `TEST - ${n}`,
          phone: "",
          address: "",
          lastSeenAtMs: NOW,
          orderCount: 1,
          totalSpent: 0,
        })),
        sales: [],
        notifications: [
          // receivedAt must be today: the store prunes older
          // notifications on hydration, so the fixed NOW would
          // vanish before the clear even runs.
          buildTestNotification(Date.now()),
          {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
            customerNumber: 903,
            lines: [{ feedNumber: 9, fullWeightLb: 210, netLb: 110 }],
            receivedAt: Date.now(),
          },
          {
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
            customerNumber: 42,
            lines: [{ feedNumber: 10, fullWeightLb: 200, netLb: 100 }],
            receivedAt: Date.now(),
          },
        ],
      })
    );
    act(() => {
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
    });
    // The test-notif AND the live uuid weigh for 903 are gone; the
    // real customer's weigh stays.
    expect(getStore().notifications.map((n) => n.customerNumber)).toEqual([42]);
  });

  it("removes an adopted test order (bare-uuid id) but keeps a real order sharing customer 901", () => {
    // Live run 5 (2026-11-30): a test order adopted from another
    // device has a bare-uuid id, so the test- prefix missed it — and
    // the missed order then protected customer 901 and shielded its
    // remote row from the direct deletes via the keep-set, so the
    // clear could never empty the database.
    const ADOPTED_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
    const adopted = { ...buildTestOrders(NOW, TEST_FEED_VALUES)[0], id: ADOPTED_ID };
    const real901: Order = {
      id: "ord-real-901",
      customerNumber: 901,
      customerName: "R. Real",
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 50, pricePerLb: 0.32 }],
      status: "incoming",
      delivery: false,
      scheduled: false,
      ageMin: 0,
      acknowledged: true,
      createdAtMs: NOW,
      updatedAtMs: NOW,
    };
    renderStore(
      fixtureState({
        orders: [adopted, real901],
        scheduled: [],
        feeds: [...TEST_FEED_VALUES],
        customers: [
          { customerNumber: 901, name: "TEST - Patel", phone: "", address: "", lastSeenAtMs: NOW, orderCount: 2, totalSpent: 0 },
          { customerNumber: 902, name: "TEST - Garcia", phone: "", address: "", lastSeenAtMs: NOW, orderCount: 1, totalSpent: 0 },
          { customerNumber: 903, name: "TEST - Thompson", phone: "", address: "", lastSeenAtMs: NOW, orderCount: 1, totalSpent: 0 },
        ],
        sales: [],
        notifications: [],
      })
    );
    // The adopted order's identity id-map entry (what a pull saves
    // after adopting it): without it remoteIdFor has nothing to
    // delete. renderStore clears storage, so seed the map after it.
    localStorage.setItem(SYNC_ID_MAP_KEY, JSON.stringify({ [ADOPTED_ID]: ADOPTED_ID }));
    act(() => {
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
    });
    const s = getStore();
    // The adopted test order is gone; the real 901 order stands.
    expect(s.orders.map((o) => o.id)).toEqual(["ord-real-901"]);
    // Customer 901 stays (the real order protects it); 902/903 go.
    expect(s.customers.map((c) => c.customerNumber)).toEqual([901]);
    // The adopted order's remote delete was enqueued, so the
    // fallback path removes its row even if a direct delete fails.
    const deletes = loadOutbox().filter((e) => e.op === "delete" && e.table === "orders");
    expect(deletes.some((e) => e.deleteKey?.value === ADOPTED_ID)).toBe(true);
  });

  it("enqueues capture + weigh-in deletes as fallback (direct deletes are fire-and-forget)", () => {
    // Live runs 7-11: captures and weigh-ins had no outbox fallback,
    // so when the fire-and-forget direct deletes were cut short (a
    // reload right after the clear) they survived the clear. The
    // outbox deletes below survive the reload and flush after it.
    renderStore(EMPTY_STATE());
    act(() => {
      getStore().loadTestOrders();
    });
    act(() => {
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
    });
    const deletes = loadOutbox().filter((e) => e.op === "delete");
    for (const table of ["captures", "weigh_ins"] as const) {
      const byCustomer = deletes
        .filter((e) => e.table === table)
        .map((e) => e.deleteKey?.value)
        .sort();
      expect(byCustomer).toEqual([901, 902, 903]);
    }
  });

  it("a done real order still protects its feed (any-status in-use guard)", () => {
    const doneReal: Order = {
      ...REAL_ORDER,
      id: "ord-42-done",
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 50, pricePerLb: 0.32 }],
      status: "done",
    };
    renderStore(
      fixtureState({
        orders: [doneReal],
        scheduled: [],
        feeds: [{ feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 }],
        customers: [
          { customerNumber: 42, name: "R. Real", phone: "", address: "", lastSeenAtMs: NOW, orderCount: 1, totalSpent: 0 },
        ],
        sales: [],
        notifications: [],
      })
    );
    act(() => {
      expect(getStore().loadTestOrders()).toBe("3 test orders loaded.");
      expect(getStore().clearTestOrders()).toBe("Test orders cleared.");
    });
    const s = getStore();
    expect(s.orders.map((o) => o.id)).toEqual(["ord-42-done"]);
    // Feed 7 stays: the done order's lines still reference it, so a
    // remote feed delete would fail the FK. Feeds 8/9 were never in
    // the list, so there is nothing else to remove.
    expect(s.feeds.map((f) => f.feedNumber)).toEqual([7]);
  });
});

// ---- Badges ----

const seedTestBoard = () => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(
    LS_KEY,
    JSON.stringify(
      fixtureState({
        orders: buildTestOrders(NOW, []),
        scheduled: [],
        feeds: TEST_FEED_VALUES,
        customers: [],
        sales: [],
        notifications: [buildTestNotification(NOW)],
      })
    )
  );
};

describe("TEST badge", () => {
  it("TvBoard shows a TEST badge on each test ticket, keeps the density lock", () => {
    seedTestBoard();
    render(
      <StoreProvider>
        <TvBoard />
      </StoreProvider>
    );
    // One badge per ticket: 3 test tickets, all open.
    expect(screen.getAllByText("TEST")).toHaveLength(3);
    // Density lock untouched: 4 columns + 300px Done, fixed 250px rows.
    expect(document.querySelector('[style*="repeat(4, 1fr) 300px"]')).not.toBeNull();
    expect(document.querySelector('[style*="repeat(2, 250px)"]')).not.toBeNull();
    expect(document.querySelectorAll("section article")).toHaveLength(3);
  });

  it("TvBoard shows no badge on real orders", () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
    render(
      <StoreProvider>
        <TvBoard />
      </StoreProvider>
    );
    expect(screen.queryByText("TEST")).toBeNull();
  });

  it("FrontApp rail shows a TEST badge on test orders, none on real ones", () => {
    seedTestBoard();
    render(
      <StoreProvider>
        <FrontApp />
      </StoreProvider>
    );
    // The rail lists the top 3 open orders: all three test orders.
    expect(screen.getAllByText("TEST")).toHaveLength(3);
  });

  it("PhoneRemote shows a TEST badge on each test card", () => {
    seedTestBoard();
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    // All three test orders are waiting (incoming / weighing).
    expect(screen.getAllByText("TEST")).toHaveLength(3);
  });

  it("PhoneRemote shows no badge on real orders", () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.queryByText("TEST")).toBeNull();
  });
});

// ---- Fill a test order + Settings UI ----

describe("FrontApp fill a test order", () => {
  it("fills customer 901, name, phone, and the Feed 7 line when Feed 7 exists", () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(
      LS_KEY,
      JSON.stringify(fixtureState({ orders: [], scheduled: [], feeds: TEST_FEEDS, customers: [], sales: [], notifications: [] }))
    );
    render(
      <StoreProvider>
        <FrontApp />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Fill a test order" }));
    // Customer fields filled; the feed line filled; nothing sent.
    // §115: the 901 is read-only text now, not a typed input.
    expect(screen.getByText("Customer #901")).toBeInTheDocument();
    expect((screen.getByDisplayValue("TEST - Patel") as HTMLInputElement).value).toBe("TEST - Patel");
    expect((screen.getByDisplayValue("555-0101") as HTMLInputElement).value).toBe("555-0101");
    expect((document.querySelector("select.select") as HTMLSelectElement).value).toBe("7");
    expect((document.querySelector('input[placeholder="lbs"]') as HTMLInputElement).value).toBe("130");
    expect(screen.getByText("Test order filled in. Check the fields, then press Send order.")).toBeInTheDocument();
    expect(screen.queryByText(/Order sent/)).toBeNull();
  });

  it("fills the customer fields but leaves the feed line blank when the feed list is empty", () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(LS_KEY, JSON.stringify(EMPTY_STATE()));
    render(
      <StoreProvider>
        <FrontApp />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Fill a test order" }));
    // §115: the 901 is read-only text now, not a typed input.
    expect(screen.getByText("Customer #901")).toBeInTheDocument();
    expect((screen.getByDisplayValue("TEST - Patel") as HTMLInputElement).value).toBe("TEST - Patel");
    // No feed invented: the line stays on "Pick a feed".
    expect((document.querySelector("select.select") as HTMLSelectElement).value).toBe("");
    expect(screen.getByText("Test order filled in. Check the fields, then press Send order.")).toBeInTheDocument();
  });
});

describe("SettingsPanel test orders section", () => {
  it("loads and clears from the Settings buttons, with plain confirmations", () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(LS_KEY, JSON.stringify(EMPTY_STATE()));
    render(
      <StoreProvider>
        <FrontApp />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByText("Test orders")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Practice the full flow: load three test orders, try them on the TV, front, and phone, then clear them. Nothing here touches real orders."
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load test orders" }));
    expect(screen.getByText("3 test orders loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear test orders" }));
    expect(screen.getByText("Test orders cleared.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear test orders" }));
    expect(screen.getByText("No test orders to clear.")).toBeInTheDocument();
  });
});
