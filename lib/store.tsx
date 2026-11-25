"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  INITIAL_ORDERS,
  INITIAL_SCHEDULED,
  PLACEHOLDER_FEEDS,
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
  /** Epoch ms the weigh result arrived; set in receiveWeighResult. */
  receivedAt: number;
  /** Banner dismissed (Got it): the banner hides, but the record stays
   * unread until the Weigh-ins tab opens, and the captured lines stay on
   * the order. Dismiss must never delete the record or clear the badge. */
  dismissed?: boolean;
}

export interface Store {
  orders: Order[];
  scheduled: ScheduledOrder[];
  settings: Settings;
  /** True once the provider has loaded persisted state from localStorage.
   * Arrival detection (flash, chime) must wait for this: before it, the
   * screens hold mock data, and the hydrated state arriving afterwards
   * would otherwise look like a brand-new order or weigh-in. */
  hydrated: boolean;
  setStatus: (id: string, status: Order["status"]) => void;
  acknowledge: (id: string) => void;
  addOrder: (o: Order) => void;
  undoLastDone: () => void;
  lastDone: Order | null;
  moveScheduledToBoard: (id: string) => void;
  cancelScheduled: (id: string) => void;
  lastDoneStatus: Order["status"] | null;
  updateSettings: (patch: Partial<Settings>) => void;
  /** Ephemeral role-switch notice ("Saved — this device is now the …").
   * It lives here, not in SettingsPanel: switching the role unmounts
   * the panel in the same commit, so panel-local state could never
   * paint (Pass 27, §42 — the dead-feedback class of the Pass 24
   * flash). The role router (app/page.tsx) renders it as a toast on
   * whichever screen the device becomes, and clears it after 2s.
   * Deliberately NOT persisted: a transient confirmation, not state. */
  roleNotice: string | null;
  /** Sets (or clears, with null) the role-switch notice. */
  setRoleNotice: (msg: string | null) => void;
  updateFeedPrice: (feedNumber: number, pricePerLb: number) => void;
  feeds: { feedNumber: number; feedName: string; pricePerLb: number }[];
  notifications: WeighNotification[];
  /** Count of weigh notifications not yet seen on the Weigh-ins tab. */
  unreadWeighCount: number;
  /** Clears the unread weigh badge. Call only when the Weigh-ins tab is opened. */
  markWeighInsRead: () => void;
  /** Called by the back/Pi sync layer when a weigh result arrives. */
  receiveWeighResult: (customerNumber: number, lines: { feedNumber: number; fullWeightLb: number; netLb: number }[]) => void;
  dismissNotification: (id: string) => void;
}

const Ctx = createContext<Store | null>(null);

export const LS_KEY = "feedstore-v2-state-v1";

/**
 * Prune weigh notifications: keep only today's (local calendar day),
 * oldest first, at most the last 20. Legacy entries saved without
 * receivedAt read as undefined and are treated as receivedAt 0, so they
 * are pruned as older than today on the next load.
 */
function pruneNotifications(list: WeighNotification[]): WeighNotification[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return list
    .filter((n) => (n.receivedAt ?? 0) >= startOfToday)
    .sort((a, b) => (a.receivedAt ?? 0) - (b.receivedAt ?? 0))
    .slice(-20);
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [orders, setOrders] = useState<Order[]>(INITIAL_ORDERS);
  const [scheduled, setScheduled] = useState<ScheduledOrder[]>(INITIAL_SCHEDULED);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [feeds, setFeeds] = useState<Store["feeds"]>(PLACEHOLDER_FEEDS);
  const [lastDone, setLastDone] = useState<Order | null>(null);
  const [lastDoneStatus, setLastDoneStatus] = useState<Order["status"] | null>(null);
  const [notifications, setNotifications] = useState<WeighNotification[]>([]);
  // Epoch ms the Weigh-ins tab was last opened. A notification is unread
  // while receivedAt is after this. Default 0: notifications saved before
  // this field existed count as unread until the tab is opened once.
  const [lastWeighInsReadAt, setLastWeighInsReadAt] = useState(0);
  // Role-switch notice (see the Store interface note): ephemeral,
  // never persisted — the persistence effect below only writes the
  // listed fields, so this one stays in memory by construction.
  const [roleNotice, setRoleNoticeState] = useState<string | null>(null);
  const setRoleNotice = useCallback((msg: string | null) => setRoleNoticeState(msg), []);
  const lastDoneRef = useRef<Order | null>(null);
  const lastDoneStatusRef = useRef<Order["status"] | null>(null);
  // Latest orders, for handlers captured before a re-render: looking the
  // target up in the memo closure's `orders` can read a stale status and
  // record the wrong prior status for undo.
  const ordersRef = useRef<Order[]>(orders);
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
        if (s.notifications) setNotifications(pruneNotifications(s.notifications));
        if (typeof s.lastWeighInsReadAt === "number") setLastWeighInsReadAt(s.lastWeighInsReadAt);
      }
    } catch {
      /* corrupted saved state: fall back to mock data, never blank */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ orders, scheduled, settings, feeds, lastDone, lastDoneStatus, notifications, lastWeighInsReadAt }));
    } catch {
      /* storage full/blocked: in-memory state still works */
    }
  }, [orders, scheduled, settings, feeds, lastDone, lastDoneStatus, notifications, lastWeighInsReadAt, hydrated]);

  const value: Store = useMemo(
    () => ({
      orders,
      scheduled,
      settings,
      hydrated,
      feeds,
      roleNotice,
      setRoleNotice,
      lastDone,
      lastDoneStatus,
      notifications,
      unreadWeighCount: notifications.filter((n) => (n.receivedAt ?? 0) > lastWeighInsReadAt).length,
      markWeighInsRead: () => setLastWeighInsReadAt(Date.now()),
      setStatus: (id, status) => {
        const target = ordersRef.current.find((o) => o.id === id);
        const priorStatus = target ? target.status : null;
        setOrders((prev) =>
          prev.map((o) => {
            if (o.id !== id) return o;
            return { ...o, status, doneMinAgo: status === "done" ? 0 : o.doneMinAgo };
          })
        );
        // A non-done status change invalidates a pending undo: bringing
        // an order back, then undoing the old done, would resurrect a
        // stale status.
        if (status !== "done") {
          lastDoneRef.current = null;
          lastDoneStatusRef.current = null;
          setLastDone(null);
          setLastDoneStatus(null);
        }
        if (status === "done" && target && priorStatus !== "done") {
          // Do not re-capture when the order is already done: a second
          // consecutive done would record prior status "done" and make
          // undo a no-op.
          lastDoneRef.current = { ...target, status: "done" };
          // Set the ref synchronously, not only via the effect below:
          // Undo tapped in the same tick as Mark done (before a re-render
          // flushes the effect) must restore the real prior status.
          lastDoneStatusRef.current = priorStatus;
          setLastDone({ ...target, status: "done" });
          setLastDoneStatus(priorStatus);
        }
      },
      acknowledge: (id) =>
        setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, acknowledged: true } : o))),
      addOrder: (o) => setOrders((prev) => [o, ...prev]),
      undoLastDone: () => {
        // Read from refs, not the memo closure: a handler captured before
        // the order was marked done would otherwise see lastDone === null
        // and silently do nothing.
        const done = lastDoneRef.current;
        if (!done) return;
        const id = done.id;
        const prior = lastDoneStatusRef.current;
        setOrders((prev) =>
          prev.map((o) => (o.id === id ? { ...o, status: prior ?? "ready", doneMinAgo: undefined } : o))
        );
        setLastDone(null);
        setLastDoneStatus(null);
        lastDoneRef.current = null;
        lastDoneStatusRef.current = null;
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
      /** Back/Pi sync layer calls this when a weigh result arrives.
       * The Pi only knows the customer number, not an order id, so the
       * capture is matched to the single most recent non-done order for
       * that customer (first in array order; addOrder prepends). That is
       * a heuristic: a customer with two open orders can be matched to
       * the wrong one, and the notification card is the record of truth
       * for what was actually weighed. Only that one order is touched,
       * and only its totals: ordered lines are NEVER replaced, so the
       * ordered qty survives the weigh-in (replacing lines was a bug:
       * it lost the ordered qty and overwrote every order for the
       * customer with the same captured lines). Read the target from
       * ordersRef, not the memo closure's `orders`: a handler captured
       * before a re-render would otherwise match against stale orders
       * and update the wrong one (caught by the ord-16b test). */
      receiveWeighResult: (customerNumber, lines) => {
        const target = ordersRef.current.find((o) => o.customerNumber === customerNumber && o.status !== "done");
        if (target) {
          // Pass 38 (§53): the capture IS the on-the-scale signal
          // (§25.2) — the barrel is on the scale in the back — so an
          // incoming order becomes weighing the moment its first
          // capture lands. Before this, no real action could ever set
          // the weighing status (only seeds had it), so a weighed
          // order kept reading WAITING on the TV and the phone, the
          // same word as an untouched incoming order, and the strip's
          // ON THE SCALE count could never move. Only incoming moves:
          // a ready order is already staged, and a missed order still
          // reads MISSED first by boardStatus precedence. A capture
          // with no lines flips nothing — there is no weigh to signal.
          // The flip reads o.status inside the map, not target.status:
          // the target was snapshotted before this update, so a done
          // tap landing in the same tick would otherwise be flipped
          // back to weighing (GLM 5.3 critique, point 1 — agreed).
          setOrders((prev) =>
            prev.map((o) => {
              if (o.id !== target.id) return o;
              return {
                ...o,
                ...(o.status === "incoming" && lines.length > 0 ? { status: "weighing" as const } : {}),
                tareLb: lines.length > 0 ? lines[0].fullWeightLb - lines[0].netLb : o.tareLb,
                fullWeightLb: lines.length > 0 ? lines[lines.length - 1].fullWeightLb : o.fullWeightLb,
                netLb: lines.reduce((s, l) => s + l.netLb, 0),
              };
            })
          );
        }
        const receivedAt = Date.now();
        // Prune (today only, last 20) before appending so the list never
        // grows unbounded and a stale banner can never resurface.
        setNotifications((prev) =>
          pruneNotifications([
            ...prev,
            { id: crypto.randomUUID(), customerNumber, lines, receivedAt },
          ])
        );
      },
      // Dismissing a banner only hides that banner: it marks the record
      // dismissed, and touches neither lastWeighInsReadAt (the badge stays
      // until the Weigh-ins tab opens) nor the captured lines on the order.
      // Deleting the record here was a bug: the unread count is derived
      // from this list, so dismissing also cleared the badge.
      dismissNotification: (id) =>
        setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, dismissed: true } : n))),
    }),
    [orders, scheduled, settings, hydrated, feeds, lastDone, lastDoneStatus, notifications, lastWeighInsReadAt, roleNotice, setRoleNotice]
  );

  useEffect(() => {
    lastDoneRef.current = lastDone;
    lastDoneStatusRef.current = lastDoneStatus;
  }, [lastDone, lastDoneStatus]);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
