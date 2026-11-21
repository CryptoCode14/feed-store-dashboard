"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_SETTINGS,
  INITIAL_ORDERS,
  INITIAL_SCHEDULED,
  PLACEHOLDER_FEEDS,
  Order,
  ScheduledOrder,
  Settings,
} from "./data";

interface Store {
  orders: Order[];
  scheduled: ScheduledOrder[];
  settings: Settings;
  setStatus: (id: string, status: Order["status"]) => void;
  acknowledge: (id: string) => void;
  addOrder: (o: Order) => void;
  undoLastDone: () => void;
  lastDone: Order | null;
  moveScheduledToBoard: (id: string) => void;
  cancelScheduled: (id: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  updateFeedPrice: (feedNumber: number, pricePerLb: number) => void;
  feeds: { feedNumber: number; feedName: string; pricePerLb: number }[];
}

const Ctx = createContext<Store | null>(null);

const LS_KEY = "feedstore-v2-state-v1";

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [orders, setOrders] = useState<Order[]>(INITIAL_ORDERS);
  const [scheduled, setScheduled] = useState<ScheduledOrder[]>(INITIAL_SCHEDULED);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [feeds, setFeeds] = useState<Store["feeds"]>(PLACEHOLDER_FEEDS);
  const [lastDone, setLastDone] = useState<Order | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s.orders) setOrders(s.orders);
        if (s.scheduled) setScheduled(s.scheduled);
        if (s.settings) setSettings({ ...DEFAULT_SETTINGS, ...s.settings });
        if (s.feeds) setFeeds(s.feeds);
      }
    } catch {
      /* corrupted saved state: fall back to mock data, never blank */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ orders, scheduled, settings, feeds }));
    } catch {
      /* storage full/blocked: in-memory state still works */
    }
  }, [orders, scheduled, settings, feeds, hydrated]);

  const value: Store = useMemo(
    () => ({
      orders,
      scheduled,
      settings,
      feeds,
      lastDone,
      setStatus: (id, status) =>
        setOrders((prev) =>
          prev.map((o) => {
            if (o.id !== id) return o;
            if (status === "done") setLastDone({ ...o, status: "done" });
            return { ...o, status, doneMinAgo: status === "done" ? 0 : o.doneMinAgo };
          })
        ),
      acknowledge: (id) =>
        setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, acknowledged: true } : o))),
      addOrder: (o) => setOrders((prev) => [o, ...prev]),
      undoLastDone: () => {
        if (!lastDone) return;
        const id = lastDone.id;
        setOrders((prev) =>
          prev.map((o) => (o.id === id ? { ...o, status: "ready" as const, doneMinAgo: undefined } : o))
        );
        setLastDone(null);
      },
      moveScheduledToBoard: (id) => {
        const s = scheduled.find((x) => x.id === id);
        if (!s) return;
        setScheduled((prev) => prev.filter((x) => x.id !== id));
        setOrders((prev) => [
          {
            id: `ord-${s.customerNumber}-${Date.now()}`,
            customerNumber: s.customerNumber,
            customerName: s.customerName,
            lines: s.lines,
            status: "incoming",
            delivery: true,
            scheduled: false,
            ageMin: 0,
            acknowledged: true,
          },
          ...prev,
        ]);
      },
      cancelScheduled: (id) => setScheduled((prev) => prev.filter((x) => x.id !== id)),
      updateSettings: (patch) => setSettings((prev) => ({ ...prev, ...patch })),
      updateFeedPrice: (feedNumber, pricePerLb) =>
        setFeeds((prev) =>
          prev.map((f) => (f.feedNumber === feedNumber ? { ...f, pricePerLb } : f))
        ),
    }),
    [orders, scheduled, settings, feeds, lastDone]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
