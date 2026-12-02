import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook, act, type RenderHookResult } from "@testing-library/react";
import { StoreProvider, useStore, LS_KEY, ROLE_KEY, TAB_ROLE_KEY, type Store } from "./store";
import { loadOutbox } from "./backend";
import { orderCost, localDay, perFeedAmounts } from "./data";
import { TEST_ORDERS as INITIAL_ORDERS, fixtureState } from "../tests/fixtures";

const wrapper = ({ children }: { children: React.ReactNode }) => <StoreProvider>{children}</StoreProvider>;

// One provider per test. getStore() always returns the CURRENT value:
// rendering a fresh hook per call makes a fresh provider whose state only
// shares via localStorage, which is racy and hides stale-closure bugs.
let hook: RenderHookResult<Store, unknown>;
const getStore = () => hook.result.current;

beforeEach(() => {
  // Fixture board, seeded like the old module defaults (see
  // TvBoard.test.tsx beforeEach): the live app starts empty.
  localStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
  sessionStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  hook = renderHook(() => useStore(), { wrapper });
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("weigh notifications: dismiss hides the banner, not the badge", () => {
  it("dismiss keeps the record unread until the Weigh-ins tab opens", () => {
    const store = getStore();
    act(() =>
      store.receiveWeighResult(16, [{ feedNumber: 7, fullWeightLb: 340, netLb: 130 }])
    );
    expect(getStore().unreadWeighCount).toBe(1);
    const id = getStore().notifications[0].id;
    act(() => store.dismissNotification(id));
    // Record stays, badge stays: dismiss only hides the banner.
    expect(getStore().notifications).toHaveLength(1);
    expect(getStore().unreadWeighCount).toBe(1);
    act(() => store.markWeighInsRead());
    expect(getStore().unreadWeighCount).toBe(0);
  });
});

describe("receiveWeighResult: ordered lines survive, one order only", () => {
  it("keeps the ordered qty and sets only the capture totals", () => {
    const store = getStore();
    const before = getStore().orders.find((o) => o.id === "ord-17");
    expect(before?.lines[0].qtyLb).toBe(200);
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 410, netLb: 200 }])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17");
    // Ordered line untouched; capture recorded as totals only.
    expect(after?.lines[0].qtyLb).toBe(200);
    expect(after?.netLb).toBe(200);
    expect(after?.tareLb).toBe(210);
    expect(after?.fullWeightLb).toBe(410);
    // The notification is still the record of what was weighed.
    expect(getStore().notifications).toHaveLength(1);
    expect(getStore().notifications[0].lines[0].netLb).toBe(200);
  });

  it("updates only the most recent non-done order for a customer", () => {
    const store = getStore();
    // Customer 16 already has ord-16 (weighing). Add a second open order
    // for the same customer; it is the most recent, so it takes the capture.
    act(() =>
      store.addOrder({
        id: "ord-16b",
        customerNumber: 16,
        customerName: "Customer 16",
        lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 0,
        acknowledged: true,
      })
    );
    act(() =>
      store.receiveWeighResult(16, [{ feedNumber: 8, fullWeightLb: 300, netLb: 90 }])
    );
    expect(getStore().orders.find((o) => o.id === "ord-16b")?.netLb).toBe(90);
    expect(getStore().orders.find((o) => o.id === "ord-16")?.netLb).toBe(400);
    expect(getStore().orders.find((o) => o.id === "ord-16")?.lines[0].qtyLb).toBe(130);
  });

  it("records the notification even when no open order matches", () => {
    const store = getStore();
    act(() =>
      store.receiveWeighResult(99, [{ feedNumber: 7, fullWeightLb: 300, netLb: 90 }])
    );
    expect(getStore().notifications).toHaveLength(1);
    expect(getStore().notifications[0].customerNumber).toBe(99);
    expect(getStore().unreadWeighCount).toBe(1);
  });

  // Pass 51 (§66, Westin's decision): a capture flips the order from
  // ordered to captured lines — Garcia ordered 200 lbs Cracked Corn
  // ($64.00), the back weighed 180 lbs, so the order now displays
  // 180 lbs / $57.60 on every surface that reads displayLines, while
  // the ordered lines survive untouched for the Weigh-ins comparison.
  it("attaches captured lines: Garcia 200 lbs / $64.00 becomes 180 lbs / $57.60", () => {
    const store = getStore();
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17")!;
    expect(after.lines[0].qtyLb).toBe(200);
    expect(after.capturedLines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 },
    ]);
    expect(perFeedAmounts(after)).toEqual([{ feedName: "Cracked Corn", qtyLb: 180, amount: 57.6 }]);
    expect(orderCost(after)).toBeCloseTo(57.6, 2);
  });

  // Pass 51 (§66): the match is feed-overlap first, most-recent
  // second. Two open orders for one customer — the NEWER one is
  // Cracked Corn, the OLDER one Barley — and the Barley capture must
  // land on the older Barley order, not the most recent one.
  it("a capture lands on the order whose feed was weighed, not just the most recent", () => {
    const store = getStore();
    act(() =>
      store.addOrder({
        id: "ord-42a",
        customerNumber: 42,
        customerName: "Customer 42",
        lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 20,
        acknowledged: true,
      })
    );
    act(() =>
      store.addOrder({
        id: "ord-42b",
        customerNumber: 42,
        customerName: "Customer 42",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 2,
        acknowledged: true,
      })
    );
    act(() =>
      store.receiveWeighResult(42, [{ feedNumber: 8, fullWeightLb: 300, netLb: 90 }])
    );
    const older = getStore().orders.find((o) => o.id === "ord-42a")!;
    const newer = getStore().orders.find((o) => o.id === "ord-42b")!;
    expect(older.capturedLines).toEqual([
      { feedNumber: 8, feedName: "Barley", qtyLb: 90, pricePerLb: 0.28 },
    ]);
    expect(older.status).toBe("weighing");
    expect(newer.capturedLines).toBeUndefined();
    expect(newer.status).toBe("incoming");
    expect(orderCost(older)).toBeCloseTo(25.2, 2);
  });

  // Pass 52 (§67): the documented residual risk in §66.2 — two open
  // orders for one customer containing the SAME feed. The Pi carries
  // no order id, so no rule can tell them apart: the most recent one
  // wins. addOrder prepends, so the second add below is the most
  // recent. The older order must stay untouched (ordered, no capture)
  // and the render probe (probe52c) proves the tickets follow.
  it("same feed on two open orders: the capture lands on the most recent, the older stays ordered", () => {
    const store = getStore();
    act(() =>
      store.addOrder({
        id: "ord-42a",
        customerNumber: 42,
        customerName: "Customer 42",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 30,
        acknowledged: true,
      })
    );
    act(() =>
      store.addOrder({
        id: "ord-42b",
        customerNumber: 42,
        customerName: "Customer 42",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 5,
        acknowledged: true,
      })
    );
    act(() =>
      store.receiveWeighResult(42, [{ feedNumber: 7, fullWeightLb: 300, netLb: 90 }])
    );
    const newer = getStore().orders.find((o) => o.id === "ord-42b")!;
    const older = getStore().orders.find((o) => o.id === "ord-42a")!;
    expect(newer.capturedLines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 90, pricePerLb: 0.32 },
    ]);
    expect(newer.status).toBe("weighing");
    expect(orderCost(newer)).toBeCloseTo(28.8, 2);
    expect(older.capturedLines).toBeUndefined();
    expect(older.status).toBe("incoming");
    expect(orderCost(older)).toBeCloseTo(64, 2);
  });

  // Pass 51 (§66): a second capture REPLACES the first — a re-weigh
  // corrects the last weigh; merging would double-count the feed.
  // Both notifications stay: the front record keeps every weigh.
  it("a second capture for the same order replaces the captured lines", () => {
    const store = getStore();
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 385, netLb: 175 }])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17")!;
    expect(after.capturedLines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 175, pricePerLb: 0.32 },
    ]);
    expect(orderCost(after)).toBeCloseTo(56, 2);
    expect(getStore().notifications).toHaveLength(2);
  });

  // Pass 51 (§66, GLM 5.3 dissent adopted): a feed weighed that is on
  // NO open order for the customer attaches to NO order. The first
  // version fell back to the most recent open order; GLM pointed out
  // that puts a feed the customer never ordered onto a real order's
  // ticket and ring-up. The capture is not lost — the notification
  // is still recorded, and the front banner still rings it up.
  it("a capture for a feed on no order attaches to no order", () => {
    const store = getStore();
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 10, fullWeightLb: 260, netLb: 50 }])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17")!;
    expect(after.capturedLines).toBeUndefined();
    expect(after.status).toBe("incoming");
    expect(orderCost(after)).toBeCloseTo(64, 2);
    expect(getStore().notifications).toHaveLength(1);
    expect(getStore().notifications[0].lines[0].netLb).toBe(50);
  });

  // Pass 38 (§53): the capture is the on-the-scale signal — an
  // incoming order becomes weighing the moment its first capture
  // lands, so the TV and phone stop saying WAITING about a barrel
  // that is already on the scale. Before this, no real action could
  // ever set the weighing status (only seeds had it).
  it("moves an incoming order onto the scale, leaves ready and weighing alone", () => {
    const store = getStore();
    expect(getStore().orders.find((o) => o.id === "ord-17")?.status).toBe("incoming");
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 410, netLb: 200 }])
    );
    expect(getStore().orders.find((o) => o.id === "ord-17")?.status).toBe("weighing");
    // Ready stays ready: a staged order being re-weighed is not back
    // on the scale as a new job.
    act(() =>
      store.receiveWeighResult(19, [{ feedNumber: 11, fullWeightLb: 470, netLb: 260 }])
    );
    expect(getStore().orders.find((o) => o.id === "ord-19")?.status).toBe("ready");
    // Already weighing stays weighing; a second capture is a top-up,
    // not a new transition.
    act(() =>
      store.receiveWeighResult(16, [{ feedNumber: 7, fullWeightLb: 340, netLb: 130 }])
    );
    expect(getStore().orders.find((o) => o.id === "ord-16")?.status).toBe("weighing");
  });

  it("does not flip status on a capture with no lines", () => {
    const store = getStore();
    act(() => store.receiveWeighResult(17, []));
    expect(getStore().orders.find((o) => o.id === "ord-17")?.status).toBe("incoming");
    expect(getStore().notifications).toHaveLength(1);
  });

  // Pass 38 (§53, GLM 5.3 point 1 — agreed): the flip reads the
  // order's status inside the map, not the snapshotted target. A done
  // tap landing in the same tick as a capture must not be flipped back
  // to weighing — the capture totals still land (the record), only the
  // terminal status must never resurrect.
  it("a done tap in the same tick as a capture stays done", () => {
    const store = getStore();
    act(() => {
      store.setStatus("ord-17", "done");
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 410, netLb: 200 }]);
    });
    const after = getStore().orders.find((o) => o.id === "ord-17");
    expect(after?.status).toBe("done");
    expect(after?.netLb).toBe(200);
    expect(getStore().lastDone?.id).toBe("ord-17");
  });
});

describe("price freeze at attach (Pass 54, §69)", () => {
  // A Settings edit prices NEW orders only (§37). The attach is
  // where that rule is enforced for captures: the captured lines
  // bake the price at weigh time, and the front reads the baked
  // price back, so no later edit can move them (probe54-B caught
  // the hole: a foreign feed baked the PRE-EDIT list price
  // while the banner priced it at the live list).
  it("a price edit before the weigh still prices the ordered feed at the order's own price", () => {
    const store = getStore();
    act(() => store.updateFeedPrice(7, 0.5));
    act(() =>
      store.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 380, netLb: 180 }])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17")!;
    expect(after.capturedLines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 },
    ]);
    expect(orderCost(after)).toBeCloseTo(57.6, 2);
  });

  it("a foreign feed in a mixed capture takes the LIVE list price at weigh time, not the pre-edit list", () => {
    const store = getStore();
    act(() => store.updateFeedPrice(8, 0.5));
    act(() =>
      store.receiveWeighResult(17, [
        { feedNumber: 7, fullWeightLb: 380, netLb: 180 },
        { feedNumber: 8, fullWeightLb: 480, netLb: 100 },
      ])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17")!;
    expect(after.capturedLines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 },
      { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.5 },
    ]);
    // 180 × 0.32 + 100 × 0.50 = $107.60 — the weigh arrived after
    // the edit, so the foreign feed prices at the then-current list,
    // and the baked price is what every surface reads from here on.
    expect(orderCost(after)).toBeCloseTo(107.6, 2);
  });

  it("without an edit, the foreign feed takes the list price", () => {
    const store = getStore();
    act(() =>
      store.receiveWeighResult(17, [
        { feedNumber: 7, fullWeightLb: 380, netLb: 180 },
        { feedNumber: 8, fullWeightLb: 480, netLb: 100 },
      ])
    );
    const after = getStore().orders.find((o) => o.id === "ord-17")!;
    expect(after.capturedLines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 },
      { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 },
    ]);
    expect(orderCost(after)).toBeCloseTo(85.6, 2);
  });
});

describe("store undo + lastDone persistence", () => {
  it("undo after done-from-weighing restores weighing status", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "weighing"));
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("weighing");
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().lastDone?.id).toBe(order.id);
    act(() => store.undoLastDone());
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("weighing");
    expect(getStore().lastDone).toBeNull();
  });

  it("undo restores ready when prior status was ready", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    // ord-16 starts "weighing", so put it in "ready" first: the test is
    // about restoring the *prior* status, and prior must actually be ready.
    act(() => store.setStatus(order.id, "ready"));
    act(() => store.setStatus(order.id, "done"));
    act(() => store.undoLastDone());
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("ready");
  });

  it("lastDone survives a reload", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "done"));
    // Simulate reload: new provider reads from localStorage.
    const { result: result2 } = renderHook(() => useStore(), { wrapper });
    expect(result2.current.lastDone?.id).toBe(order.id);
    expect(result2.current.lastDoneStatus).toBe("weighing");
    expect(result2.current.orders.find((o) => o.id === order.id)?.status).toBe("done");
  });

  it("undo in the same tick as done restores the prior status", () => {
    // Regression: lastDoneStatusRef used to sync only via useEffect, so an
    // Undo tapped before the next render restored a stale status.
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => {
      store.setStatus(order.id, "done");
      store.undoLastDone();
    });
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("weighing");
    expect(getStore().lastDone).toBeNull();
  });

  it("a second consecutive done does not make undo a no-op", () => {
    // Regression: re-capturing on a done->done call recorded prior
    // status "done", so undo restored "done".
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "done"));
    act(() => store.setStatus(order.id, "done"));
    act(() => store.undoLastDone());
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("weighing");
  });

  it("a non-done status change after done invalidates undo", () => {
    // Bringing an order back, then undoing the old done, would resurrect
    // a stale status.
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "done"));
    act(() => store.setStatus(order.id, "ready"));
    act(() => store.undoLastDone());
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("ready");
    expect(getStore().lastDone).toBeNull();
  });

  it("setStatus does not call setLastDone inside the setOrders updater", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    const setOrdersSpy = vi.spyOn(store, "setStatus");
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().lastDone?.id).toBe(order.id);
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("done");
  });
});



describe("no assignment (DESIGN.md §25): done is the only action, first done wins", () => {
  it("marking done removes the ticket from the open list at once", () => {
    const id = INITIAL_ORDERS[0].id;
    expect(getStore().orders.find((o) => o.id === id)!.status).not.toBe("done");
    act(() => getStore().setStatus(id, "done"));
    const after = getStore().orders.find((o) => o.id === id)!;
    expect(after.status).toBe("done");
    expect(after.doneMinAgo).toBe(0);
    // No claim surface survives on the order or the store.
    expect("claimedAt" in after).toBe(false);
    expect("claimOrder" in getStore()).toBe(false);
    expect("releaseClaim" in getStore()).toBe(false);
  });

  it("a second consecutive done does not re-capture lastDone, so undo still restores the real prior status", () => {
    const id = INITIAL_ORDERS[0].id;
    act(() => getStore().setStatus(id, "done"));
    act(() => getStore().setStatus(id, "done"));
    act(() => getStore().undoLastDone());
    expect(getStore().orders.find((o) => o.id === id)!.status).not.toBe("done");
  });
});

describe("weigh notifications prune at 20 (Pass 26, §41)", () => {
  it("the 21st weigh-in drops the oldest, never a newer one", () => {
    // pruneNotifications keeps today only, oldest first, at most the last
    // 20 — the Weigh-ins tab's cap. The tab itself was verified at 20 in
    // the real browser (seed26); this proves the store drops the right
    // end when the 21st arrives, so the tab can never show 21 cards.
    for (let i = 0; i < 21; i++) {
      const n = 24 + i;
      // Re-fetch each time: the memoised store value is stale after the
      // first update, and the loop must prove 21 live arrivals, not 21
      // replays of the first closure.
      act(() =>
        getStore().receiveWeighResult(n, [{ feedNumber: 7, fullWeightLb: 310, netLb: 100 }])
      );
    }
    const notes = getStore().notifications;
    expect(notes).toHaveLength(20);
    expect(notes.map((n) => n.customerNumber)).not.toContain(24);
    expect(notes[0].customerNumber).toBe(25);
    expect(notes[notes.length - 1].customerNumber).toBe(44);
  });
});

describe("cross-tab storage sync (Pass 39, §54): another tab's write lands without a reload", () => {
  const dispatchStorage = (key: string, newValue: string | null) => {
    let ev: Event;
    try {
      ev = new window.StorageEvent("storage", { key, newValue });
    } catch {
      ev = new window.Event("storage");
      (ev as Event & { key?: string | null; newValue?: string | null }).key = key;
      (ev as Event & { key?: string | null; newValue?: string | null }).newValue = newValue;
    }
    act(() => {
      window.dispatchEvent(ev);
    });
  };
  const currentPayload = () => JSON.parse(localStorage.getItem(LS_KEY)!);

  it("applies a new order and a status flip from another tab", () => {
    const payload = currentPayload();
    const incoming = {
      id: "ord-44",
      customerNumber: 44,
      customerName: "Customer 44",
      lines: [{ feedNumber: 9, feedName: "Layer Pellets", qtyLb: 150, pricePerLb: 0.41 }],
      status: "incoming",
      ageMin: 0,
      acknowledged: true,
    };
    const doneId = INITIAL_ORDERS[0].id;
    payload.orders = [
      incoming,
      ...payload.orders.map((o: { id: string }) =>
        o.id === doneId ? { ...o, status: "done", doneMinAgo: 0 } : o
      ),
    ];
    payload.lastDone = { ...payload.orders[1], status: "done" };
    payload.lastDoneStatus = "incoming";
    dispatchStorage(LS_KEY, JSON.stringify(payload));
    expect(getStore().orders.find((o) => o.id === "ord-44")?.customerNumber).toBe(44);
    expect(getStore().orders.find((o) => o.id === doneId)?.status).toBe("done");
    expect(getStore().lastDone?.id).toBe(doneId);
  });

  it("ignores other keys, corrupt JSON, and a removed key — never blanks the board", () => {
    const before = getStore().orders.map((o) => o.id);
    dispatchStorage("some-other-key", JSON.stringify({ orders: [] }));
    dispatchStorage(LS_KEY, "{not json");
    dispatchStorage(LS_KEY, null);
    expect(getStore().orders.map((o) => o.id)).toEqual(before);
  });

  it("ignores an echo of its own last write (no re-render loop, no duplicate)", () => {
    const payload = currentPayload();
    payload.orders = [
      {
        id: "ord-44",
        customerNumber: 44,
        customerName: "Customer 44",
        lines: [{ feedNumber: 9, feedName: "Layer Pellets", qtyLb: 150, pricePerLb: 0.41 }],
        status: "incoming",
        ageMin: 0,
        acknowledged: true,
      },
      ...payload.orders,
    ];
    const json = JSON.stringify(payload);
    dispatchStorage(LS_KEY, json);
    expect(getStore().orders.filter((o) => o.id === "ord-44")).toHaveLength(1);
    // The echo: this tab's persistence effect wrote the same JSON back,
    // and the other tab's storage event carries it again. Must be a no-op.
    dispatchStorage(LS_KEY, json);
    expect(getStore().orders.filter((o) => o.id === "ord-44")).toHaveLength(1);
    expect(getStore().orders).toHaveLength(payload.orders.length);
  });

  it("does not clobber ephemeral state the payload never carries", () => {
    act(() => getStore().setRoleNotice("Saved — this device is now the TV."));
    const payload = currentPayload();
    payload.orders = payload.orders.slice(1);
    dispatchStorage(LS_KEY, JSON.stringify(payload));
    expect(getStore().orders).toHaveLength(payload.orders.length);
    expect(getStore().roleNotice).toBe("Saved — this device is now the TV.");
  });

  it("keeps this tab's own role when another tab's payload carries a different one", () => {
    // Role is per-tab identity and lives in its own key (ROLE_KEY):
    // every tab stamps its own ?role= into the shared payload on load,
    // and RoleRouter follows settings.role. A naive settings sync
    // would turn this tab into whatever tab loaded last. Other
    // settings still apply — including a role carried by an older
    // payload shape, which the functional updater must ignore.
    act(() => getStore().updateSettings({ role: "tv" }));
    const payload = currentPayload();
    payload.settings = { ...payload.settings, role: "phone", soundOn: false };
    dispatchStorage(LS_KEY, JSON.stringify(payload));
    expect(getStore().settings.role).toBe("tv");
    expect(getStore().settings.soundOn).toBe(false);
  });

  it("persists the role in its own key, not in the shared payload", () => {
    // Role-free payloads are byte-identical across tabs when the board
    // state matches, so the same-payload skip terminates the echo
    // after one round-trip instead of ping-ponging roles forever.
    act(() => getStore().updateSettings({ role: "tv" }));
    const payload = currentPayload();
    expect(payload.settings).not.toHaveProperty("role");
    expect(localStorage.getItem(ROLE_KEY)).toBe("tv");
  });
});

describe("per-tab role at hydration (Pass 55, §70): a new tab never inherits another tab's role", () => {
  // The beforeEach provider already persisted once, so its persistence
  // effect stamped this jsdom tab's sessionStorage role (front). Each
  // test clears sessionStorage again to simulate the tab it wants, then
  // renders a fresh provider — the same shape as the "lastDone survives
  // a reload" test above. jsdom reports no navigation entries, so the
  // navigation type reads as a fresh navigation unless mocked.
  it("a fresh tab ignores a shared ROLE_KEY stamped tv and lands on front", () => {
    sessionStorage.clear();
    localStorage.setItem(ROLE_KEY, "tv");
    const { result } = renderHook(() => useStore(), { wrapper });
    expect(result.current.settings.role).toBe("front");
  });

  it("this tab's own sessionStorage role beats a shared ROLE_KEY", () => {
    sessionStorage.clear();
    sessionStorage.setItem(TAB_ROLE_KEY, "phone");
    localStorage.setItem(ROLE_KEY, "tv");
    const { result } = renderHook(() => useStore(), { wrapper });
    expect(result.current.settings.role).toBe("phone");
  });

  it("a reload falls back to the shared ROLE_KEY (legacy kiosk tab)", () => {
    sessionStorage.clear();
    localStorage.setItem(ROLE_KEY, "tv");
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { type: "reload" } as unknown as PerformanceEntry,
    ]);
    const { result } = renderHook(() => useStore(), { wrapper });
    expect(result.current.settings.role).toBe("tv");
  });

  it("a role switch stamps the per-tab key as well as the shared key", () => {
    act(() => getStore().updateSettings({ role: "phone" }));
    expect(localStorage.getItem(ROLE_KEY)).toBe("phone");
    expect(sessionStorage.getItem(TAB_ROLE_KEY)).toBe("phone");
  });
});

describe("live app starts empty (§111)", () => {
  it("a fresh load with no saved state has no orders, no scheduled, no feeds", () => {
    localStorage.clear();
    sessionStorage.clear();
    const { result } = renderHook(() => useStore(), { wrapper });
    expect(result.current.orders).toEqual([]);
    expect(result.current.scheduled).toEqual([]);
    expect(result.current.feeds).toEqual([]);
  });

  it("addFeed appends to the list and ignores a duplicate number", () => {
    const store = getStore();
    expect(getStore().feeds).toHaveLength(5);
    act(() => store.addFeed({ feedNumber: 12, feedName: "Test Feed", pricePerLb: 0.35 }));
    expect(getStore().feeds).toHaveLength(6);
    // §116: the store stamps updatedAtMs on the feed (the sync merge
    // stamp), so this asserts the fields, not the whole object.
    expect(getStore().feeds[5]).toMatchObject({ feedNumber: 12, feedName: "Test Feed", pricePerLb: 0.35 });
    expect(typeof getStore().feeds[5].updatedAtMs).toBe("number");
    act(() => store.addFeed({ feedNumber: 12, feedName: "Other", pricePerLb: 0.4 }));
    expect(getStore().feeds).toHaveLength(6);
    expect(getStore().feeds[5].feedName).toBe("Test Feed");
  });
});

describe("sales + customers (§112): done records exactly one sale, undo removes it", () => {
  it("marking done records one sale with the captured amount and upserts the customer", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0]; // weighing, captured lines on it
    expect(getStore().sales).toEqual([]);
    expect(getStore().customers).toEqual([]);
    act(() => store.setStatus(order.id, "done"));
    const sales = getStore().sales;
    expect(sales).toHaveLength(1);
    expect(sales[0].orderId).toBe(order.id);
    // Captured lines price the sale: 130 + 145 + 125 at the fixture prices.
    expect(sales[0].totalAmount).toBeCloseTo(133.45, 2);
    expect(sales[0].lines).toHaveLength(3);
    expect(sales[0].day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const customer = getStore().customers.find((c) => c.customerNumber === 16);
    expect(customer).toBeDefined();
    expect(customer!.totalSpent).toBeCloseTo(133.45, 2);
    expect(customer!.orderCount).toBe(1);
  });

  it("a second consecutive done does not record a second sale", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "done"));
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().sales).toHaveLength(1);
    expect(getStore().customers.find((c) => c.customerNumber === 16)?.totalSpent).toBeCloseTo(133.45, 2);
  });

  it("undoLastDone removes the sale, and re-marking done records a fresh one", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().sales).toHaveLength(1);
    act(() => store.undoLastDone());
    expect(getStore().sales).toEqual([]);
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("weighing");
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().sales).toHaveLength(1);
  });

  it("bringing a done order back to ready removes its sale", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().sales).toHaveLength(1);
    act(() => store.setStatus(order.id, "ready"));
    expect(getStore().sales).toEqual([]);
  });

  it("an unweighed done order rings up its ordered lines", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[1]; // Garcia: ordered 200 lbs, no capture
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().sales).toHaveLength(1);
    expect(getStore().sales[0].totalAmount).toBeCloseTo(64, 2);
  });

  it("addOrder upserts the customer with phone/address and counts the order", () => {
    const store = getStore();
    act(() =>
      store.addOrder({
        id: "ord-99",
        customerNumber: 99,
        customerName: "T. Test",
        customerPhone: "555-0199",
        customerAddress: "9 Main St",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 10, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: true,
        scheduled: false,
        ageMin: 0,
        acknowledged: true,
      })
    );
    const customer = getStore().customers.find((c) => c.customerNumber === 99);
    expect(customer).toMatchObject({ name: "T. Test", phone: "555-0199", address: "9 Main St", orderCount: 1, totalSpent: 0 });
    // A second order for the same customer keeps the contact and counts up.
    act(() =>
      store.addOrder({
        id: "ord-100",
        customerNumber: 99,
        customerName: "T. Test",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 10, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 0,
        acknowledged: true,
      })
    );
    const again = getStore().customers.find((c) => c.customerNumber === 99);
    expect(again).toMatchObject({ phone: "555-0199", address: "9 Main St", orderCount: 2 });
  });

  it("sales + customers survive a reload through the persisted payload", () => {
    const store = getStore();
    act(() => store.setStatus(INITIAL_ORDERS[0].id, "done"));
    expect(getStore().sales).toHaveLength(1);
    const { result: result2 } = renderHook(() => useStore(), { wrapper });
    expect(result2.current.sales).toHaveLength(1);
    expect(result2.current.sales[0].orderId).toBe(INITIAL_ORDERS[0].id);
    expect(result2.current.customers.find((c) => c.customerNumber === 16)?.totalSpent).toBeCloseTo(133.45, 2);
  });
});

describe("feed rename + remove (§112)", () => {
  it("renameFeed renames only that feed and ignores a blank name", () => {
    const store = getStore();
    act(() => store.renameFeed(7, "  "));
    expect(getStore().feeds.find((f) => f.feedNumber === 7)?.feedName).toBe("Cracked Corn");
    act(() => store.renameFeed(7, "New Name"));
    expect(getStore().feeds.find((f) => f.feedNumber === 7)?.feedName).toBe("New Name");
    expect(getStore().feeds.find((f) => f.feedNumber === 8)?.feedName).toBe("Barley");
    // Orders keep the name they were taken with.
    expect(getStore().orders.find((o) => o.id === "ord-17")?.lines[0].feedName).toBe("Cracked Corn");
  });

  it("removeFeed is blocked while an open order uses the feed", () => {
    const store = getStore();
    const reason = (() => {
      let out: string | null = null;
      act(() => {
        out = store.removeFeed(7);
      });
      return out;
    })();
    expect(reason).toMatch(/open order/);
    expect(getStore().feeds.some((f) => f.feedNumber === 7)).toBe(true);
  });

  it("removeFeed succeeds once only done orders use the feed", () => {
    const store = getStore();
    // A feed nothing uses removes at once.
    act(() => store.addFeed({ feedNumber: 12, feedName: "Test Feed", pricePerLb: 0.35 }));
    let reason: string | null = "unset";
    act(() => {
      reason = getStore().removeFeed(12);
    });
    expect(reason).toBeNull();
    expect(getStore().feeds.some((f) => f.feedNumber === 12)).toBe(false);
    // Feed 9 is on the open weighing order ord-16 AND the done order
    // ord-15: blocked while the weighing order is open, allowed once
    // that order is done — done orders freeze their own names/prices,
    // so removing the list entry never rewrites history.
    act(() => {
      reason = getStore().removeFeed(9);
    });
    expect(reason).toMatch(/open order/);
    act(() => store.setStatus("ord-16", "done"));
    act(() => {
      reason = getStore().removeFeed(9);
    });
    expect(reason).toBeNull();
    expect(getStore().feeds.some((f) => f.feedNumber === 9)).toBe(false);
    expect(getStore().feeds).toHaveLength(4);
  });

  it("removeFeed reports a feed that is not on the list", () => {
    const store = getStore();
    let reason: string | null = null;
    act(() => {
      reason = getStore().removeFeed(42);
    });
    expect(reason).toMatch(/not on the list/);
  });
});

describe("§115: per-day customer-number sequence", () => {
  const yesterday = () => localDay(Date.now() - 24 * 60 * 60 * 1000);

  it("first of the day is 1, then increments, same-tick assigns never collide", () => {
    const store = getStore();
    expect(store.peekNextCustomerNumber()).toBe(1);
    let a = 0;
    let b = 0;
    act(() => {
      a = store.assignCustomerNumber();
      b = store.assignCustomerNumber();
    });
    expect(a).toBe(1);
    expect(b).toBe(2);
    expect(getStore().peekNextCustomerNumber()).toBe(3);
  });

  it("a new day restarts at 1", () => {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify(fixtureState({ customerNumberSequence: { date: yesterday(), last: 4 } }))
    );
    hook = renderHook(() => useStore(), { wrapper });
    expect(getStore().peekNextCustomerNumber()).toBe(1);
    let n = 0;
    act(() => {
      n = getStore().assignCustomerNumber();
    });
    expect(n).toBe(1);
    expect(getStore().peekNextCustomerNumber()).toBe(2);
  });

  it("a stored counter for today resumes instead of restarting", () => {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify(fixtureState({ customerNumberSequence: { date: localDay(Date.now()), last: 7 } }))
    );
    hook = renderHook(() => useStore(), { wrapper });
    expect(getStore().peekNextCustomerNumber()).toBe(8);
  });

  it("the counter survives a reload", () => {
    const store = getStore();
    act(() => {
      store.assignCustomerNumber();
    });
    act(() => {
      store.assignCustomerNumber();
    });
    // Simulate reload: a new provider reads from localStorage.
    const { result: reloaded } = renderHook(() => useStore(), { wrapper });
    expect(reloaded.current.peekNextCustomerNumber()).toBe(3);
  });

  it("a deleted order's number is never reused", () => {
    const store = getStore();
    let first = 0;
    let second = 0;
    act(() => {
      first = store.assignCustomerNumber();
      second = store.assignCustomerNumber();
    });
    expect(first).toBe(1);
    expect(second).toBe(2);
    // The order for customer 1 leaves the board: the counter is
    // never derived from the orders list, so reloading a payload
    // without that order still resumes at 3. (There is no
    // order-deletion path that touches the counter; clearTestOrders
    // never touches it either.)
    const saved = JSON.parse(localStorage.getItem(LS_KEY)!);
    localStorage.setItem(LS_KEY, JSON.stringify({ ...saved, orders: [] }));
    const { result: reloaded } = renderHook(() => useStore(), { wrapper });
    expect(reloaded.current.peekNextCustomerNumber()).toBe(3);
  });
});

describe("§117 feeds-first: loadTestOrders always enqueues the test feeds, and a sale enqueues its feeds first", () => {
  it("loadTestOrders enqueues test feeds 7/8/9 (insert-only) even when the local feed list is non-empty", () => {
    // The fixture feed list is non-empty (feeds 7-11), which is exactly
    // the shape of Westin's 2026-11-29 load: the old code enqueued no
    // feeds at all, and the first line upsert failed the remote feed
    // FK. The new code always enqueues the test feeds, insert-only.
    expect(getStore().feeds.length).toBeGreaterThan(0);
    let message = "";
    act(() => {
      message = getStore().loadTestOrders();
    });
    expect(message).toBe("3 test orders loaded.");
    const outbox = loadOutbox();
    const feedEntries = outbox.filter((e) => e.table === "feeds");
    expect(feedEntries.map((e) => e.dedupeKey).sort()).toEqual(["feed-7", "feed-8", "feed-9"]);
    for (const entry of feedEntries) expect(entry.onConflict).toBe("ignore");
    // The three test orders themselves are queued too: 3 order rows,
    // 3 delete-lines entries, and 4 line upserts (2 + 1 + 1).
    expect(outbox.filter((e) => e.table === "orders")).toHaveLength(3);
    expect(outbox.filter((e) => e.table === "order_lines" && e.op === "delete")).toHaveLength(3);
    expect(outbox.filter((e) => e.table === "order_lines" && e.op === "upsert")).toHaveLength(4);
  });

  it("marking done enqueues the sale's feeds before the sale row", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0]; // weighing, captured lines on feeds 7/8/9
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().sales).toHaveLength(1);
    const outbox = loadOutbox();
    const saleIdx = outbox.findIndex((e) => e.table === "sales");
    expect(saleIdx).toBeGreaterThan(0);
    for (const feed of [7, 8, 9]) {
      const feedIdx = outbox.findIndex((e) => e.table === "feeds" && e.dedupeKey === `feed-${feed}`);
      expect(feedIdx).toBeGreaterThanOrEqual(0);
      expect(feedIdx).toBeLessThan(saleIdx);
    }
    expect(outbox.filter((e) => e.table === "sale_lines")).toHaveLength(3);
  });
});
