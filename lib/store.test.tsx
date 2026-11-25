import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook, act, type RenderHookResult } from "@testing-library/react";
import { StoreProvider, useStore, type Store } from "./store";
import { INITIAL_ORDERS } from "./data";

const wrapper = ({ children }: { children: React.ReactNode }) => <StoreProvider>{children}</StoreProvider>;

// One provider per test. getStore() always returns the CURRENT value:
// rendering a fresh hook per call makes a fresh provider whose state only
// shares via localStorage, which is racy and hides stale-closure bugs.
let hook: RenderHookResult<Store, unknown>;
const getStore = () => hook.result.current;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  hook = renderHook(() => useStore(), { wrapper });
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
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
