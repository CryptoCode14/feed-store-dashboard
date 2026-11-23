"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  INITIAL_ORDERS,
  INITIAL_SCHEDULED,
  PLACEHOLDER_FEEDS,
  feedName,
  feedPrice,
  Order,
  ScheduledOrder,
  Settings,
} from "./data";

interface WeighCapture {
  feedNumber: number;
  fullWeightLb: number;
  netLb: number;
}

interface WeighNotification {
  id: string;
  customerNumber: number;
  lines: WeighCapture[];
}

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
  lastDoneStatus: Order["status"] | null;
  updateSettings: (patch: Partial<Settings>) => void;
  updateFeedPrice: (feedNumber: number, pricePerLb: number) => void;
  feeds: { feedNumber: number; feedName: string; pricePerLb: number }[];
  notifications: WeighNotification[];
  /** Called by the back/Pi sync layer when a weigh result arrives. */
  receiveWeighResult: (customerNumber: number, lines: { feedNumber: number; fullWeightLb: number; netLb: number }[]) => void;
  dismissNotification: (id: string) => void;
}

const Ctx = createContext<Store | null>(null);

const LS_KEY = "feedstore-v2-state-v1";

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [orders, setOrders] = useState<Order[]>(INITIAL_ORDERS);
  const [scheduled, setScheduled] = useState<ScheduledOrder[]>(INITIAL_SCHEDULED);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [feeds, setFeeds] = useState<Store["feeds"]>(PLACEHOLDER_FEEDS);
  const [lastDone, setLastDone] = useState<Order | null>(null);
  const [lastDoneStatus, setLastDoneStatus] = useState<Order["status"] | null>(null);
  const [notifications, setNotifications] = useState<WeighNotification[]>([]);
  const lastDoneRef = useRef<Order | null>(null);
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
        if (s.lastDone !== undefined) {
          setLastDone(s.lastDone ?? null);
          setLastDoneStatus(s.lastDoneStatus ?? null);
        }
        if (s.notifications) setNotifications(s.notifications);
      }
    } catch {
      /* corrupted saved state: fall back to mock data, never blank */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ orders, scheduled, settings, feeds, lastDone, lastDoneStatus, notifications }));
    } catch {
      /* storage full/blocked: in-memory state still works */
    }
  }, [orders, scheduled, settings, feeds, lastDone, lastDoneStatus, notifications, hydrated]);

  const value: Store = useMemo(
    () => ({
      orders,
      scheduled,
      settings,
      feeds,
      lastDone,
      lastDoneStatus,
      notifications,
      setStatus: (id, status) => {
        const target = orders.find((o) => o.id === id);
        const priorStatus = target ? target.status : null;
        setOrders((prev) =>
          prev.map((o) => {
            if (o.id !== id) return o;
            return { ...o, status, doneMinAgo: status === "done" ? 0 : o.doneMinAgo };
          })
        );
        if (status === "done" && target) {
          lastDoneRef.current = { ...target, status: "done" };
          setLastDone({ ...target, status: "done" });
          setLastDoneStatus(priorStatus);
        }
      },
      acknowledge: (id) =>
        setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, acknowledged: true } : o))),
      addOrder: (o) => setOrders((prev) => [o, ...prev]),
      undoLastDone: () => {
        if (!lastDone) return;
        const id = lastDone.id;
        setOrders((prev) =>
          prev.map((o) => (o.id === id ? { ...o, status: lastDoneStatus ?? "ready", doneMinAgo: undefined } : o))
        );
        setLastDone(null);
        setLastDoneStatus(null);
        lastDoneRef.current = null;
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
      /** Back/Pi sync layer calls this when a weigh result arrives. */
      receiveWeighResult: (customerNumber, lines) => {
        setOrders((prev) =>
          prev.map((o) => {
            if (o.customerNumber !== customerNumber) return o;
            const captured = lines.map((l) => ({
              feedNumber: l.feedNumber,
              feedName: feedName(l.feedNumber),
              qtyLb: l.netLb,
              pricePerLb: feedPrice(l.feedNumber),
            }));
            return {
              ...o,
              lines: captured,
              tareLb: lines.length > 0 ? lines[0].fullWeightLb - lines[0].netLb : o.tareLb,
              fullWeightLb: lines.length > 0 ? lines[lines.length - 1].fullWeightLb : o.fullWeightLb,
              netLb: lines.reduce((s, l) => s + l.netLb, 0),
            };
          })
        );
        setNotifications((prev) => [...prev, { id: `weigh-${Date.now()}-${Math.random().toString(36).slice(2)}`, customerNumber, lines }]);
      },
      dismissNotification: (id) => setNotifications((prev) => prev.filter((n) => n.id !== id)),
    }),
    [orders, scheduled, settings, feeds, lastDone, lastDoneStatus, notifications]
  );

  useEffect(() => {
    lastDoneRef.current = lastDone;
  }, [lastDone]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
