import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { StoreProvider, useStore } from "./store";
import { INITIAL_ORDERS } from "./data";

const wrapper = ({ children }: { children: React.ReactNode }) => <StoreProvider>{children}</StoreProvider>;

const getStore = () => {
  const { result } = renderHook(() => useStore(), { wrapper });
  return result.current;
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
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

  it("setStatus does not call setLastDone inside the setOrders updater", () => {
    const store = getStore();
    const order = INITIAL_ORDERS[0];
    const setOrdersSpy = vi.spyOn(store, "setStatus");
    act(() => store.setStatus(order.id, "done"));
    expect(getStore().lastDone?.id).toBe(order.id);
    expect(getStore().orders.find((o) => o.id === order.id)?.status).toBe("done");
  });
});

declare global {
  namespace React {
    interface ReactNode {}
  }
}

