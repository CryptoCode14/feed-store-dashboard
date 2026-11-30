"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  feedName,
  feedPrice,
  localDay,
  saleRecordForOrder,
  Customer,
  FeedItem,
  Order,
  SaleRecord,
  ScheduledOrder,
  Settings,
} from "./data";
import {
  customerSyncRow,
  enqueueSync,
  feedSyncRow,
  flushSync,
  saleSyncRows,
} from "./backend";
import {
  enqueueCaptureSync,
  enqueueFeedDeleteSync,
  enqueueFeedUpserts,
  enqueueOrderDelete,
  enqueueOrderHeal,
  enqueueOrderSync,
  enqueueWeighInSync,
  deleteTestRowsRemote,
  healCaptureId,
  iso,
  purgeTestOutboxEntries,
  recordTombstone,
  remoteIdFor,
  startBoardSync,
  type PulledState,
  type SyncHost,
  type WeighNotification,
} from "./sync";
import { getSupabaseClient } from "./supabaseClient";
import {
  signInWithPassword,
  signOutStore,
  type AuthStatus,
  type SignInResult,
} from "./auth";
import {
  TEST_CUSTOMER_NUMBERS,
  TEST_FEED_NUMBERS,
  TEST_FEED_VALUES,
  buildTestNotification,
  buildTestOrders,
  isTestNotificationId,
  isTestOrder,
  isTestOrderId,
  testFeedsToAdd,
  testOrderId,
} from "./testMode";

interface WeighCapture {
  feedNumber: number;
  fullWeightLb: number;
  netLb: number;
}

export interface Store {
  orders: Order[];
  scheduled: ScheduledOrder[];
  settings: Settings;
  /** True once the provider has loaded persisted state from localStorage.
   * Arrival detection (flash, chime) must wait for this: before it, the
   * screens hold the empty starting state, and the hydrated state
   * arriving afterwards would otherwise look like a brand-new order
   * or weigh-in. */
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
  /** Adds a feed to the Settings price list. The list starts empty
   * and is filled in by the store; a feed number already on the list
   * is ignored (numbers are the feed's identity). */
  addFeed: (feed: { feedNumber: number; feedName: string; pricePerLb: number }) => void;
  /** Renames a feed on the list. Orders and sales already taken keep
   * the name they were taken with (frozen at order time); only new
   * orders use the new name. A blank name is ignored. */
  renameFeed: (feedNumber: number, newName: string) => void;
  /** Removes a feed from the list. Blocked while any OPEN order uses
   * the feed (returns the reason why); allowed once only done orders
   * and sales reference it, since sales freeze their own names and
   * prices. Returns null on success, the blocking reason otherwise. */
  removeFeed: (feedNumber: number) => string | null;
  feeds: FeedItem[];
  /** Customers built up from the front form (§112), newest-seen last.
   * Starts empty; never seeded. */
  customers: Customer[];
  /** Completed orders, frozen at ring-up (§112): one record per
   * order, recorded exactly once when the order is marked done.
   * Starts empty; never seeded. The Weigh-ins tab's Sales section
   * reads this, not the weigh notifications. */
  sales: SaleRecord[];
  notifications: WeighNotification[];
  /** Count of weigh notifications not yet seen on the Weigh-ins tab. */
  unreadWeighCount: number;
  /** Clears the unread weigh badge. Call only when the Weigh-ins tab is opened. */
  markWeighInsRead: () => void;
  /** Called by the back/Pi sync layer when a weigh result arrives. */
  receiveWeighResult: (customerNumber: number, lines: { feedNumber: number; fullWeightLb: number; netLb: number }[]) => void;
  dismissNotification: (id: string) => void;
  /** Test mode (§114): load the three practice orders (901 Patel,
   *  902 Garcia delivery, 903 Thompson already weighed) plus their
   *  weigh notification, adding feeds 7-9 only when the Settings
   *  feed list is empty. Idempotent: a second load adds nothing.
   *  Returns the plain confirmation the Settings UI shows, e.g.
   *  "3 test orders loaded." Nothing here runs on app load — only
   *  the explicit Settings button calls it. */
  loadTestOrders: () => string;
  /** Per-day customer-number sequence (§115): customer numbers are
   *  auto-assigned by the system, never typed. peekNextCustomerNumber
   *  is the number the next order WILL get (1 when the stored date
   *  is not today, else last + 1) — read-only display only, it
   *  assigns nothing. assignCustomerNumber bumps the counter for
   *  today and returns the number; call it at Send time only, after
   *  the order validates, so a refused send never burns a number. */
  peekNextCustomerNumber: () => number;
  assignCustomerNumber: () => number;
  /** Shared store login (§116.14): "unknown" until the first session
   * check resolves. The sign-in screen shows only when a backend is
   * configured AND this is "signed-out"; with no backend the app is
   * local-only exactly as before and this stays "signed-out". */
  authStatus: AuthStatus;
  /** Email of the signed-in store account, null when signed out. */
  authEmail: string | null;
  /** Sign in through the shared store account. On success the sync
   * engine starts (initial pull + subscribe) via the authStatus
   * effect below; on failure the message is clerk-facing copy. */
  signIn: (email: string, password: string) => Promise<SignInResult>;
  /** Sign out of the live board. Local board data is untouched and
   * the board keeps working locally; sync stops. */
  signOut: () => Promise<void>;
  /** Test mode (§114): remove ONLY test data — orders (and scheduled)
   *  with a "test-" id, their sales by orderId, their weigh
   *  notifications by "test-notif-" id, the test customers 901-903
   *  only when no remaining real order belongs to them, and the test
   *  feeds load added (tracked testFeedNumbers) only when no
   *  remaining open order uses them. Real orders, sales, customers,
   *  and feeds are never touched. Clearing with nothing test present
   *  is a harmless no-op: "No test orders to clear." */
  clearTestOrders: () => string;
}

const Ctx = createContext<Store | null>(null);

export const LS_KEY = "feedstore-v2-state-v1";
/** Role lives here, NOT in the shared payload (Pass 39, §54): the role is
 * per-tab identity (which screen this tab is), not shared board state.
 * Every tab stamps its own role into this key on load (?role=) and on a
 * Settings role switch, and reads it once at hydration as the fallback
 * when there is no ?role=. No tab ever re-reads it afterwards, so one
 * tab stamping its role can never flip another tab's screen — which is
 * exactly what the shared payload did before this key existed. */
export const ROLE_KEY = "feedstore-v2-role-v1";
/** This tab's OWN role, in sessionStorage (Pass 55, §70). ROLE_KEY is
 * shared across tabs in one browser and every tab's persistence effect
 * rewrites it with its own role on every state change — so a tab opened
 * mid-session used to inherit whichever tab happened to persist last
 * (probe55: a new no-?role= tab landed on the TV because the TV tab's
 * last sync had stamped ROLE_KEY=tv). sessionStorage is per-tab: it
 * survives a reload of THIS tab, is never shared with another tab, and
 * a brand-new tab starts without it — exactly the three cases the
 * hydration read has to tell apart. The persistence effect stamps it
 * alongside ROLE_KEY on every settings change. */
export const TAB_ROLE_KEY = "feedstore-v2-tab-role-v1";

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
  // The live app starts EMPTY: no orders, no scheduled deliveries, no
  // feed list. Anything on the board arrived from the front counter or
  // from a previous session's persisted state (hydration below). The
  // old demo seed lives in tests/fixtures.ts, test data only.
  const [orders, setOrders] = useState<Order[]>([]);
  const [scheduled, setScheduled] = useState<ScheduledOrder[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [feeds, setFeeds] = useState<Store["feeds"]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [lastDone, setLastDone] = useState<Order | null>(null);
  const [lastDoneStatus, setLastDoneStatus] = useState<Order["status"] | null>(null);
  const [notifications, setNotifications] = useState<WeighNotification[]>([]);
  // Test mode (§114): the feed numbers load added (7, 8, 9, only when
  // the Settings feed list was empty), so clear knows exactly which
  // list entries are test feeds and can remove them again. Persisted
  // in the shared payload like the other fields — no new LS key.
  const [testFeedNumbers, setTestFeedNumbers] = useState<number[]>([]);
  const testFeedNumbersRef = useRef<number[]>(testFeedNumbers);
  // Per-day customer-number sequence (§115): the local calendar day
  // plus the last number assigned that day. First customer of the
  // day is 1, then 2, 3, 4. The counter is monotonic and is never
  // derived from the orders list, so a deleted order's number is
  // never reused, and a new day restarts at 1. Persisted in the
  // shared payload like the other fields — no new LS key.
  const [customerNumberSequence, setCustomerNumberSequence] = useState<{
    date: string;
    last: number;
  } | null>(null);
  const customerNumberSequenceRef = useRef<{ date: string; last: number } | null>(null);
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
  // Cross-tab sync (Pass 39, §54): the last JSON this tab wrote to LS,
  // or applied from another tab. A sync-apply triggers this tab's own
  // persistence effect, which writes the same JSON back and fires a
  // storage event in the OTHER tab; without this skip the two tabs would
  // re-render each other on every echo (and TvBoard's arrival effect
  // would re-run on each one). Identical payload = nothing happened.
  const lastPersistedJsonRef = useRef<string | null>(null);
  // The storage listener must ignore events that arrive before this
  // tab's own hydration read: that read already takes the latest LS
  // value, so an early event would only race it.
  const hydratedRef = useRef(false);
  // Live-board sync (§116): the running engine, if one started (only
  // when a backend is configured AND a session exists — otherwise the
  // board stays local-only and this stays null). Mounted flag for the
  // engine host's isActive: the engine must not apply a pull after
  // this provider unmounts.
  const syncEngineRef = useRef<{ stop: () => void } | null>(null);
  const syncMountedRef = useRef(true);
  // Latest orders, for handlers captured before a re-render: looking the
  // target up in the memo closure's `orders` can read a stale status and
  // record the wrong prior status for undo.
  const ordersRef = useRef<Order[]>(orders);
  // Latest feeds, same class as ordersRef (Pass 54, §69): a
  // receiveWeighResult captured before a price edit must price a
  // foreign feed at the CURRENT list, not the list its closure was
  // built with — the memo closure's `feeds` is stale until the next
  // render, and the Pi layer can hold the handler across the edit.
  const feedsRef = useRef<Store["feeds"]>(feeds);
  // Latest customers / sales, same class: the done/undo handlers are
  // memoised and must read the current lists, not the closure's.
  const customersRef = useRef<Customer[]>(customers);
  const salesRef = useRef<SaleRecord[]>(sales);
  // Latest notifications / scheduled, same stale-closure class as
  // ordersRef: clearTestOrders (§114) reads them from a memoised
  // handler and must see the current lists, not the closure's.
  const notificationsRef = useRef<WeighNotification[]>(notifications);
  const scheduledRef = useRef<ScheduledOrder[]>(scheduled);
  const [hydrated, setHydrated] = useState(false);

  // Shared store login (§116.14): one session per browser profile,
  // persisted by the Supabase client in localStorage. Resolves once
  // on mount, then follows onAuthStateChange so a sign-in on this
  // tab (or a sign-out from Settings) re-renders the gate and the
  // sync engine below. No client (no backend configured) means
  // local-only: "signed-out" with no sign-in screen, exactly as
  // before §116.14.
  const [authStatus, setAuthStatus] = useState<AuthStatus>("unknown");
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setAuthStatus("signed-out");
      return;
    }
    let cancelled = false;
    client.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        if (data.session) {
          setAuthEmail(data.session.user.email ?? null);
          setAuthStatus("signed-in");
        } else {
          setAuthStatus("signed-out");
        }
      })
      .catch(() => {
        if (!cancelled) setAuthStatus("signed-out");
      });
    const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
      if (session) {
        setAuthEmail(session.user.email ?? null);
        setAuthStatus("signed-in");
      } else {
        setAuthEmail(null);
        setAuthStatus("signed-out");
      }
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<SignInResult> => {
    const result = await signInWithPassword(email, password);
    if (result.ok) {
      // onAuthStateChange fires too; setting directly is the same
      // value, so a slow listener cannot leave the gate up.
      setAuthEmail(result.email);
      setAuthStatus("signed-in");
    }
    return result;
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    await signOutStore();
    setAuthEmail(null);
    setAuthStatus("signed-out");
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      lastPersistedJsonRef.current = raw;
      if (raw) {
        const s = JSON.parse(raw);
        if (s.orders) setOrders(s.orders);
        if (s.scheduled) setScheduled(s.scheduled);
        if (s.settings) {
          // Role resolution (Pass 39, §54; Pass 55, §70): this tab's own
          // role wins — sessionStorage (per-tab, survives reload, never
          // shared). ROLE_KEY is only the legacy fallback, and only on a
          // reload / back-forward restore of a tab that stamped its role
          // before TAB_ROLE_KEY existed: a FRESH navigation with no
          // sessionStorage role gets the default (front), never another
          // tab's role — the shared key's last writer is whichever tab
          // persisted most recently, which is not this tab's screen.
          // A kiosk link carries ?role= anyway, so the one case this
          // drops is a pre-Pass-55 tab bookmarked without ?role= that
          // relied on ROLE_KEY alone; it lands on front once and the
          // kiosk link (or a Settings switch) re-stamps it.
          const tabRole = sessionStorage.getItem(TAB_ROLE_KEY);
          let navType: string | undefined;
          try {
            const nav = performance.getEntriesByType?.("navigation")?.[0] as
              | PerformanceNavigationTiming
              | undefined;
            navType = nav?.type;
          } catch {
            navType = undefined;
          }
          const isReload = navType === "reload" || navType === "back_forward";
          const savedRole =
            tabRole ?? (isReload ? localStorage.getItem(ROLE_KEY) : null);
          const role =
            savedRole === "tv" || savedRole === "front" || savedRole === "phone"
              ? savedRole
              : s.settings.role === "tv" || s.settings.role === "front" || s.settings.role === "phone"
                ? s.settings.role
                : DEFAULT_SETTINGS.role;
          setSettings({ ...DEFAULT_SETTINGS, ...s.settings, role });
        }
        if (s.feeds) setFeeds(s.feeds);
        if (Array.isArray(s.customers)) setCustomers(s.customers);
        if (Array.isArray(s.sales)) setSales(s.sales);
        if (s.lastDone !== undefined) {
          setLastDone(s.lastDone ?? null);
          setLastDoneStatus(s.lastDoneStatus ?? null);
        }
        if (s.notifications) setNotifications(pruneNotifications(s.notifications));
        if (typeof s.lastWeighInsReadAt === "number") setLastWeighInsReadAt(s.lastWeighInsReadAt);
        if (Array.isArray((s as { testFeedNumbers?: unknown }).testFeedNumbers)) setTestFeedNumbers((s as { testFeedNumbers: number[] }).testFeedNumbers);
        // §115 counter: set the ref synchronously here, not only via
        // the effect below — an assign in the same tick as hydration
        // must see the stored last, not the empty starting null.
        const seq = (s as { customerNumberSequence?: unknown }).customerNumberSequence;
        if (seq && typeof seq === "object" && typeof (seq as { date?: unknown }).date === "string" && typeof (seq as { last?: unknown }).last === "number") {
          const next = seq as { date: string; last: number };
          customerNumberSequenceRef.current = next;
          setCustomerNumberSequence(next);
        }
      }
    } catch {
      /* corrupted saved state: fall back to the empty starting state, never invented data */
    }
    hydratedRef.current = true;
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      // Role is per-tab identity: it travels in its own key, not the
      // shared payload (Pass 39, §54). With the role in the payload,
      // every tab stamped its own role on load, the listener applied
      // it, and RoleRouter followed it — the front tab became the TV
      // the moment the TV loaded, then the phone. Worse, each tab's
      // sync-apply echoed its own role back, so the persisted role
      // ping-ponged between tabs and the phone tab flickered
      // PHONE → FRONT → PHONE in its first second (probe39-debug-role).
      // Role-free payloads are byte-identical across tabs when the
      // board state matches, so the same-payload skip terminates the
      // echo after one round-trip instead of looping forever.
      const { role, ...settingsWithoutRole } = settings;
      const json = JSON.stringify({ orders, scheduled, settings: settingsWithoutRole, feeds, customers, sales, lastDone, lastDoneStatus, notifications, lastWeighInsReadAt, testFeedNumbers, customerNumberSequence });
      lastPersistedJsonRef.current = json;
      localStorage.setItem(LS_KEY, json);
      localStorage.setItem(ROLE_KEY, role);
      // Pass 55 (§70): this tab's own role, per-tab — the hydration
      // read prefers it over the shared ROLE_KEY, so a reload keeps
      // this tab's screen and a new tab never inherits another tab's.
      sessionStorage.setItem(TAB_ROLE_KEY, role);
    } catch {
      /* storage full/blocked: in-memory state still works */
    }
  }, [orders, scheduled, settings, feeds, customers, sales, lastDone, lastDoneStatus, notifications, lastWeighInsReadAt, testFeedNumbers, customerNumberSequence, hydrated]);

  // Cross-tab sync (Pass 39, §54): the three screens share one LS key.
  // Before this, a tab only learned about another tab's writes by
  // reloading — the front's "Send order" never reached the TV, and the
  // phone's Mark done never reached the TV or the front, until each
  // reloaded — while the phone footer already promised "Changes here
  // update the TV board right away." A `storage` event fires in every
  // OTHER tab when one tab writes the key, so the provider re-reads
  // the shared state on that event. This is localStorage sync within
  // the existing architecture, NOT Supabase/Pi sync: each device still
  // has its own LS; this only syncs tabs in one browser (the counter
  // TV + front + phone on one machine, which is the spec's "press a
  // button that sends the order to the TV").
  //
  // Guards, each load-bearing:
  // - Same-payload skip (lastPersistedJsonRef): a sync-apply makes this
  //   tab persist the same JSON back, which fires a storage event in
  //   the other tab — identical payload means nothing happened, so the
  //   echo is dropped instead of re-rendering (and re-running the
  //   arrival detectors) forever.
  // - Hydration gate (hydratedRef): events before this tab's own
  //   hydration are ignored; the hydration read already takes the
  //   latest LS value.
  // - Corrupt payloads and a removed key (newValue null) are ignored,
  //   never blanking the board — same rule as the hydration read.
  //   Fields apply with the same guards as hydration (settings merged
  //   over defaults, notifications pruned).
  // - No form clobber: the order form, the voice draft, and the role
  //   notice are component-local / ephemeral and are not in the
  //   persisted payload, so a sync can never wipe a half-typed order.
  //   The same idea, one level up: settings.role is per-tab identity,
  //   so it lives in its own key (ROLE_KEY) and the handler keeps this
  //   tab's own role via a functional updater — otherwise the front
  //   tab becomes the TV, then the phone, and the echoed roles
  //   ping-pong between tabs forever (see the persistence note).
  // - No chime/flash storms: the sync only replaces state. TvBoard and
  //   FrontApp detect arrivals by NEW ids against their own previous
  //   render, so a status-only sync (mark done) flashes and chimes
  //   nothing, and a genuinely new order flashes + chimes exactly once
  //   — the same as if it had arrived by reload.
  // - Last writer wins stays the rule: a tab that writes from a stale
  //   snapshot still overwrites newer state, exactly as reload-sync
  //   did. This listener replaces; it does not merge.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LS_KEY) return;
      if (!hydratedRef.current) return;
      const raw = e.newValue;
      if (typeof raw !== "string") return;
      if (raw === lastPersistedJsonRef.current) return;
      let s: {
        orders?: Order[];
        scheduled?: ScheduledOrder[];
        settings?: Settings;
        feeds?: Store["feeds"];
        customers?: Customer[];
        sales?: SaleRecord[];
        lastDone?: Order | null;
        lastDoneStatus?: Order["status"] | null;
        notifications?: WeighNotification[];
        lastWeighInsReadAt?: number;
        testFeedNumbers?: number[];
        customerNumberSequence?: { date: string; last: number };
      };
      try {
        s = JSON.parse(raw);
      } catch {
        return;
      }
      if (!s || typeof s !== "object") return;
      lastPersistedJsonRef.current = raw;
      if (s.orders) setOrders(s.orders);
      if (s.scheduled) setScheduled(s.scheduled);
      // Role guard: the role is per-tab identity and lives in its own
      // key (ROLE_KEY), never in the synced payload — but an older
      // payload may still carry one, and the guard must never trust a
      // ref for this: a storage event can land between this tab's own
      // ?role= stamp and the commit that refreshes settingsRef, and a
      // stale ref would let the other tab's role overwrite the stamp
      // (the phone tab flickered PHONE → FRONT in probe39-debug-role
      // for exactly this reason). The functional updater always sees
      // the latest committed role, so the payload's role — from any
      // tab, any build — can never become this tab's role. Other
      // settings still apply. soundOn stays shared: it is a deliberate
      // Settings choice, and per-device sound is a product decision
      // for Westin, not something to split overnight.
      if (s.settings) setSettings((prev) => ({ ...DEFAULT_SETTINGS, ...s.settings, role: prev.role }));
      if (s.feeds) setFeeds(s.feeds);
      if (Array.isArray(s.customers)) setCustomers(s.customers);
      if (Array.isArray(s.sales)) setSales(s.sales);
      if (s.lastDone !== undefined) {
        setLastDone(s.lastDone ?? null);
        setLastDoneStatus(s.lastDoneStatus ?? null);
      }
      if (s.notifications) setNotifications(pruneNotifications(s.notifications));
      if (typeof s.lastWeighInsReadAt === "number") setLastWeighInsReadAt(s.lastWeighInsReadAt);
      if (Array.isArray(s.testFeedNumbers)) setTestFeedNumbers(s.testFeedNumbers);
      if (s.customerNumberSequence && typeof s.customerNumberSequence.date === "string" && typeof s.customerNumberSequence.last === "number") {
        customerNumberSequenceRef.current = s.customerNumberSequence;
        setCustomerNumberSequence(s.customerNumberSequence);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Live-board sync (§116): cross-DEVICE sync via Supabase Realtime +
  // pull, on top of the cross-tab storage sync above. Starts once,
  // after hydration, and only when a backend is configured AND the
  // Supabase client holds a session (startBoardSync returns null
  // otherwise — the board then behaves exactly as today: local-only,
  // outbox waits, zero UI change). The effect also depends on
  // authStatus (§116.14): a sign-in after load starts the engine
  // (initial pull + subscribe), and a sign-out stops it via the
  // cleanup below — the board then keeps working locally. The host reads state from the refs,
  // never a stale closure, and applies pulls by replacing state
  // through the same setters local mutations use — so a weigh-in
  // arriving from another device pings the front (banner/chime)
  // exactly like a local one: the arrival detectors watch the same
  // notifications state. Local records that won last-writer-wins are
  // re-enqueued so the remote copy heals; the engine itself never
  // writes. No interval poll: freshness comes from Realtime events,
  // re-subscribe, and tab visibility.
  useEffect(() => {
    if (!hydrated) return;
    syncMountedRef.current = true;
    let cancelled = false;
    let stopEngine: (() => void) | undefined;
    const host: SyncHost = {
      getSnapshot: () => ({
        orders: ordersRef.current,
        feeds: feedsRef.current,
        customers: customersRef.current,
        sales: salesRef.current,
        notifications: notificationsRef.current,
      }),
      priceLookup: (feedNumber) => {
        const feed = feedsRef.current.find((f) => f.feedNumber === feedNumber);
        return feed ? { feedName: feed.feedName, pricePerLb: feed.pricePerLb } : undefined;
      },
      applyPulled: (pulled: PulledState) => {
        ordersRef.current = pulled.orders;
        setOrders(pulled.orders);
        feedsRef.current = pulled.feeds;
        setFeeds(pulled.feeds);
        customersRef.current = pulled.customers;
        setCustomers(pulled.customers);
        salesRef.current = pulled.sales;
        setSales(pulled.sales);
        const notes = pruneNotifications(pulled.notifications);
        notificationsRef.current = notes;
        setNotifications(notes);
        // Heal the remote copy: local rows that won the merge get
        // re-enqueued, so the next flush carries the newer local
        // values up. A fresh stamp (not the stored one) is what makes
        // the remote row adopt them.
        const stamp = iso(Date.now());
        for (const order of pulled.localOrderWins) enqueueOrderHeal(order, stamp);
        for (const feed of pulled.localFeedWins) {
          enqueueSync("feeds", feedSyncRow({ ...feed, updatedAtMs: Date.now() }), {
            dedupeKey: `feed-${feed.feedNumber}`,
          });
        }
        // §117 heal: lines-missing and missing-remote orders are
        // re-enqueued with the order's EXISTING stamp, never a fresh
        // one — a fresh stamp here would re-introduce the §116.17
        // ratchet. enqueueOrderHeal (§117.1) re-enqueues the feeds
        // first, so a remotely-absent feed heals as a side effect of
        // healing the order that references it, and it enqueues NO
        // delete-lines entry: the heal's remote lines are a subset of
        // the local lines, so there is nothing to delete, and the
        // delete was the loop's corruption vector (see sync.ts).
        const existingStamp = (order: Order) =>
          iso(order.updatedAtMs ?? order.createdAtMs ?? Date.now());
        for (const order of pulled.localLineWins) enqueueOrderHeal(order, existingStamp(order));
        for (const order of pulled.localMissingRemoteWins)
          enqueueOrderHeal(order, existingStamp(order));
        for (const heal of pulled.localCaptureWins) {
          const remoteId = remoteIdFor(heal.orderLocalId);
          if (!remoteId) continue;
          const healedOrder = pulled.orders.find((o) => o.id === heal.orderLocalId);
          const healedLine =
            healedOrder?.capturedLines?.find((l) => l.feedNumber === heal.feedNumber) ??
            healedOrder?.lines.find((l) => l.feedNumber === heal.feedNumber);
          enqueueCaptureSync({
            // Deterministic id: repeated heals before the capture lands
            // upsert the SAME row instead of minting duplicates (the
            // merge sums net_lb across captures).
            id: healCaptureId(remoteId, heal.feedNumber),
            customerNumber: heal.customerNumber,
            feedNumber: heal.feedNumber,
            tareLb: heal.tareLb,
            fullWeightLb: heal.fullWeightLb,
            netLb: heal.netLb,
            orderLocalId: heal.orderLocalId,
            createdAtMs: heal.createdAtMs,
            updatedAtIso: heal.updatedAtIso,
            ...(healedLine
              ? { feedName: healedLine.feedName, pricePerLb: healedLine.pricePerLb }
              : {}),
          });
        }
        if (
          pulled.localOrderWins.length > 0 ||
          pulled.localFeedWins.length > 0 ||
          pulled.localLineWins.length > 0 ||
          pulled.localMissingRemoteWins.length > 0 ||
          pulled.localCaptureWins.length > 0
        )
          void flushSync();
      },
      isActive: () => hydratedRef.current && syncMountedRef.current,
    };
    void startBoardSync(host).then((engine) => {
      if (cancelled) {
        engine?.stop();
        return;
      }
      if (engine) {
        syncEngineRef.current = engine;
        stopEngine = () => engine.stop();
      }
    });
    return () => {
      cancelled = true;
      stopEngine?.();
      syncEngineRef.current = null;
    };
  }, [hydrated, authStatus]);

  useEffect(() => {
    syncMountedRef.current = true;
    return () => {
      syncMountedRef.current = false;
    };
  }, []);

  // ---- Customers + sales (§112) ----
  // These run outside the memoised value (stable useCallbacks over
  // the refs, same pattern as feedsRef): the done/undo/add handlers
  // below call them, and a stale memo closure must never resurrect
  // an old customer list or double-record a sale. Every write also
  // enqueues its Supabase row and kicks a best-effort flush — both
  // no-ops while no backend is configured, so local-only stays
  // local-only with zero UI cost.

  // ---- Per-day customer numbers (§115) ----
  // Read-only peek: 1 when nothing is stored for today, else last + 1.
  // Reads the ref, not state, so a caller holding a stale closure
  // still sees the current counter.
  const peekNextCustomerNumber = useCallback((): number => {
    const today = localDay(Date.now());
    const current = customerNumberSequenceRef.current;
    return current?.date === today ? current.last + 1 : 1;
  }, []);

  // Assign at Send time only. Bumps the ref synchronously first, so
  // two assigns in the same tick (before a re-render flushes the
  // state) cannot hand out the same number twice; the setState after
  // it is what the persistence effect writes. A stored date that is
  // not today restarts at 1. Test orders (901-903) never call this —
  // their numbers are explicit, not sequenced.
  const assignCustomerNumber = useCallback((): number => {
    const today = localDay(Date.now());
    const current = customerNumberSequenceRef.current;
    const next = current?.date === today ? current.last + 1 : 1;
    const updated = { date: today, last: next };
    customerNumberSequenceRef.current = updated;
    setCustomerNumberSequence(updated);
    return next;
  }, []);

  /** Create or refresh the customer record for a customer number.
   *  Blank phone/address never overwrite a known one; a name is kept
   *  unless a new non-blank one arrives. orderDelta counts a new
   *  order taken, spentDelta counts dollars rung up. Returns the
   *  next record (the row the sync path sends). */
  const upsertCustomer = useCallback(
    (input: {
      customerNumber: number;
      name?: string;
      phone?: string;
      address?: string;
      orderDelta?: number;
      spentDelta?: number;
    }): Customer => {
      const now = Date.now();
      const prev = customersRef.current;
      const existing = prev.find((c) => c.customerNumber === input.customerNumber);
      const next: Customer = existing
        ? {
            ...existing,
            name: input.name?.trim() ? input.name.trim() : existing.name,
            phone: input.phone?.trim() ? input.phone.trim() : existing.phone,
            address: input.address?.trim() ? input.address.trim() : existing.address,
            lastSeenAtMs: now,
            orderCount: existing.orderCount + (input.orderDelta ?? 0),
            totalSpent: existing.totalSpent + (input.spentDelta ?? 0),
          }
        : {
            customerNumber: input.customerNumber,
            name: input.name?.trim() ? input.name.trim() : `Customer ${input.customerNumber}`,
            phone: input.phone?.trim() ?? "",
            address: input.address?.trim() ?? "",
            lastSeenAtMs: now,
            orderCount: input.orderDelta ?? 0,
            totalSpent: input.spentDelta ?? 0,
          };
      const list = existing
        ? prev.map((c) => (c.customerNumber === input.customerNumber ? next : c))
        : [...prev, next];
      customersRef.current = list;
      setCustomers(list);
      enqueueSync("customers", customerSyncRow(next), { dedupeKey: `cust-${next.customerNumber}` });
      void flushSync();
      return next;
    },
    []
  );

  /** Record a sale for an order that was just marked done. Idempotent
   *  by orderId: a second done for the same order records nothing.
   *  The sale freezes the display lines (captured when weighed) and
   *  the rung-up total, and the customer record gains the dollars.
   *  Returns the sale, or null when one already exists. */
  const recordSale = useCallback(
    (order: Order, rungUpAtMs: number): SaleRecord | null => {
      if (salesRef.current.some((s) => s.orderId === order.id)) return null;
      const id =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `sale-${order.id}`;
      const sale = saleRecordForOrder(order, rungUpAtMs, id);
      const list = [...salesRef.current, sale];
      salesRef.current = list;
      setSales(list);
      // sales.order_id is a uuid FK to orders(id) (§116): the sale
      // carries the order's REMOTE uuid. When the order was never
      // synced, mint the map entry and enqueue the order upsert FIRST
      // — the outbox flushes oldest-first, so the order row lands
      // before the sale that references it. A sale queued with the
      // local "ord-..." id would fail the uuid FK and stall the
      // whole outbox behind it.
      const remoteOrderId =
        remoteIdFor(order.id) ?? enqueueOrderSync(order, iso(rungUpAtMs)) ?? undefined;
      const { sale: saleRow, lines } = saleSyncRows(sale, remoteOrderId);
      // §117 feeds-first: sale_lines carry the feed FK, so the feeds
      // go before the sale row, after the order row above.
      enqueueFeedUpserts(sale.lines);
      enqueueSync("sales", saleRow, { dedupeKey: `sale-${sale.orderId}` });
      for (const line of lines) {
        enqueueSync("sale_lines", line, {
          dedupeKey: `sale-line-${sale.id}-${line.feed_number}`,
        });
      }
      void flushSync();
      upsertCustomer({
        customerNumber: order.customerNumber,
        name: order.customerName,
        phone: order.customerPhone,
        address: order.customerAddress,
        orderDelta: customersRef.current.some((c) => c.customerNumber === order.customerNumber) ? 0 : 1,
        spentDelta: sale.totalAmount,
      });
      return sale;
    },
    [upsertCustomer]
  );

  /** Drop the sale for an order brought back from done (undo, or a
   *  status change away from done). The order itself is untouched —
   *  only its frozen sale record goes, so re-marking done records a
   *  fresh one. Also queues the remote delete when configured. */
  const removeSaleForOrder = useCallback((orderId: string): void => {
    const existing = salesRef.current.find((s) => s.orderId === orderId);
    if (!existing) return;
    const list = salesRef.current.filter((s) => s.orderId !== orderId);
    salesRef.current = list;
    setSales(list);
    // Tombstone (§116): a pull that lands before this delete flushes
    // must not re-adopt the sale it just removed.
    recordTombstone("sales", existing.id);
    enqueueSync("sales", { id: existing.id }, { op: "delete", deleteKey: { column: "id", value: existing.id } });
    void flushSync();
  }, []);

  const value: Store = useMemo(
    () => ({
      orders,
      scheduled,
      settings,
      hydrated,
      authStatus,
      authEmail,
      signIn,
      signOut,
      feeds,
      customers,
      sales,
      roleNotice,
      setRoleNotice,
      lastDone,
      lastDoneStatus,
      notifications,
      unreadWeighCount: notifications.filter((n) => (n.receivedAt ?? 0) > lastWeighInsReadAt).length,
      markWeighInsRead: () => setLastWeighInsReadAt(Date.now()),
      peekNextCustomerNumber,
      assignCustomerNumber,
      setStatus: (id, status) => {
        const target = ordersRef.current.find((o) => o.id === id);
        const priorStatus = target ? target.status : null;
        const now = Date.now();
        setOrders((prev) =>
          prev.map((o) => {
            if (o.id !== id) return o;
            return { ...o, status, updatedAtMs: now, doneMinAgo: status === "done" ? 0 : o.doneMinAgo, ...(status === "done" ? { doneAtMs: now } : {}) };
          })
        );
        // Sync (§116): every status change upserts the order row (and
        // its lines) with the same stamp the local record carries, so
        // the pull's last-writer-wins compares equal for this device's
        // own echo. The sale for a done is recorded below, after this
        // upsert is queued, so the order row lands first.
        if (target) {
          const next: Order = {
            ...target,
            status,
            updatedAtMs: now,
            doneMinAgo: status === "done" ? 0 : target.doneMinAgo,
            ...(status === "done" ? { doneAtMs: now } : {}),
          };
          enqueueOrderSync(next, iso(now));
          void flushSync();
        }
        // A non-done status change invalidates a pending undo: bringing
        // an order back, then undoing the old done, would resurrect a
        // stale status. It also drops the order's sale: a sale records
        // a completed order, and this order is not complete anymore —
        // re-marking it done records a fresh one.
        if (status !== "done") {
          lastDoneRef.current = null;
          lastDoneStatusRef.current = null;
          setLastDone(null);
          setLastDoneStatus(null);
          removeSaleForOrder(id);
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
          // The sale is recorded exactly once per order: recordSale is
          // idempotent by orderId, so a double done still rings up once.
          recordSale({ ...target, status: "done", doneAtMs: now, updatedAtMs: now }, now);
        }
      },
      acknowledge: (id) =>
        setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, acknowledged: true } : o))),
      addOrder: (o) => {
        const now = Date.now();
        const order: Order = { ...o, createdAtMs: o.createdAtMs ?? now, updatedAtMs: now };
        setOrders((prev) => [order, ...prev]);
        enqueueOrderSync(order, iso(now));
        void flushSync();
        upsertCustomer({
          customerNumber: order.customerNumber,
          name: order.customerName,
          phone: order.customerPhone,
          address: order.customerAddress,
          orderDelta: 1,
        });
      },
      undoLastDone: () => {
        // Read from refs, not the memo closure: a handler captured before
        // the order was marked done would otherwise see lastDone === null
        // and silently do nothing.
        const done = lastDoneRef.current;
        if (!done) return;
        const id = done.id;
        const prior = lastDoneStatusRef.current;
        const now = Date.now();
        setOrders((prev) =>
          prev.map((o) => (o.id === id ? { ...o, status: prior ?? "ready", updatedAtMs: now, doneMinAgo: undefined } : o))
        );
        // The undo is a status change, so it syncs like one (§116).
        // Build the row from the CURRENT order, not the done snapshot:
        // a weigh that landed after the mark-done must not be
        // overwritten by the stale snapshot's lines.
        const current = ordersRef.current.find((o) => o.id === id);
        if (current) {
          enqueueOrderSync({ ...current, status: prior ?? "ready", updatedAtMs: now, doneMinAgo: undefined }, iso(now));
          void flushSync();
        }
        // The undo also undoes the ring-up: the sale for this order goes,
        // so the Sales section never shows an order that is back on the
        // board. Re-marking it done records a fresh sale.
        removeSaleForOrder(id);
        setLastDone(null);
        setLastDoneStatus(null);
        lastDoneRef.current = null;
        lastDoneStatusRef.current = null;
      },
      moveScheduledToBoard: (id) => {
        const s = scheduled.find((x) => x.id === id);
        if (!s) return;
        setScheduled((prev) => prev.filter((x) => x.id !== id));
        const order: Order = {
          id: `ord-${s.customerNumber}-${Date.now()}`,
          customerNumber: s.customerNumber,
          customerName: s.customerName,
          customerPhone: s.customerPhone,
          customerAddress: s.customerAddress,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
          lines: s.lines,
          status: "incoming",
          delivery: true,
          scheduled: false,
          ageMin: 0,
          acknowledged: true,
        };
        setOrders((prev) => [order, ...prev]);
        enqueueOrderSync(order, iso(order.createdAtMs!));
        void flushSync();
        upsertCustomer({
          customerNumber: order.customerNumber,
          name: order.customerName,
          phone: order.customerPhone,
          address: order.customerAddress,
          orderDelta: 1,
        });
      },
      cancelScheduled: (id) => setScheduled((prev) => prev.filter((x) => x.id !== id)),
      // §116 seed race: RoleRouter applies ?role= on every load via
      // updateSettings({ role: q }) — even when the role is already q.
      // The old unconditional spread minted a new settings object,
      // which re-ran the persistence effect and re-wrote the
      // pre-seed empty state over a seed the test had just written
      // (the second empty persist, 250–870 ms after the first flush).
      // A no-change patch now returns the same object, so the effect
      // never fires for it: no pointless write, re-render, or
      // cross-tab storage event on load, and no clobber window.
      updateSettings: (patch) =>
        setSettings((prev) => {
          let changed = false;
          for (const k of Object.keys(patch) as (keyof Settings)[]) {
            if (prev[k] !== patch[k]) {
              changed = true;
              break;
            }
          }
          return changed ? { ...prev, ...patch } : prev;
        }),
      updateFeedPrice: (feedNumber, pricePerLb) => {
        // Set the ref synchronously, like setStatus does for
        // lastDoneRef: a receiveWeighResult in the same tick as the
        // edit (before a re-render flushes the effect below) must
        // still see the new price.
        const now = Date.now();
        const next = feedsRef.current.map((f) =>
          f.feedNumber === feedNumber ? { ...f, pricePerLb, updatedAtMs: now } : f
        );
        feedsRef.current = next;
        setFeeds(next);
        const feed = next.find((f) => f.feedNumber === feedNumber);
        if (feed) {
          enqueueSync("feeds", feedSyncRow(feed), { dedupeKey: `feed-${feedNumber}` });
          void flushSync();
        }
      },
      addFeed: (feed) => {
        // Feed numbers are the identity: a number already on the list
        // is ignored, so a double-tap can never duplicate a feed.
        // Same synchronous-ref rule as updateFeedPrice above.
        if (feedsRef.current.some((f) => f.feedNumber === feed.feedNumber)) return;
        const next = [...feedsRef.current, { ...feed, updatedAtMs: Date.now() }];
        feedsRef.current = next;
        setFeeds(next);
        enqueueSync("feeds", feedSyncRow(next[next.length - 1]), { dedupeKey: `feed-${feed.feedNumber}` });
        void flushSync();
      },
      renameFeed: (feedNumber, newName) => {
        const name = newName.trim();
        if (!name) return;
        if (!feedsRef.current.some((f) => f.feedNumber === feedNumber)) return;
        const next = feedsRef.current.map((f) =>
          f.feedNumber === feedNumber ? { ...f, feedName: name, updatedAtMs: Date.now() } : f
        );
        feedsRef.current = next;
        setFeeds(next);
        const feed = next.find((f) => f.feedNumber === feedNumber)!;
        enqueueSync("feeds", feedSyncRow(feed), { dedupeKey: `feed-${feedNumber}` });
        void flushSync();
      },
      removeFeed: (feedNumber) => {
        // Blocked while an OPEN order uses the feed: removing it would
        // leave the order's feed line pointing at a feed that no
        // longer exists on the list. Done orders and sales are fine —
        // they freeze their own names and prices, so removing the
        // list entry never rewrites history.
        const openUsers = ordersRef.current.filter(
          (o) => o.status !== "done" && o.lines.some((l) => l.feedNumber === feedNumber)
        );
        if (openUsers.length > 0) {
          return `Feed ${feedNumber} is on ${openUsers.length} open order${openUsers.length === 1 ? "" : "s"} — finish or remove those orders first.`;
        }
        if (!feedsRef.current.some((f) => f.feedNumber === feedNumber)) {
          return `Feed ${feedNumber} is not on the list.`;
        }
        const next = feedsRef.current.filter((f) => f.feedNumber !== feedNumber);
        feedsRef.current = next;
        setFeeds(next);
        // Tombstone + remote delete (§116): the pull must not re-adopt
        // a feed this device just removed.
        enqueueFeedDeleteSync(feedNumber);
        void flushSync();
        return null;
      },
      /** Back/Pi sync layer calls this when a weigh result arrives.
       * MATCHING RULE (Pass 51, §66 — Westin's decision): the capture
       * is attached to the ORDER itself, as capturedLines, so TV,
       * phone, Done totals, and the per-feed ledger all read the same
       * captured-vs-ordered decision through displayLines (lib/data.ts)
       * instead of each surface re-deriving it. The Pi only knows the
       * customer number, not an order id, so the match is: among the
       * customer's non-done orders (most recent first — addOrder
       * prepends), the first whose ordered lines contain at least one
       * of the captured feeds wins. That feed-overlap check is the
       * strengthening over plain most-recent: a customer with two open
       * orders (recent: Feed 7, older: Feed 8) whose Feed 8 is
       * weighed must land on the Feed 8 order, not the recent one.
       * If NO open order for the customer contains any captured feed
       * (a feed weighed that was never ordered — a substitution, or
       * an order taken by phone and never entered), the capture
       * attaches to NO order at all: the notification below is still
       * recorded, the front banner still rings it up, and no real
       * order gets a feed it never ordered on its ticket (GLM 5.3
       * dissent, adopted — the first version fell back to the most
       * recent order, which would have mis-priced a real order).
       * A second capture for the same order REPLACES its capturedLines
       * (a re-weigh corrects the last weigh; merging would
       * double-count the same feed). An empty capture attaches
       * nothing and leaves an existing capture in place. A capture
       * with no open order for the customer touches no order at all —
       * but the notification below is still recorded, so the weigh is
       * never lost. LIMIT, stated plainly:
       * when two open orders for one customer contain the SAME feed,
       * the most recent one wins and the older one can still be
       * mis-matched; the Pi carries no order id, so no rule in this
       * codebase can tell them apart. Ordered lines are NEVER
       * replaced, so the ordered qty survives the weigh-in (replacing
       * lines was a bug: it lost the ordered qty and overwrote every
       * order for the customer with the same captured lines). Read the
       * target from ordersRef, not the memo closure's `orders`: a
       * handler captured before a re-render would otherwise match
       * against stale orders and update the wrong one (caught by the
       * ord-16b test). */
      receiveWeighResult: (customerNumber, lines) => {
        // One stamp for the whole weigh (§116): the order upsert, its
        // capture rows, and the weigh-in event all carry it, so the
        // pull's last-writer-wins compares equal for this device's
        // own echo.
        const now = Date.now();
        const notificationId = crypto.randomUUID();
        const candidates = ordersRef.current.filter(
          (o) => o.customerNumber === customerNumber && o.status !== "done"
        );
        // Feed-overlap only — there is NO most-recent fallback (Pass 51,
        // §66, GLM 5.3 dissent adopted): if no open order for the
        // customer contains any captured feed, the capture attaches to
        // NO order. Attaching it to the most recent order anyway would
        // put a feed the customer never ordered onto a real order's
        // ticket and ring-up — a wrong dollar amount on a real order.
        // The capture is not lost: the notification below is still
        // recorded, the front banner still rings it up (the front is
        // where ring-up happens), and the Weigh-ins tab keeps the
        // record. The usual cause is an order taken verbally and never
        // entered, or a wrong customer number keyed at the scale.
        const target =
          candidates.find((o) =>
            o.lines.some((l) => lines.some((c) => c.feedNumber === l.feedNumber))
          );
        // Captured lines, priced at the order's own line price for
        // that feed (§37: a price edit never re-prices an existing
        // order or capture). A feed weighed that is not on the order
        // has no order-time price, so it takes the CURRENT list price
        // — the live store feeds, not a built-in list (Pass 54, §69:
        // feedPrice() used to read a static placeholder list, so a
        // capture arriving after a Settings edit baked the OLD price
        // into capturedLines while the banner priced the same weigh
        // at the new list — the ticket and the banner disagreed).
        // A new weigh prices at the list current when it arrives;
        // the baked price is then frozen, and the front reads it
        // back through priceForCapturedLine, so no later edit can
        // move it. The feedPrice() fallback (no list entry: $0.00)
        // is only the last resort.
        const capturedLines =
          target && lines.length > 0
            ? lines.map((c) => ({
                feedNumber: c.feedNumber,
                // Name from the live list, like the price below: the
                // static feedName() fallback ("Feed 7") is only for a
                // number with no list entry at all.
                feedName:
                  feedsRef.current.find((f) => f.feedNumber === c.feedNumber)?.feedName ??
                  feedName(c.feedNumber),
                qtyLb: c.netLb,
                pricePerLb:
                  target.lines.find((l) => l.feedNumber === c.feedNumber)?.pricePerLb ??
                  // Read the live list through feedsRef, not the memo
                  // closure's `feeds`: a handler captured before the
                  // edit would otherwise bake the pre-edit price
                  // (same stale-closure class as ordersRef, §69).
                  feedsRef.current.find((f) => f.feedNumber === c.feedNumber)?.pricePerLb ??
                  feedPrice(c.feedNumber),
              }))
            : undefined;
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
                ...(capturedLines ? { capturedLines } : {}),
                tareLb: lines.length > 0 ? lines[0].fullWeightLb - lines[0].netLb : o.tareLb,
                fullWeightLb: lines.length > 0 ? lines[lines.length - 1].fullWeightLb : o.fullWeightLb,
                netLb: lines.reduce((s, l) => s + l.netLb, 0),
                updatedAtMs: lines.length > 0 ? now : o.updatedAtMs,
              };
            })
          );
        }
        // Sync (§116): the weigh lands remotely as three things — the
        // order upsert (weighing + captured lines, via the lines
        // delete-then-reinsert), one capture row per feed (the Pi's
        // weigh record), and one weigh-in event (the notification the
        // other devices banner). A capture with no matching order
        // still syncs its captures + weigh-in with order_id null:
        // the weigh is never lost, it just attaches to no ticket.
        if (lines.length > 0) {
          const stamp = iso(now);
          if (target && capturedLines) {
            const updatedTarget: Order = {
              ...target,
              status: target.status === "incoming" ? "weighing" : target.status,
              capturedLines,
              tareLb: lines[0].fullWeightLb - lines[0].netLb,
              fullWeightLb: lines[lines.length - 1].fullWeightLb,
              netLb: lines.reduce((s, l) => s + l.netLb, 0),
              updatedAtMs: now,
            };
            enqueueOrderSync(updatedTarget, stamp);
          }
          for (const c of lines) {
            // §117: the capture carries its feed's name/price so the
            // feed upsert goes first (captures carry the feed FK).
            const weighFeed = feedsRef.current.find((f) => f.feedNumber === c.feedNumber);
            enqueueCaptureSync({
              id: crypto.randomUUID(),
              customerNumber,
              feedNumber: c.feedNumber,
              tareLb: c.fullWeightLb - c.netLb,
              fullWeightLb: c.fullWeightLb,
              netLb: c.netLb,
              orderLocalId: target ? target.id : null,
              createdAtMs: now,
              updatedAtIso: stamp,
              feedName: weighFeed?.feedName ?? feedName(c.feedNumber),
              pricePerLb: weighFeed?.pricePerLb ?? feedPrice(c.feedNumber),
            });
          }
          const pricedLines = (capturedLines ?? lines.map((c) => ({
            feedNumber: c.feedNumber,
            feedName:
              feedsRef.current.find((f) => f.feedNumber === c.feedNumber)?.feedName ??
              feedName(c.feedNumber),
            qtyLb: c.netLb,
            pricePerLb:
              feedsRef.current.find((f) => f.feedNumber === c.feedNumber)?.pricePerLb ??
              feedPrice(c.feedNumber),
          }))).map((l) => ({
            feedNumber: l.feedNumber,
            feedName: l.feedName,
            fullWeightLb: lines.find((c) => c.feedNumber === l.feedNumber)?.fullWeightLb ?? 0,
            netLb: l.qtyLb,
            pricePerLb: l.pricePerLb,
          }));
          enqueueWeighInSync({
            id: notificationId,
            customerNumber,
            orderLocalId: target ? target.id : null,
            receivedAtMs: now,
            tareLb: lines[0].fullWeightLb - lines[0].netLb,
            lines: pricedLines,
          });
          void flushSync();
        }
        const receivedAt = now;
        // Prune (today only, last 20) before appending so the list never
        // grows unbounded and a stale banner can never resurface.
        // The notification id is the weigh-in row's id (§116): the
        // same uuid syncs as weigh_ins.id, so the other devices adopt
        // this exact notification instead of minting a second one.
        setNotifications((prev) =>
          pruneNotifications([
            ...prev,
            { id: notificationId, customerNumber, lines, receivedAt },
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
      // Test mode (§114): load the three practice orders. Every write
      // goes through the same paths a real order takes — setOrders
      // plus upsertCustomer with orderDelta 1, the feed list via the
      // feeds ref — so a test order behaves exactly like a real one
      // once it is on the board (mark done rings it up, the TV
      // flashes it, the phone can mark it done). Test orders append
      // at the end, not the front: they arrive as the oldest on the
      // board, so 901 is NEXT UP and the board reads 901, 902, 903.
      loadTestOrders: () => {
        const now = Date.now();
        const existingIds = new Set(ordersRef.current.map((o) => o.id));
        const newOrders = buildTestOrders(now, feedsRef.current, existingIds);
        // §117: ALWAYS enqueue the test feeds (insert-only), even when
        // the local list is non-empty. A non-empty local list never
        // proved the feeds exist remotely: Westin's 2026-11-29 load had
        // a full local list, empty remote feeds, and the first line
        // upsert failed the feed FK and stranded the whole queue.
        // onConflict "ignore" means this can never re-price or rename
        // a real feed — an existing remote row is left untouched — and
        // it self-heals a first load whose feed entries were lost.
        enqueueFeedUpserts(TEST_FEED_VALUES);
        void flushSync();
        // Feeds: only when the list is empty. The numbers added are
        // tracked (testFeedNumbers) so clear can remove exactly them.
        const feedsToAdd = testFeedsToAdd(feedsRef.current);
        if (feedsToAdd.length > 0) {
          const next = [...feedsRef.current, ...feedsToAdd];
          feedsRef.current = next;
          setFeeds(next);
          const added = feedsToAdd.map((f) => f.feedNumber);
          const tracked = [...testFeedNumbersRef.current, ...added];
          testFeedNumbersRef.current = tracked;
          setTestFeedNumbers(tracked);
          for (const feed of feedsToAdd) {
            enqueueSync("feeds", feedSyncRow(feed), { dedupeKey: `feed-${feed.feedNumber}` });
          }
          void flushSync();
        }
        if (newOrders.length > 0) {
          // Stamp the orders themselves, not just the sync copy: a
          // pull after the load compares the local stamp, and an
          // unstamped test order would lose to its own remote row and
          // come back with the remote uuid as its local id.
          const stamped = newOrders.map((o) => ({ ...o, updatedAtMs: now }));
          const next = [...ordersRef.current, ...stamped];
          ordersRef.current = next;
          setOrders(next);
          for (const order of stamped) {
            // Test orders sync like real ones (§116): a signed-in
            // device loads them, the other devices see the TEST
            // tickets too, and clear removes them remotely as well.
            enqueueOrderSync(order, iso(now));
            // The already-weighed order (903) brings its capture:
            // one line, so the order's total full weight is that
            // line's full weight. A multi-line test capture could not
            // be reconstructed per line, so only the single-line case
            // syncs its capture rows.
            if (
              order.capturedLines &&
              order.capturedLines.length === 1 &&
              order.tareLb != null &&
              order.fullWeightLb != null
            ) {
              const line = order.capturedLines[0];
              enqueueCaptureSync({
                id: crypto.randomUUID(),
                customerNumber: order.customerNumber,
                feedNumber: line.feedNumber,
                tareLb: order.tareLb,
                fullWeightLb: order.fullWeightLb,
                netLb: line.qtyLb,
                orderLocalId: order.id,
                createdAtMs: now,
                updatedAtIso: iso(now),
                feedName: line.feedName,
                pricePerLb: line.pricePerLb,
              });
            }
            upsertCustomer({
              customerNumber: order.customerNumber,
              name: order.customerName,
              phone: order.customerPhone,
              address: order.customerAddress,
              orderDelta: 1,
            });
          }
          void flushSync();
          // The already-weighed order (903) brings its weigh
          // notification, so the front banner path is exercised. Only
          // when 903 itself is new: a second load adds no order and
          // must not duplicate the notification either.
          if (newOrders.some((o) => o.id === testOrderId(903))) {
            const note = buildTestNotification(now);
            const nextNotes = [...notificationsRef.current, note];
            notificationsRef.current = nextNotes;
            setNotifications(pruneNotifications(nextNotes));
          }
        }
        return newOrders.length === 0
          ? "Test orders are already loaded."
          : `${newOrders.length} test order${newOrders.length === 1 ? "" : "s"} loaded.`;
      },
      // Test mode (§114): remove ONLY test data, by id prefix — never
      // by customer number, never by name. A test customer survives
      // when a real order still belongs to them (e.g. a "Fill a test
      // order" form that was actually sent: a real order for customer
      // 901). A test feed survives when a remaining open order still
      // uses it. The sale for a test order marked done goes with the
      // order (sales are matched by orderId). lastDone pointing at a
      // test order is cleared so the Undo button never resurrects one.
      clearTestOrders: () => {
        // isTestOrder (not just the test- prefix): a test order
        // adopted from another device has a bare-uuid id, so the
        // prefix alone misses it — and a missed adopted order then
        // protects its customer AND shields its remote row from the
        // direct deletes via the keep-set, so the clear can never
        // empty the database (proven live, run 5).
        const removedTestOrders = ordersRef.current.filter((o) => isTestOrder(o));
        const hasTestOrders = removedTestOrders.length > 0;
        const hasTestScheduled = scheduledRef.current.some((s) => isTestOrderId(s.id));
        const hasTestSales = salesRef.current.some((s) =>
          removedTestOrders.some((o) => o.id === s.orderId)
        );
        const hasTestNotifications = notificationsRef.current.some(
          (n) => isTestNotificationId(n.id) || TEST_CUSTOMER_NUMBERS.includes(n.customerNumber as 901 | 902 | 903)
        );
        // Test feeds are 7/8/9 whether or not load tracked them:
        // Westin's list was non-empty when he loaded, so
        // testFeedsToAdd returned [] and nothing was tracked, yet
        // feeds 7/8/9 still went remote. The clear removes them by
        // number now, not by tracking.
        const hasTestFeeds =
          testFeedNumbersRef.current.length > 0 ||
          feedsRef.current.some((f) => TEST_FEED_NUMBERS.includes(f.feedNumber as 7 | 8 | 9));
        const hasTestCustomers = customersRef.current.some((c) =>
          TEST_CUSTOMER_NUMBERS.includes(c.customerNumber as 901 | 902 | 903)
        );
        if (!hasTestOrders && !hasTestScheduled && !hasTestSales && !hasTestNotifications && !hasTestFeeds && !hasTestCustomers) {
          return "No test orders to clear.";
        }
        // Sync (§116/§117.1): test orders go remotely too — order
        // deletes (tombstone + map drop inside enqueueOrderDelete), so
        // a pull cannot resurrect them on this device or re-adopt them
        // on another. Captures and weigh-ins for test customers ARE
        // deleted remotely too: Westin asked 2026-11-29 for EVERYTHING
        // test out of the database when he is done playing around,
        // reversing the old rule (a live weigh during practice used
        // to survive a clear). The direct deletes in
        // deleteTestRowsRemote do that work; the outbox deletes below
        // are the fallback if a direct delete fails.
        const removedTestOrderRemoteIds = new Set(
          removedTestOrders.map((o) => remoteIdFor(o.id)).filter((id): id is string => typeof id === "string")
        );
        // Collected as each section runs, for the purge + direct
        // deletes at the end of the clear.
        let removedTestSaleIds: string[] = [];
        let removedTestFeedNumbers: number[] = [];
        let removedTestWeighInIds: string[] = [];
        const remainingOrders = ordersRef.current.filter((o) => !isTestOrder(o));
        ordersRef.current = remainingOrders;
        setOrders(remainingOrders);
        for (const order of removedTestOrders) {
          enqueueOrderDelete(order.id);
        }
        if (hasTestScheduled) {
          const remainingScheduled = scheduledRef.current.filter((s) => !isTestOrderId(s.id));
          scheduledRef.current = remainingScheduled;
          setScheduled(remainingScheduled);
        }
        if (hasTestSales) {
          const removedTestSales = salesRef.current.filter((s) =>
            removedTestOrders.some((o) => o.id === s.orderId)
          );
          const remainingSales = salesRef.current.filter(
            (s) => !removedTestOrders.some((o) => o.id === s.orderId)
          );
          salesRef.current = remainingSales;
          setSales(remainingSales);
          removedTestSaleIds = removedTestSales.map((s) => s.id);
          for (const sale of removedTestSales) {
            recordTombstone("sales", sale.id);
            enqueueSync("sales", { id: sale.id }, { op: "delete", deleteKey: { column: "id", value: sale.id } });
          }
        }
        // Test customers go only when no remaining order — real or
        // test — belongs to them. A customer record with no orders
        // left is test residue; one with a real order is a real
        // customer who happens to share the number.
        const remainingCustomers = customersRef.current.filter(
          (c) =>
            !TEST_CUSTOMER_NUMBERS.includes(c.customerNumber as 901 | 902 | 903) ||
            remainingOrders.some((o) => o.customerNumber === c.customerNumber)
        );
        const removedTestCustomers = customersRef.current.filter(
          (c) =>
            TEST_CUSTOMER_NUMBERS.includes(c.customerNumber as 901 | 902 | 903) &&
            !remainingOrders.some((o) => o.customerNumber === c.customerNumber)
        );
        const removedTestCustomerNumbers = removedTestCustomers.map((c) => c.customerNumber);
        for (const customer of removedTestCustomers) {
          recordTombstone("customers", String(customer.customerNumber));
          enqueueSync(
            "customers",
            {},
            { op: "delete", deleteKey: { column: "customer_number", value: customer.customerNumber } }
          );
          // Captures and weigh-ins for a removed test customer go
          // through the outbox too, not just the direct deletes:
          // the direct deletes are fire-and-forget and a reload or
          // navigation can cut them short mid-flight (proven live:
          // the test's post-clear reload aborted them and the
          // captures survived, because nothing else deletes them).
          // These deletes are the fallback that survives the reload.
          // Weigh-in lines cascade from their weigh-in, and captures
          // have no dependents, so no further deletes are needed.
          enqueueSync(
            "captures",
            {},
            { op: "delete", deleteKey: { column: "customer_number", value: customer.customerNumber } }
          );
          enqueueSync(
            "weigh_ins",
            {},
            { op: "delete", deleteKey: { column: "customer_number", value: customer.customerNumber } }
          );
        }
        customersRef.current = remainingCustomers;
        setCustomers(remainingCustomers);
        if (hasTestNotifications) {
          // Weigh-in notifications for test customers go too (Westin
          // 2026-11-29 reversal): a live weigh during practice is
          // test data now, not a record to keep. Scoped to customers
          // the clear actually removes: a real order sharing customer
          // 901 keeps its weigh notification, same guard as the
          // customer row itself.
          const removedNotes = notificationsRef.current.filter(
            (n) =>
              isTestNotificationId(n.id) ||
              removedTestCustomerNumbers.includes(n.customerNumber)
          );
          removedTestWeighInIds = removedNotes.map((n) => n.id);
          const remainingNotes = notificationsRef.current.filter(
            (n) =>
              !isTestNotificationId(n.id) &&
              !removedTestCustomerNumbers.includes(n.customerNumber)
          );
          notificationsRef.current = remainingNotes;
          setNotifications(remainingNotes);
        }
        // Test feeds 7/8/9 go whether load tracked them or not (see
        // the gate above). A feed stays only when a remaining order
        // uses it — ANY status, not just open: a feed delete fails
        // the FK while any order line references it, done or not. A
        // feed still in use stays on the list AND stays tracked, so a
        // later clear (once the order is gone) still removes it.
        {
          const candidates = [...new Set([...testFeedNumbersRef.current, ...TEST_FEED_NUMBERS])];
          const stillTracked: number[] = [];
          let nextFeeds = feedsRef.current;
          for (const feedNumber of candidates) {
            const inUse = remainingOrders.some((o) =>
              o.lines.some((l) => l.feedNumber === feedNumber)
            );
            if (inUse) {
              if (testFeedNumbersRef.current.includes(feedNumber)) stillTracked.push(feedNumber);
              continue;
            }
            nextFeeds = nextFeeds.filter((f) => f.feedNumber !== feedNumber);
            removedTestFeedNumbers.push(feedNumber);
            enqueueSync(
              "feeds",
              { feed_number: feedNumber },
              { op: "delete", deleteKey: { column: "feed_number", value: feedNumber } }
            );
          }
          feedsRef.current = nextFeeds;
          setFeeds(nextFeeds);
          testFeedNumbersRef.current = stillTracked;
          setTestFeedNumbers(stillTracked);
          void flushSync();
        }
        if (lastDoneRef.current && isTestOrder(lastDoneRef.current)) {
          lastDoneRef.current = null;
          lastDoneStatusRef.current = null;
          setLastDone(null);
          setLastDoneStatus(null);
        }
        // §117.1: purge the queued UPSERTS for test data before the
        // direct deletes land. A stale upsert left in the queue would
        // re-create a row the clear just deleted (customer and feed
        // upserts have no FK to stop them), and a poisoned head that
        // IS a test upsert would keep blocking the queue after the
        // clear. The enqueued deletes above stay: they are the
        // fallback that re-deletes if a direct delete failed.
        purgeTestOutboxEntries({
          testOrderRemoteIds: removedTestOrderRemoteIds,
          testCustomerNumbers: removedTestCustomerNumbers,
          removedFeedNumbers: removedTestFeedNumbers,
          testSaleIds: new Set(removedTestSaleIds),
          testWeighInIds: new Set(removedTestWeighInIds),
        });
        // §117.1: the remote half of the clear goes DIRECT, not
        // through the outbox — a poisoned head cannot strand it.
        // Fire-and-forget: the button already returned by the time
        // this resolves, and the enqueued deletes above are the
        // fallback. A failure is logged, never thrown, and never
        // blocks the local clear.
        const clearClient = getSupabaseClient();
        if (clearClient) {
          const keepOrderRemoteIds = remainingOrders
            .map((o) => remoteIdFor(o.id))
            .filter((id): id is string => typeof id === "string");
          void deleteTestRowsRemote(clearClient, {
            testOrderRemoteIds: [...removedTestOrderRemoteIds],
            keepOrderRemoteIds,
            removeCustomerNumbers: removedTestCustomerNumbers,
            removeFeedNumbers: removedTestFeedNumbers,
          }).then((result) => {
            // Always logged, not just on error: a hung or silently
            // empty remote clear is otherwise invisible (the local
            // clear reports success either way).
            console.log("clearTestOrders: remote clear deleted", result.deleted, "errors", result.errors);
            if (result.errors.length > 0) {
              console.warn("clearTestOrders: remote clear had errors", result.errors, result.deleted);
            }
          });
        } else {
          // Captures and weigh-ins have no outbox fallback (only the
          // direct deletes remove them), so a missing client here
          // means they survive the clear — say so loudly.
          console.warn("clearTestOrders: no Supabase client, remote clear skipped (captures and weigh-ins will survive)");
        }
        // One flush for all the deletes above (orders, sales,
        // customers, feeds) — the feeds block flushes too when it
        // runs, which is harmless.
        void flushSync();
        return "Test orders cleared.";
      },
    }),
    [orders, scheduled, settings, hydrated, authStatus, authEmail, signIn, signOut, feeds, customers, sales, lastDone, lastDoneStatus, notifications, lastWeighInsReadAt, roleNotice, setRoleNotice, upsertCustomer, recordSale, removeSaleForOrder, peekNextCustomerNumber, assignCustomerNumber]
  );

  useEffect(() => {
    lastDoneRef.current = lastDone;
    lastDoneStatusRef.current = lastDoneStatus;
  }, [lastDone, lastDoneStatus]);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    feedsRef.current = feeds;
  }, [feeds]);

  useEffect(() => {
    customersRef.current = customers;
  }, [customers]);

  useEffect(() => {
    salesRef.current = sales;
  }, [sales]);

  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);

  useEffect(() => {
    scheduledRef.current = scheduled;
  }, [scheduled]);

  useEffect(() => {
    testFeedNumbersRef.current = testFeedNumbers;
  }, [testFeedNumbers]);

  useEffect(() => {
    customerNumberSequenceRef.current = customerNumberSequence;
  }, [customerNumberSequence]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
