"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Truck, Undo2, Trash2, X } from "lucide-react";
import { useStore } from "../lib/store";
import { playChime, stopChime, unlockChime } from "../lib/chime";
import { EASE_BRAND, bannerEnter, cardEnter, fadeSlide } from "../lib/motion";
import { TabPill } from "./SlidingPill";
import { Order, money, feedName, feedPrice, boardStatus, displayLines, localDay, salesByDay, salesByFeed } from "../lib/data";
import { isTestOrderId } from "../lib/testMode";
import { TestBadge } from "./TestBadge";
import VoiceEntry from "./VoiceEntry";
import SettingsPanel from "./SettingsPanel";
import OnlineStatus from "./OnlineStatus";

/* Front counter — rebuilt from Sketch A (DESIGN.md §13.3), Westin 22:55 MST.
 * Counter with a right rail: voice first, typed form under it, totals and
 * next-up in the rail where the eye lands after typing. The old front was a
 * single stacked admin form — that is the vibe-coded look.
 * Adopted skills (DESIGN.md §14): no left color border anywhere (status is
 * words, tags, and whole-panel background — no left or top borders
 * anywhere (Westin 23:20 MST: the top border is the same AI tell as the
 * left border was); no raw hex in
 * components (every colour is a var(--color-*) token); totals live outside
 * the form card (no card-in-card); the maroon totals panel collapses to a
 * compact hint when nothing is typed yet (no big empty red slab). */
export default function FrontApp() {
  const store = useStore();
  const [activeSection, setActiveSection] = useState<"orders" | "scheduled" | "settings" | "weighins">("orders");
  // Opening the Weigh-ins tab is the only thing that clears the unread
  // badge. Dismissing a banner does not call this.
  // Pass 25 (§40): same shared-scroll fix as the phone — one window scroll
  // across sections. A section switch used to keep the old offset, so
  // leaving a scrolled Weigh-ins list for New order landed mid-form. Each
  // section remembers its offset; a section never visited yet opens at top.
  const sectionScrollPos = useRef({ orders: 0, scheduled: 0, settings: 0, weighins: 0 });
  // §113: the sliding tab pill is positioned from the active button's
  // measured box relative to this nav (see SlidingPill.tsx).
  const navRef = useRef<HTMLElement>(null);
  const setSection = (section: "orders" | "scheduled" | "settings" | "weighins") => {
    if (section === "weighins") store.markWeighInsRead();
    sectionScrollPos.current[activeSection] = window.scrollY;
    setActiveSection(section);
  };
  useEffect(() => {
    const y = sectionScrollPos.current[activeSection];
    if (window.scrollY !== y) window.scrollTo(0, y);
  }, [activeSection]);
  const searchParams = useSearchParams();
  // Header clock ticks; the old render-time new Date() froze at load time.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 20000);
    return () => clearInterval(t);
  }, []);

  // Deep link: ?section=scheduled|settings|orders (kiosk links, screenshots).
  // ?section=weigh is gone — the front cannot weigh.
  useEffect(() => {
    const s = searchParams.get("section");
    if (s === "orders" || s === "scheduled" || s === "settings" || s === "weighins") {
      // A deep link to Weigh-ins counts as opening the tab: clears the badge.
      setSection(s as "orders" | "scheduled" | "settings" | "weighins");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // §115: the form carries NO typed customer number. Numbers are
  // auto-assigned at Send time (store.assignCustomerNumber); the
  // only number the form ever holds is an explicit override for a
  // test fill (901) or a weigh capture addressing an existing
  // customer — null means "assign the next number at Send".
  const [form, setForm] = useState({ customerNumberOverride: null as number | null, customerName: "", customerPhone: "", customerAddress: "", delivery: false as boolean, lines: [{ feed: "", qty: "" }] });
  // Pass 30 (§45): a half-filled feed line used to send anyway — a feed
  // with no weight sent "Feed 7 0 lbs", a weight with no feed was
  // silently dropped, a negative weight sent "-50 lbs", and a line
  // with no feed at all sent an order with no lines ("Order sent —
  // Customer 42: ."), all with the green success message. A line that
  // is entirely blank is ignored (it is the "add another" affordance);
  // a half-filled line is an error that names its line.
  const [lineError, setLineError] = useState<string | null>(null);
  const [sentCard, setSentCard] = useState<string | null>(null);

  const priceForFeed = (feedNumber: number): number => {
    const stored = store.feeds.find((f) => f.feedNumber === feedNumber);
    return stored ? stored.pricePerLb : feedPrice(feedNumber);
  };

  // Display name for a feed number: the store's Settings list first,
  // the honest generic name ("Feed 7") when the number is not on the
  // list. lib/data.ts feedName() no longer knows any names — the list
  // is the only source of real names.
  const feedLabel = (feedNumber: number): string => {
    const stored = store.feeds.find((f) => f.feedNumber === feedNumber);
    return stored ? stored.feedName : feedName(feedNumber);
  };

  // Price at order time for a captured line (Pass 37, §52): a feed price
  // edited in Settings prices NEW orders only — the panel says so, and
  // the Pass 27 test locks it — so a weigh-in ring-up must use the
  // matching order line's own pricePerLb. The banner, rail panel, and
  // Weigh-ins tab all priced captures at the LIVE price, so editing
  // a feed price re-priced an already-weighed order to a new total
  // (and higher still once the "1." keystroke bug had stored a feed
  // at a whole-dollar price) while the phone Past ledger — which
  // uses the order lines — still said the old total. Two dollars for one
  // order, and the counter would have rung up the wrong one. Falls back
  // to the live price when no matching order exists on the board.
  // Pass 53 (§68): the order lookup is FEED-AWARE. It used to take the
  // first order for the customer, so with two open orders for one
  // customer (the §66.2/§67.3 family) a weigh for one feed read the
  // order for another feed, found no line for the weighed feed, and
  // fell back to the live price — wrong whenever the order's price
  // was edited — and the Weigh-ins card lost its "ordered … · short …"
  // annotation for the same reason (probe53-b: the weighed feed
  // showed no "ordered … · short …" annotation at all). Feed overlap first (same principle as the
  // receiveWeighResult match, §66.2), then the first open order, then
  // any order for the customer. A multi-feed notification can span two
  // orders, so the lookup is per feed, not per notification.
  // Pass 54 (§69): the order lookup is CAPTURE-AWARE as well as
  // feed-aware. It used to match on ordered lines only, so a MIXED
  // capture — one ordered feed plus a foreign feed the customer never
  // ordered, attached to the order by receiveWeighResult — read the
  // foreign feed at the LIVE list price on the banner, strip, and
  // cards, while the ticket, the phone, and Done priced the same
  // weigh at the price baked into capturedLines. A 0.28 → 0.50 edit
  // re-priced a weighed order on the front (the strip read the new
  // total)
  // while the phone
  // still said the old total — two dollars for one weigh, an
  // overcharge on the ring-up surface (probe54-B). The match now
  // also finds the order actually CARRYING the capture, and the
  // price reads the captured price first: it is the price the
  // ticket, the phone, and Done already use, so the front cannot
  // disagree with them. For an ordered feed the captured price IS
  // the order-line price by construction (receiveWeighResult bakes
  // it from the order), so nothing changes there; for a foreign
  // feed the baked price is the only recorded price. The ordered-qty
  // annotation below still reads the ordered lines only — a feed
  // the order never ordered has no ordered qty to show.
  const orderForCapturedLine = (customerNumber: number, feedNumber: number) => {
    const hasFeed = (o: Order) =>
      o.lines.some((l) => l.feedNumber === feedNumber) ||
      o.capturedLines?.some((l) => l.feedNumber === feedNumber);
    const open = store.orders.filter((o) => o.customerNumber === customerNumber && o.status !== "done");
    return (
      open.find(hasFeed) ??
      open[0] ??
      store.orders.filter((o) => o.customerNumber === customerNumber).find(hasFeed) ??
      store.orders.find((o) => o.customerNumber === customerNumber)
    );
  };
  const priceForCapturedLine = (customerNumber: number, feedNumber: number): number => {
    const order = orderForCapturedLine(customerNumber, feedNumber);
    // Captured price first (Pass 54, §69): the ticket, phone, and
    // Done all price through displayLines, i.e. the baked captured
    // price — the front surfaces must read the same number, never a
    // re-derived one. Falls back to the order-line price, then the
    // live list price when no order carries the feed at all (a
    // foreign-feed capture with no attach: a new weigh, so the
    // current list is the only honest source).
    return (
      order?.capturedLines?.find((l) => l.feedNumber === feedNumber)?.pricePerLb ??
      order?.lines.find((l) => l.feedNumber === feedNumber)?.pricePerLb ??
      priceForFeed(feedNumber)
    );
  };

  const addLine = () => setForm((prev) => ({ ...prev, lines: [...prev.lines, { feed: "", qty: "" }] }));
  const removeLine = (index: number) => setForm((prev) => ({ ...prev, lines: prev.lines.filter((_, i) => i !== index) }));

  const handleSendOrder = () => {
    // Pass 30 (§45): validate the lines before anything sends. A line
    // is complete only when it has a feed AND a weight over 0 lbs.
    // Untouched lines are ignored; the first half-filled line stops
    // the send with an error that names it, so the clerk fixes the
    // line instead of the board getting a 0-lb, negative, or missing
    // line. An order with no complete line does not send at all.
    // The customer number is assigned AFTER this validation (§115):
    // a refused send must never burn a number.
    for (let i = 0; i < form.lines.length; i++) {
      const line = form.lines[i];
      const qty = parseFloat(line.qty);
      const qtyTyped = !Number.isNaN(qty);
      if (line.feed !== "") {
        if (!qtyTyped || qty <= 0) {
          setLineError(`Line ${i + 1}: ${feedLabel(parseInt(line.feed, 10))} needs a weight over 0 lbs.`);
          return;
        }
        // No price set for this feed (a voice-filled number with no
        // Settings list entry): the order cannot ring up, so it
        // cannot send. The clerk sets the price in Settings first —
        // a $0.00 ring-up must never reach the board.
        if (priceForFeed(parseInt(line.feed, 10)) <= 0) {
          setLineError(`Line ${i + 1}: ${feedLabel(parseInt(line.feed, 10))} has no price yet — set it in Settings.`);
          return;
        }
      } else if (qtyTyped) {
        if (qty > 0) {
          setLineError(`Line ${i + 1}: pick a feed for the ${qty} lbs.`);
        } else {
          setLineError(`Line ${i + 1}: pick a feed, and enter a weight over 0 lbs.`);
        }
        return;
      }
    }
    const complete = form.lines.filter((line) => line.feed !== "" && (parseFloat(line.qty) || 0) > 0);
    if (complete.length === 0) {
      setLineError("Add at least one feed with a weight.");
      return;
    }
    setLineError(null);
    const lines = complete
      .map((line) => {
        const feedNumber = parseInt(line.feed, 10);
        return { feedNumber, feedName: feedLabel(feedNumber), qtyLb: parseFloat(line.qty) || 0, pricePerLb: priceForFeed(feedNumber) };
      });
    // §115: the number is assigned HERE, at Send time, after the
    // order validated — never at form render, never typed. An
    // explicit override (test fill 901, weigh capture) keeps its
    // number; anything else takes the next number of the day.
    const customerNumber = form.customerNumberOverride ?? store.assignCustomerNumber();
    const order: Order = {
      id: crypto.randomUUID(),
      customerNumber,
      customerName: form.customerName || `Customer ${customerNumber}`,
      // Optional contact (§112): stored on the order, then on the
      // customer record and the sale when the order is rung up.
      // Blank stays blank — never an invented phone or address.
      customerPhone: form.customerPhone.trim() || undefined,
      customerAddress: form.customerAddress.trim() || undefined,
      status: "incoming",
      ageMin: 0,
      acknowledged: true,
      lines,
      delivery: form.delivery,
      scheduled: false,
    };
    store.addOrder(order);
    // Per-feed only (§26): never sum pounds across feeds for the
    // front. The sent card lists every feed with its own pounds.
    setSentCard(`Order sent — Customer ${customerNumber}: ${lines.map((l) => `${l.feedName} ${l.qtyLb} lbs`).join(", ")}.`);
    setFillNote(null);
    setForm({ customerNumberOverride: null, customerName: "", customerPhone: "", customerAddress: "", delivery: false, lines: [{ feed: "", qty: "" }] });
  };

  // Fill a test order (§114): practice the voice path without talking.
  // Fills the form ONLY — it never sends. Customer 901, TEST - Patel,
  // phone 555-0101, one line Feed 7 at 130 lbs, but only when Feed 7
  // is on the Settings list: a feed the store never added is left
  // blank for the clerk to pick, never invented. The note reuses the
  // sent-card slot, like the voice draft does.
  const [fillNote, setFillNote] = useState<string | null>(null);
  const handleFillTestOrder = () => {
    const hasFeed7 = store.feeds.some((f) => f.feedNumber === 7);
    setForm((prev) => ({
      ...prev,
      customerNumberOverride: 901,
      customerName: "TEST - Patel",
      customerPhone: "555-0101",
      lines: hasFeed7 ? [{ feed: "7", qty: "130" }] : prev.lines,
    }));
    setLineError(null);
    setFillNote("Test order filled in. Check the fields, then press Send order.");
  };

  // §115: a voice draft fills the form, but the number it carries
  // means two different things. With an action (tare/full) it is a
  // weigh capture addressing an EXISTING customer, so the spoken
  // number stays, exactly as before. Without an action it is an
  // order, and the spoken number is ignored for numbering: the
  // override is cleared and Send auto-assigns the next number of
  // the day. (§115.8: this panel never asks an order for its
  // customer at all — the parser still asks "Which customer?" for
  // captures, because the Telegram bot's weigh flow depends on it.)
  const handleVoiceReady = (draft: { customerNumber: number; feedNumber?: number; quantityLb?: number; delivery: boolean; action?: "tare" | "full" }) => {
    setForm((prev) => ({
      ...prev,
      customerNumberOverride: draft.action ? draft.customerNumber : null,
      lines: draft.feedNumber !== undefined
        ? [{ feed: String(draft.feedNumber), qty: draft.quantityLb !== undefined ? String(draft.quantityLb) : "" }]
        : prev.lines,
      delivery: draft.delivery,
    }));
    const filledMsg = "Filled in from what you said — check it, then send it.";
    setSentCard(filledMsg);
    // §115.8: the 4s clear used to wipe whatever the card showed — so
    // a clerk who filled from voice and hit Send inside 4 seconds saw
    // the "Order sent" confirmation vanish. Only clear when the card
    // still says what this fill wrote.
    setTimeout(() => setSentCard((cur) => (cur === filledMsg ? null : cur)), 4000);
  };

  const moveScheduled = (id: string) => store.moveScheduledToBoard(id);
  const startCancel = (index: number) => setConfirmCancel(index);
  const [confirmCancel, setConfirmCancel] = useState<number | null>(null);
  const doCancel = () => {
    if (confirmCancel === null) return;
    const scheduled = store.scheduled;
    store.cancelScheduled(scheduled[confirmCancel].id);
    setConfirmCancel(null);
  };

  const dismissNotification = (id: string) => {
    // Dismissing (Got it) silences the chime explicitly; the pointerdown
    // listener would also stop it, but do not rely on that.
    stopChime();
    store.dismissNotification(id);
  };

  const orderForNotification = (customerNumber: number) => store.orders.find((o) => o.customerNumber === customerNumber);

  const notificationName = (customerNumber: number): string => {
    const order = orderForNotification(customerNumber);
    const name = order?.customerName;
    if (name && name !== `Customer ${customerNumber}`) {
      return `${name} #${customerNumber}`;
    }
    return `Customer ${customerNumber}`;
  };

  // Weigh arrival chime: a notification id that was not there on the
  // previous render. First mount is skipped by seeding the ref with the
  // current ids. The flash/banner is the signal that always works; the
  // chime never the only one (audio needs one tap to unlock).
  // Hydration guard (same race as TvBoard): persisted notifications
  // arriving from localStorage must be seeded, never chimed.
  const prevNotificationIdsRef = useRef<string[]>(store.notifications.map((n) => n.id));
  const hydratedSeenRef = useRef(false);
  // Pass 35 (§50): which notifications arrived LIVE, so only they get
  // the gold arrival pulse. The pulse used to live on .weigh-arrive
  // itself, so it ran on every mount — including banners restored from
  // localStorage on load, where it falsely said "just landed", and on
  // every tab switch that remounted an old banner. The chime already
  // refused to fire on load; the pulse told the opposite story about
  // the same event. Same shape as the TV's flashIds (per-id timers,
  // 3s = the animation length): after 3s the id leaves the set, so a
  // later remount never re-pulses. A weigh-in that lands while the
  // Weigh-ins tab is open pulses nowhere — the card at the top of the
  // list the clerk is already reading is the signal there (Pass 31).
  const [liveWeighIds, setLiveWeighIds] = useState<ReadonlySet<string>>(new Set());
  // §113: one render gate for the banner entrance. The arrival
  // animation must play only for a weigh-in that lands LIVE, never
  // for a banner restored from localStorage on load (the Pass 35
  // pulse rule, same shape). The entrance is decided at render time
  // from prevNotificationIdsRef — but on the hydration render that
  // ref is still empty, so restored banners would animate. The stack
  // waits until this flag flips, which happens in the same effect
  // run that seeds the ref with the restored ids — so by the first
  // render that shows restored banners, the ref already holds them
  // and their entrance is initial={false}.
  const [hydratedOnce, setHydratedOnce] = useState(false);
  const weighPulseTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const prev = prevNotificationIdsRef.current;
    const current = store.notifications.map((n) => n.id);
    if (!store.hydrated) {
      prevNotificationIdsRef.current = current;
      return;
    }
    if (!hydratedSeenRef.current) {
      hydratedSeenRef.current = true;
      prevNotificationIdsRef.current = current;
      setHydratedOnce(true);
      return;
    }
    const arrived = current.filter((id) => !prev.includes(id));
    if (arrived.length > 0) {
      playChime(store.settings.soundOn);
      setLiveWeighIds((old) => new Set([...old, ...arrived]));
      arrived.forEach((id) => {
        const old = weighPulseTimersRef.current.get(id);
        if (old) clearTimeout(old);
        weighPulseTimersRef.current.set(
          id,
          setTimeout(() => {
            weighPulseTimersRef.current.delete(id);
            setLiveWeighIds((prevSet) => {
              const next = new Set(prevSet);
              next.delete(id);
              return next;
            });
          }, 3000)
        );
      });
    }
    prevNotificationIdsRef.current = current;
  }, [store.notifications, store.settings.soundOn, store.hydrated]);

  // Stop any ringing chime if the front unmounts (role switch).
  useEffect(
    () => () => {
      stopChime();
      weighPulseTimersRef.current.forEach((t) => clearTimeout(t));
      weighPulseTimersRef.current.clear();
    },
    []
  );

  // Banner shows only notifications not dismissed yet. Dismissed records
  // stay in store.notifications (unread badge + Weigh-ins tab) — the
  // banner is the only surface that hides them.
  const visibleNotifications = store.notifications.filter((n) => !n.dismissed);

  // Pass 17 (§32): the two visible banners are the two most recent,
  // newest first. slice(-2) in arrival order put the just-chimed
  // weigh-in at the bottom, under an older one — the clerk reads the
  // wrong customer first. The store keeps notifications oldest-first
  // (prune sorts by receivedAt, receiveWeighResult appends), so the
  // last two reversed are the newest two, newest first. The rail
  // panel below renders the same list.
  const latestNotifications = [...visibleNotifications].slice(-2).reverse();

  // Totals for the right rail. Pounds are live as you type; the dollar
  // figure only appears once every line has a feed AND a weight, so a
  // half-typed order never reads as a quote over the counter.
  const completeLines = form.lines.filter((l) => l.feed !== "" && (parseFloat(l.qty) || 0) > 0);
  const allComplete = completeLines.length === form.lines.length && form.lines.length > 0;
  // A complete line with no price is not a quote: the total stays a
  // dash until every line has a real price (see the Send guard above).
  const allPriced = completeLines.every((l) => priceForFeed(parseInt(l.feed, 10)) > 0);
  const formTotalCost = completeLines.reduce((sum, l) => sum + (parseFloat(l.qty) || 0) * priceForFeed(parseInt(l.feed, 10)), 0);
  const formHasAnything = form.lines.some((l) => l.feed !== "" || (parseFloat(l.qty) || 0) > 0);

  // On the board, for the right rail: the top 3 open orders, oldest
  // first, each with its own status word. No single "current order":
  // several workers pull several orders at once (DESIGN.md §21.2).
  const boardTop = store.orders
    .filter((o) => o.status === "incoming" || o.status === "weighing" || o.status === "ready")
    .sort((a, b) => b.ageMin - a.ageMin)
    .slice(0, 3);

  return (
    <div
      className="min-h-screen bg-paper text-ink font-sans antialiased"
      onPointerDown={unlockChime}
      onKeyDown={unlockChime}
    >
      <header className="front-header" style={{ padding: "8px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", flexWrap: "wrap", background: "var(--color-paper)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <img src="/brand-logo.png" alt="West Slope Farm & Ranch" style={{ height: 44, width: "auto", display: "block" }} />
          <span className="tag" style={{ background: "var(--color-maroon)", color: "var(--color-white)", fontSize: "13px", padding: "4px 12px", whiteSpace: "nowrap" }}>FRONT COUNTER</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <OnlineStatus now={now} dotSize={14} fontSize={16} />
          <div className="font-label tnum text-[16px]" style={{ whiteSpace: "nowrap" }}>
            {now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
        {store.lastDone && (
          <button
            className="btn btn-ghost"
            style={{ color: "var(--color-ink)", border: "2px solid var(--color-line)", height: 48, borderRadius: 8 }}
            onClick={() => store.undoLastDone()}
          >
            <Undo2 size={16} strokeWidth={2} /> Undo last done
          </button>
        )}
      </header>

      {/* Incoming weigh notification, rebuilt DESIGN.md §21.3: BIG and
          BOLD weight + customer at a glance. One hero numeral (56px),
          one owner (28px), one price (28px bold). Per-feed lines stay
          small — they are the receipt, not the glance. Solid maroon
          panel: the banner is the one thing that must shout. */}
      {/* Pass 18 (§33): the banner wrapper used to be position:sticky,
          top 0 — with two banners up it pinned 517px of maroon over a
          820px viewport while the clerk scrolled the new-order form to
          Send order, so the form was worked in a ~300px slot at the
          bottom and the voice panel slid under the banners (measured
          in the real browser, Send order at 1221px, scroll 1417px).
          Same mistake the phone already learned: its bottom note is
          static because a sticky bar covered the last card. The
          banner's job is the instant of arrival — chime + first thing
          on screen — and the signal survives without it: the rail
          "Weigh-in ready" panel and the Weigh-ins tab badge both
          carry the weigh-in once the banner scrolls away. Banners are
          not sticky; they sit at the top of the page and scroll off
          like any announcement. GLM 5.3 picked this over collapsing
          the stack to a slim strip (a strip still taxes height and
          adds a scroll-state transition to get wrong). */}
      {/* Pass 31 (§46): the stack hides on the Weigh-ins tab. The tab
          IS the destination the banners point at — opening it clears
          the unread badge — and with the stack up, the two banners
          duplicated the top two cards of the list below (same customer,
          same weights, same dollars, twice on one screen), while the
          "+N more weigh-ins — see them on the Weigh-ins tab" line
          pointed at the tab already open. The stack still shows on
          New order, Scheduled, and Settings, where it is the only
          place the weigh-in is named. A weigh-in that arrives while
          the tab is open needs no banner: its card appears at the top
          of the list the clerk is already reading. */}
      {visibleNotifications.length > 0 && activeSection !== "weighins" && hydratedOnce && (
        <div aria-live="polite" role="status" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {/* §113: enter-only, no AnimatePresence on this stack — on
              purpose. AnimatePresence keeps a leaving banner mounted
              until its exit animation completes, but under vitest the
              frame loop is dead: motion-dom captures the real
              requestAnimationFrame at import time, the test files
              install fake timers after that, so no Motion frame ever
              runs and an exiting banner would linger in the DOM
              forever — the Pass 33 count test proved it (3 banners
              with 2 in the window, all stuck at opacity 0). The
              arrival animation is the requirement here and it is
              kept; a dismiss unmounts instantly, as before §113.
              The user-action exits that DO use AnimatePresence (TV
              ticket marked done, phone card, weigh card, feed row)
              are verified in a real browser by Playwright, where the
              frame loop runs. */}
          {latestNotifications.map((n) => {
            const ringUp = n.lines.reduce((sum, line) => sum + line.netLb * priceForCapturedLine(n.customerNumber, line.feedNumber), 0);
            const receivedTime = new Date(n.receivedAt ?? 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            // §113: the entrance plays only for a banner that arrived
            // live after hydration — prevNotificationIdsRef holds
            // every id seen on an earlier render, so a restored banner
            // (or one remounted by a tab switch) enters with
            // initial={false} and never re-announces itself. A live
            // arrival is absent from the ref on its first render, so
            // it slides in. Dismiss plays the exit either way: it is
            // a user action, and the exit is its feedback.
            return (
              <motion.div key={n.id} {...bannerEnter} initial={prevNotificationIdsRef.current.includes(n.id) ? false : bannerEnter.initial} className={`weigh-arrive${liveWeighIds.has(n.id) ? " weigh-pulse-live" : ""}`} role="status" style={{ padding: "20px 24px", background: "var(--color-maroon)", boxShadow: "0 10px 25px rgba(0,0,0,0.20)", margin: "12px 16px 0 16px", borderRadius: 10, color: "var(--color-white)" }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <span className="tag" style={{ background: "var(--color-white)", color: "var(--color-maroon)" }}>WEIGH-IN READY</span>
                      <span style={{ fontSize: 13, color: "var(--color-brass-text)" }}>{receivedTime}</span>
                    </div>
                    <div className="tnum" style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.15, marginTop: 8 }}>
                      {notificationName(n.customerNumber)}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    aria-label="Dismiss notification"
                    onClick={() => dismissNotification(n.id)}
                    style={{ padding: 4, color: "var(--color-white)" }}
                  >
                    <X size={20} strokeWidth={2} />
                  </button>
                </div>
                {/* Defect 4 + §26: two zones, no summed hero weight.
                    Left: per-feed weights, big and bold at a glance —
                    each feed on its own line with its own pounds (40px
                    Slab) and its own dollars, because every feed is a
                    different price and pounds across feeds can never be
                    added up. Right: ring-up total dollars only.
                    Pass 14 (§29, supersedes the Pass 12 centering):
                    centering the weights in their own flex:1 zone
                    still left ~400px of dead maroon between the
                    weights and the ring-up — one-sided dead space
                    reads as a layout accident, and the total floats
                    unowned. The weights and the ring-up are now one
                    centered group with a fixed gap, so the leftover
                    maroon is symmetric outer margin, not a void
                    between two content blocks. */}
                <div data-testid="weigh-row" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 96, marginTop: 4, flexWrap: "wrap" }}>
                  <div data-testid="weigh-per-feed" style={{ minWidth: 240, display: "flex", flexDirection: "column", alignItems: "center" }}>
                    <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--color-brass-text)", marginBottom: 6 }}>Net weight — per feed</div>
                    {n.lines.map((line) => (
                      <div key={`${n.id}-${line.feedNumber}`} className="weigh-banner-line" style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 2 }}>
                        <span style={{ fontSize: 20, color: "var(--color-bone)", minWidth: 150 }}>{feedLabel(line.feedNumber)}</span>
                        {/* §113: the hero numerals pop once, on a LIVE
                            arrival only. The span remounts (new key) the
                            moment the id enters liveWeighIds, so the pop
                            plays a frame after the banner starts sliding
                            in — staged, not simultaneous. A restored
                            banner never pops: its key never changes, and
                            its numbers never animate while they change
                            (§1 rule holds — this is arrival feedback,
                            not a readout animation). */}
                        <motion.span key={`${n.id}-${line.feedNumber}-${liveWeighIds.has(n.id) ? "live" : ""}`} className="tnum font-display" style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.05, letterSpacing: "-0.02em", whiteSpace: "nowrap", display: "inline-block" }} initial={liveWeighIds.has(n.id) ? { scale: 1.18 } : false} animate={{ scale: 1 }} transition={{ duration: 0.2, ease: EASE_BRAND }}>{line.netLb} lbs</motion.span>
                        {/* Pass 17 (§32): per-feed dollars are the
                            breakdown — they render only when there is
                            more than one feed to break down. On a
                            single-feed banner the dollars would repeat
                            the ring-up hero next to it (the per-feed
                            dollars + RING UP the same dollars), the same echo
                            §26.4 killed on the phone. The ring-up
                            hero always renders: it is the charge. */}
                        {n.lines.length > 1 && (
                          <span className="tnum" style={{ fontSize: 24, fontWeight: 700, color: "var(--color-brass-text)", whiteSpace: "nowrap" }}>{money(line.netLb * priceForCapturedLine(n.customerNumber, line.feedNumber))}</span>
                        )}
                      </div>
                    ))}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--color-brass-text)" }}>Ring up</div>
                    {/* §26 re-review: 36px ring-up was visually lighter
                        than the 40px per-feed weights, leaving the right
                        side of the banner empty. 48px Slab makes it a
                        co-hero with the weights. */}
                    <div className="tnum font-display" style={{ fontSize: 48, fontWeight: 800, lineHeight: 1.05, letterSpacing: "-0.02em" }}><motion.span key={`${n.id}-ringup-${liveWeighIds.has(n.id) ? "live" : ""}`} style={{ display: "inline-block" }} initial={liveWeighIds.has(n.id) ? { scale: 1.18 } : false} animate={{ scale: 1 }} transition={{ duration: 0.2, ease: EASE_BRAND }}>{money(ringUp)}</motion.span></div>
                  </div>
                </div>
              </motion.div>
            );
          })}
          {visibleNotifications.length > 2 && (
            <div style={{ margin: "0 16px", fontSize: 14, fontWeight: 700, color: "var(--color-ink)", textAlign: "center" }}>
              +{visibleNotifications.length - 2} more weigh-ins — see them on the Weigh-ins tab.
            </div>
          )}
          {/* Pass 31 (§46): the footnote used to print inside every
              banner — twice with two banners up. One line, once, under
              the stack: it is a property of the stack, not of any one
              notification. The old per-banner {order &&} guard was
              incidental placement (UI pass v2); the statement is true
              for every notification, since the tab lists notifications,
              not orders. */}
          <div style={{ margin: "0 16px", fontSize: 13, color: "var(--color-ink-soft)", textAlign: "center" }}>
            Captured lines are also on the Weigh-ins tab.
          </div>
        </div>
      )}

      <main className="max-w-[1180px] mx-auto" style={{ padding: "8px 12px 12px" }}>
        {/* Pass 26 (§41): the tab row is position:sticky, top 0. It used
            to be in-flow below the banners, and that broke the Pass 25
            remembered-offset fix on a long list: to tap a tab from the
            bottom of a 4200px Weigh-ins list the clerk had to scroll up
            first, and that scroll overwrote the remembered offset at tap
            time, so returning landed at 167 (where the row became
            reachable) instead of the bottom (3402). Sticky keeps the tap
            from needing a scroll at all, so the offset saved on switch is
            the reading position — the same reason the phone's bottom nav
            is fixed. This is not the Pass 18 banner mistake: the banners
            were 517px of pinned maroon covering the form; this is 60px
            of chrome, and sticky (unlike fixed) keeps its in-flow space,
            so nothing is overlaid. Opaque paper background so list text
            never shows through while it is stuck; at rest it sits on the
            same paper, so it looks unchanged. */}
        <nav ref={navRef} className="seg front-nav" aria-label="Front counter sections" style={{ display: "flex", gap: 4, flexWrap: "wrap", background: "var(--color-paper)", border: "none", padding: 0, marginBottom: 8, position: "sticky", top: 0, zIndex: 10 }}>
          {/* §113: one pill per tab set, positioned from the active
              button's measured box (see SlidingPill.tsx). It is the
              nav's first child so the buttons paint above it; the
              label and badge sit above it still (globals.css
              .seg-btn > span). The button's own background stays
              transparent while active, or a static maroon pill would
              be left behind mid-slide. */}
          <TabPill containerRef={navRef} activeKey={activeSection} />
          {["orders", "scheduled", "weighins", "settings"].map((key) => {
            const active = activeSection === key;
            const labels: Record<string, string> = { orders: "New order", scheduled: "Scheduled", weighins: "Weigh-ins", settings: "Settings" };
            return (
              <button
                key={key}
                data-pill-key={key}
                className={`seg-btn ${active ? "active" : ""}`}
                style={{ minWidth: 0, height: 48 }}
                onClick={() => setSection(key as "orders" | "scheduled" | "weighins" | "settings")}
              >
                <span>{labels[key]}</span>
                {key === "weighins" && store.unreadWeighCount > 0 && (
                  <motion.span key={store.unreadWeighCount} className="count-pill" style={{ marginLeft: 8 }} initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={{ duration: 0.2, ease: EASE_BRAND }}>{store.unreadWeighCount}</motion.span>
                )}
                {key === "scheduled" && store.scheduled.length > 0 && (
                  <span style={{ marginLeft: 8, fontSize: 14, opacity: 0.8 }}>({store.scheduled.length})</span>
                )}
              </button>
            );
          })}
        </nav>

        {activeSection === "orders" && (
          <motion.div {...fadeSlide}>
          <div className="front-layout">
            {/* Pass 30 (§45): the voice panel cost 12px of bottom margin
                on top of its own padding; at 4 feed lines those 4px are
                part of the 47px Send order needed to fit at 820px. */}
            <section className="card" style={{ padding: 10 }}>
              {/* Pass 10: no "New order" h2 — the active tab already says
                  it, and the heading cost ~40px the 820px form needs. */}
              {/* Voice first: the brief's flow is speak, double-check, send.
                  VoiceEntry carries its own "Talk to take an order" heading;
                  the bone panel marks it as the way in. */}
              <div style={{ background: "var(--color-cream)", borderRadius: 8, padding: "10px 12px", marginBottom: 8 }}>
                <VoiceEntry onOrderReady={handleVoiceReady} />
              </div>
              {/* Fill a test order (§114): practice the form without
                  talking. Quiet secondary button, above the customer
                  fields; it only fills the form, never sends. */}
              <div style={{ marginBottom: 8 }}>
                <button className="btn btn-secondary" type="button" onClick={handleFillTestOrder} style={{ height: 48 }}>
                  Fill a test order
                </button>
                {fillNote && (
                  <p style={{ fontSize: 13, color: "var(--color-ink-soft)", margin: "6px 0 0" }}>{fillNote}</p>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 8 }}>
                <div>
                  <label className="field-label">Customer number</label>
                  {/* §115: read-only — the next number of the day, or
                      the explicit override (test fill, weigh capture).
                      The clerk reads it off to the customer; Send
                      assigns it, so the number shown is the number
                      the order gets unless another order sends first. */}
                  <div style={{ fontSize: 18, fontWeight: 700, height: 48, display: "flex", alignItems: "center", color: "var(--color-ink)" }}>
                    Customer #{form.customerNumberOverride ?? store.peekNextCustomerNumber()}
                  </div>
                </div>
                <div>
                  <label className="field-label">Customer name</label>
                  <input
                    className="input"
                    type="text"
                    value={form.customerName}
                    onChange={(e) => setForm((prev) => ({ ...prev, customerName: e.target.value }))}
                  />
                </div>
              </div>
              {/* Optional contact (§112): phone and address ride on the
                  order, then on the customer record and the sale. The
                  address is asked for every order but matters most for
                  deliveries — the label says so, instead of hiding the
                  field behind the Delivery toggle. */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 8 }}>
                <div>
                  <label className="field-label" htmlFor="customer-phone">Phone (optional)</label>
                  <input
                    className="input"
                    id="customer-phone"
                    type="tel"
                    value={form.customerPhone}
                    onChange={(e) => setForm((prev) => ({ ...prev, customerPhone: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="customer-address">Address (optional, for deliveries)</label>
                  <input
                    className="input"
                    id="customer-address"
                    type="text"
                    value={form.customerAddress}
                    onChange={(e) => setForm((prev) => ({ ...prev, customerAddress: e.target.value }))}
                  />
                </div>
              </div>
              <div style={{ marginBottom: 8 }}>
                <label className="field-label">Feed lines</label>
                {form.lines.map((line, index) => (
                  <div key={index} style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 5 }}>
                    <select className="select" style={{ flex: 1 }}
                      value={line.feed}
                      onChange={(e) => { setLineError(null); setForm((prev) => { const next = [...prev.lines]; next[index].feed = e.target.value; return { ...prev, lines: next }; }); }}
                    >
                      <option value="">Pick a feed</option>
                      {store.feeds.map((f) => (
                        <option key={f.feedNumber} value={String(f.feedNumber)}>Feed {f.feedNumber} · {f.feedName}</option>
                      ))}
                    </select>
                    <input className="input"
                      type="number"
                      min="0"
                      value={line.qty}
                      onChange={(e) => { setLineError(null); setForm((prev) => { const next = [...prev.lines]; next[index].qty = e.target.value; return { ...prev, lines: next }; }); }}
                      placeholder="lbs"
                      style={{ width: 90 }}
                    />
                    <button
                      className="icon-btn"
                      aria-label={`Remove feed line ${index + 1}`}
                      onClick={() => removeLine(index)}
                      disabled={form.lines.length === 1}
                      style={{ color: "var(--color-danger)" }}
                    >
                      <Trash2 size={16} strokeWidth={2} />
                    </button>
                  </div>
                ))}
                {lineError && <p className="text-danger" style={{ fontSize: 13, marginTop: 6, marginBottom: 6 }}>{lineError}</p>}
                <button className="btn btn-secondary" type="button" onClick={addLine} style={{ height: 48, marginTop: 4 }}>
                  <Plus size={16} strokeWidth={2} /> Add another feed
                </button>
              </div>
              <div style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 12 }}>
                <label className="switch">
                  <input type="checkbox" checked={form.delivery} onChange={() => setForm((prev) => ({ ...prev, delivery: !prev.delivery }))} />
                  <span className="switch-track"><span className="switch-knob" /></span>
                </label>
                <span className="font-label" style={{ fontSize: 16 }}>Delivery</span>
                {form.delivery && <span className="tag tag-delivery" style={{ marginLeft: 8 }}>Delivery</span>}
              </div>
              {sentCard && (
                <div style={{ marginBottom: 16, padding: "12px 16px", background: "var(--color-success-tint)", border: "2px solid var(--color-line)", borderRadius: 8, color: "var(--color-success)", fontSize: 16 }}>
                  {sentCard}
                </div>
              )}
              <button
                className="btn btn-primary btn-lg"
                onClick={handleSendOrder}
                style={{ width: "100%", height: 48 }}
              >
                Send order
              </button>
              {store.feeds.length === 0 && (
                <p style={{ marginTop: 6, fontSize: 13, color: "var(--color-ink-soft)" }}>
                  No feeds in the list yet — add the store's feeds and prices in Settings first.
                </p>
              )}
            </section>

            {/* Right rail: totals, next up, weigh-in ready. Totals live here,
                outside the form card — no card-in-card (taste-skill nesting).
                The maroon panel collapses to a compact hint when nothing is
                typed yet: no big empty red slab (Pass 6 loose end, fixed). */}
            <aside style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {/* Pass 12 (§27): the empty state was a maroon slab with
                  just a label and a hint — maroon is the "money to ring
                  up" signal, and with nothing to ring up it shouted
                  about nothing. Empty, it is a quiet stone panel like
                  the rail panels below it; maroon appears only once a
                  feed and a weight are entered. Same rule as the Pass 8
                  brass dash: strong colour only for a real total. */}
              <div data-testid="totals-panel" style={{ background: formHasAnything ? "var(--color-maroon)" : "var(--color-cream)", borderRadius: 8, padding: 16, color: formHasAnything ? "var(--color-bone)" : "var(--color-ink)" }}>
                {formHasAnything && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                    {form.lines.map((line, index) => {
                      const feedNumber = parseInt(line.feed, 10);
                      const qty = parseFloat(line.qty) || 0;
                      const price = priceForFeed(feedNumber);
                      return (
                        <div key={index} style={{ fontSize: 14, color: "var(--color-bone-dim)" }}>
                          <div style={{ fontSize: 13, color: "var(--color-bone-dim)" }}>{line.feed ? feedLabel(feedNumber) : "Pick a feed"}</div>
                          {/* §26: per-feed pounds AND per-feed dollars on
                              every line. Pounds across feeds are never
                              added up — each feed is its own price. */}
                          <div style={{ fontSize: 14, color: "var(--color-bone)" }}>{qty > 0 ? `${qty.toFixed(0)} lbs` : "— lbs"}{line.feed && qty > 0 && price > 0 ? ` · ${money(qty * price)}` : ""}</div>
                          <div style={{ fontSize: 13, color: "var(--color-bone-dim)" }}>{line.feed ? (price > 0 ? `${money(price)} / lb` : "No price set") : ""}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, paddingTop: formHasAnything ? 12 : 0 }}>
                  <div>
                    <div style={{ fontSize: 13, color: formHasAnything ? "var(--color-bone-dim)" : "var(--color-ink-soft)" }}>Amount to ring up</div>
                    {/* Pass 14 (§29): the empty state rendered a blank
                        32px value line — a ghost of a total that pushed
                        the hint to the bottom of the panel, two islands
                        in a quiet stone panel. Empty, there is no value
                        line at all; the hint sits right under the label.
                        The quiet bone-dim "—" survives only once a line
                        is half-filled (Pass 8). */}
                    {formHasAnything && (
                      <div className="tnum" style={{ fontSize: 32, fontWeight: 700, color: allComplete && allPriced ? "var(--color-brass-text)" : "var(--color-bone-dim)", lineHeight: 1.1, whiteSpace: "nowrap" }}>
                        {allComplete && allPriced ? money(formTotalCost) : "—"}
                      </div>
                    )}
                  </div>
                </div>
                {!(allComplete && allPriced) && (
                  <div style={{ fontSize: 13, color: formHasAnything ? "var(--color-bone-dim)" : "var(--color-ink-soft)", marginTop: 8 }}>
                    {!formHasAnything
                      ? "Add a feed and a weight to see the total."
                      : !allPriced
                        ? "One feed has no price yet — set it in Settings."
                        : "Enter a feed and weight on every line to see the total."}
                  </div>
                )}
              </div>

              <div style={{ padding: "12px 16px", background: "var(--color-cream)", borderRadius: 8, fontSize: 15, color: "var(--color-ink)" }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-ink-soft)", marginBottom: 4 }}>On the board</div>
                {boardTop.length === 0 ? (
                  "Board is clear. Nothing waiting to pull."
                ) : (
                  boardTop.map((o) => {
                    // Pass 14 (§29): an order ON the scale is not
                    // WAITING — same shared boardStatus as the TV.
                    const s = boardStatus(o);
                    const word = s === "ready" ? "READY" : s === "missed" ? "MISSED" : s === "weighing" ? "ON THE SCALE" : "WAITING";
                    const wordColor = s === "ready" ? "var(--color-success)" : s === "missed" ? "var(--color-maroon-dark)" : s === "weighing" ? "var(--color-ink)" : "var(--color-ink-soft)";
                    // Pass 15 (§30): the age line said "waiting N min"
                    // under every status word — including READY, which
                    // contradicts it. The verb follows the status: a
                    // ready order is on the board, a weighing order is
                    // on the scale, only the rest are waiting.
                    const ageVerb = s === "ready" ? "on the board" : s === "weighing" ? "on the scale" : "waiting";
                    return (
                      <div key={o.id} style={{ padding: "6px 0" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                          <strong>{o.customerName === `Customer ${o.customerNumber}` ? `Customer ${o.customerNumber}` : `${o.customerName} #${o.customerNumber}`}</strong>
                          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            {isTestOrderId(o.id) && <TestBadge />}
                            <span className="font-label" style={{ fontSize: 13, fontWeight: 700, color: wordColor, whiteSpace: "nowrap" }}>{word}</span>
                          </span>
                        </div>
                        {/* §26: per-feed pounds, never a summed total.
                            Pass 14 (§29): one feed per line, so a
                            quantity never splits from its feed name.
                            Pass 15 (§30): quantity first, like every
                            other screen — "260 lbs Feed 11",
                            not "Feed 11 260 lbs". Pass 51
                            (§66): displayLines — a weighed order on
                            the board shows what was actually weighed,
                            like the TV ticket for the same order. */}
                        {displayLines(o).map((l) => (
                          <div key={l.feedName}>
                            <span style={{ whiteSpace: "nowrap" }}>{l.qtyLb} lbs {feedLabel(l.feedNumber)}</span>
                          </div>
                        ))}
                        <div style={{ color: "var(--color-ink-soft)", whiteSpace: "nowrap" }}>{ageVerb} {o.ageMin} min</div>
                      </div>
                    );
                  })
                )}
              </div>

              {visibleNotifications.length > 0 && (
                <div style={{ padding: "12px 16px", background: "var(--color-wash)", borderRadius: 8, fontSize: 15, color: "var(--color-ink)" }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--color-ink-soft)" }}>Weigh-in ready</span>
                    <span className="tag tag-success">WEIGHED</span>
                  </div>
                  {latestNotifications.map((n) => {
                    const ringUp = n.lines.reduce((sum, line) => sum + line.netLb * priceForCapturedLine(n.customerNumber, line.feedNumber), 0);
                    return (
                      <div key={n.id} style={{ marginTop: 6 }}>
                        <strong>{notificationName(n.customerNumber)}</strong>
                        {/* §26: per-feed pounds and dollars, never a
                            summed poundage. The total dollars are the
                            only number that sums across feeds.
                            Pass 17 (§32): the per-feed dollars render
                            only when there is more than one feed — on
                            a single-feed panel they would repeat the
                            "ring up" line below (the per-feed dollars
                            + "ring up" the same dollars). The
                            ring-up line always renders: it is the
                            charge. */}
                        {n.lines.map((line) => (
                          <div key={`${n.id}-${line.feedNumber}`} style={{ marginTop: 2 }}>
                            {/* Pass 15 (§30): quantity first, like the TV
                                tickets — "130 lbs Feed 7", not
                                "Feed 7 130 lbs". */}
                            <span className="tnum">{line.netLb} lbs</span> {feedLabel(line.feedNumber)}{n.lines.length > 1 && (<> · <span className="tnum">{money(line.netLb * priceForCapturedLine(n.customerNumber, line.feedNumber))}</span></>)}
                          </div>
                        ))}
                        <div style={{ marginTop: 2 }}>
                          ring up <strong className="tnum">{money(ringUp)}</strong>
                        </div>
                      </div>
                    );
                  })}
                  <div style={{ marginTop: 8, fontSize: 13, color: "var(--color-ink-soft)" }}>Full detail is on the Weigh-ins tab.</div>
                </div>
              )}
            </aside>
          </div>
          </motion.div>
        )}

        {activeSection === "scheduled" && (
          <motion.div {...fadeSlide}>
          <section className="card" style={{ padding: 20 }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 16px" }}>Scheduled deliveries</h2>
            <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>Deliveries go out on Tuesday. They show on the board at {store.settings.tuesdayShowTime}.</p>
            {store.scheduled.length === 0 ? (
              <div className="empty-state">
                {/* Pass 22 (§37): "for Tuesday" is gone — the intro
                    directly above already says deliveries go out on
                    Tuesday, so the empty state named the day twice in
                    adjacent lines (Pass 20 defect 2, same class). */}
                No deliveries scheduled yet.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {store.scheduled.map((order) => (
                  <div key={order.id} className="card sched-card" style={{ padding: 14, display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "center" }}>
                    <div>
                      {/* Pass 20 (§35): no DELIVERY tag here and no
                          "Tuesday at 8:00 AM" line. Every scheduled
                          order is a delivery by type (ScheduledOrder
                          carries delivery: true), so the tag
                          distinguishes nothing on a tab that is only
                          deliveries; and the day and time are already
                          said once in the intro above, from the same
                          global setting the card used to repeat
                          (store.settings.tuesdayShowTime). */}
                      {/* Pass 87 (§101): number-only customers printed
                          their identifier twice ("Customer 50 —
                          Customer 50") — the name IS the number there.
                          Same displayName pattern as the Weigh-ins
                          cards: the number alone when the name is the
                          number, "Customer N — Name" otherwise. */}
                      <div style={{ fontWeight: 700, fontSize: 15, color: "var(--color-ink)" }}>{order.customerName === `Customer ${order.customerNumber}` ? `Customer ${order.customerNumber}` : `Customer ${order.customerNumber} — ${order.customerName}`}</div>
                      {/* Pass 15 (§30): quantity first, like the TV
                          tickets — "300 lbs Feed 7", not
                          "Feed 7 300 lbs". */}
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)", marginTop: 4 }}>{order.lines.map((l) => l.qtyLb + " lbs " + feedLabel(l.feedNumber)).join(", ")}</div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <button
                        className="btn btn-primary"
                        onClick={() => moveScheduled(order.id)}
                        style={{ height: 56 }}
                      >
                        Move to board now
                      </button>
                      <button
                        className="btn btn-danger-ghost"
                        onClick={() => {
                          const idx = store.scheduled.findIndex((o) => o.id === order.id);
                          if (confirmCancel === idx) doCancel(); else startCancel(idx);
                        }}
                      >
                        {confirmCancel === store.scheduled.findIndex((o) => o.id === order.id) ? "Tap again to cancel" : "Cancel"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          </motion.div>
        )}

        {activeSection === "weighins" && (
          <motion.div {...fadeSlide}>
          <section className="card" style={{ padding: 20 }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 4px" }}>Weigh-ins</h2>
            <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>
              Read-only. What the back actually weighed today, per customer — full and net, with what to ring up.
            </p>
            {(() => {
              // Weighed cards come from the weigh-in events themselves, most
              // recent first. The order lines are NOT the source: a weigh-in
              // records what was captured, and the ordered qty can differ.
              const weighed = [...store.notifications].sort((a, b) => (b.receivedAt ?? 0) - (a.receivedAt ?? 0));
              // Pass 52 (§67): "To ring up" counts only the LATEST weigh
              // event per customer. A re-weigh REPLACES the captured
              // lines on the order (Pass 51), so the ticket, the phone,
              // and Done all ring up the new capture only — but this
              // strip summed every event, and a re-weigh (a heavier
              // first weigh, then a lighter second one) read the sum
              // of both for an order worth only the second weigh. The loop reads store.notifications in arrival
              // order (oldest first, receiveWeighResult appends) and
              // the last write per customer wins — so a tie on
              // receivedAt still picks the truly latest arrival, where
              // the most-recent-first sort above cannot tell them
              // apart. The event cards below still list every weigh;
              // only the summed dollars follow the latest per
              // customer, like the ticket. A capture with no matching
              // order still counts — its latest event is the only
              // record of that ring-up.
              const latestWeighedByCustomer = new Map<number, (typeof weighed)[number]>();
              for (const n of store.notifications) {
                latestWeighedByCustomer.set(n.customerNumber, n);
              }
              const totalRingUp = [...latestWeighedByCustomer.values()].reduce(
                (s, n) => s + n.lines.reduce((x, l) => x + l.netLb * priceForCapturedLine(n.customerNumber, l.feedNumber), 0),
                0
              );
              // §26: no summed poundage anywhere on this tab. Pounds
              // across feeds cannot be added, so the strip counts feed
              // lines weighed instead of "total lbs".
              const weighedCustomers = new Set(weighed.map((n) => n.customerNumber));
              // Orders with a captured total but no weigh-in event today
              // (weighed before the event log started):
              // shown as "weighed earlier" with the total only. Per-feed
              // detail lives in the event, so there is none to show here,
              // and the ring-up is only quoted when the ordered lines add
              // up to the captured total — otherwise it would be a guess.
              // Pass 17 (§32): done orders are excluded — a done order
              // with a captured total used to sit here as if it still
              // awaited ring-up, but it is finished: its record is the
              // TV Done column and the phone Past tab, not this list.
              // Pass 22 (§37): oldest first, like the rail (§30), the
              // Still waiting list below (§34), and the phone lists
              // (§31). The filter had no sort, so the list ran in store
              // insertion order — the freshest earlier order first and
              // the 41-minute one buried second. These orders are
              // awaiting ring-up, so the longest-waiting one is the
              // next job, same as every other work list.
              // Pass 64 (§79): an order that carries capturedLines was
              // weighed via an event — if it lands here, its event aged
              // out of the last 20 (prune), so it was NOT weighed
              // before today. The card below shows its captured lines
              // (the per-feed net and dollars the back actually
              // weighed), not the ordered lines with a "—" ring-up —
              // probe64 proved the old shape quoted the ordered
              // dollars for a lighter weigh under a
              // "Weighed before today" note. The ticket and the phone
              // still carry the capture; this card must agree with
              // them. A legacy order with only a captured total keeps
              // the old shape (ordered lines, "—" unless they add up).
              const earlier = store.orders.filter(
                (o) => o.status !== "done" && o.netLb !== undefined && o.netLb > 0 && !weighedCustomers.has(o.customerNumber)
              ).sort((a, b) => b.ageMin - a.ageMin);
              // Waiting: an order with no weigh-in event for its customer
              // and no captured total, and not already done. Compact rows,
              // so the clerk sees at a glance what has not come back from
              // the back yet.
              // Pass 19 (§34): oldest first, like the rail and the phone
              // (§31). Insertion order put the freshest order ahead of
              // the longest-waiting one — the least urgent job read as
              // the most urgent.
              const waiting = store.orders.filter(
                (o) => o.status !== "done" && !weighedCustomers.has(o.customerNumber) && !(o.netLb !== undefined && o.netLb > 0)
              ).sort((a, b) => b.ageMin - a.ageMin);
              // Sales (§112): the frozen sale records, not the weigh
              // notifications — a sale exists only once an order is
              // marked done, so this section is the rung-up record and
              // the weigh strip above stays the weighed record. Today
              // is the local calendar day; the per-day list groups by
              // that day, newest first. Per-feed only (§26): the
              // ledger sums pounds within one feed, dollars across.
              const todayDay = localDay(Date.now());
              const salesToday = store.sales.filter((s) => s.day === todayDay);
              const salesTodayTotal = salesToday.reduce((sum, s) => sum + s.totalAmount, 0);
              const salesTodayLedger = salesByFeed(salesToday);
              const salesDays = salesByDay(store.sales);
              return (
                <>
                  <div
                    className="weigh-strip"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr 1fr",
                      gap: 12,
                      background: "var(--color-paper)",
                      border: "2px solid var(--color-line)",
                      borderRadius: 8,
                      padding: 16,
                      marginBottom: 16,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>Weighed today</div>
                      <div className="tnum" style={{ fontSize: 32, fontWeight: 700, color: "var(--color-ink)", lineHeight: 1.1 }}>
                        {weighed.length}
                      </div>
                    </div>
                    <div>
                      {/* Pass 87 (§101): "Feed lines weighed" wrapped to
                          two lines at 390px, so its numeral sat ~23px
                          below the other two — the strip's three values
                          no longer shared a baseline. "Lines weighed"
                          fits one line at 390px and says the same thing. */}
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>Lines weighed</div>
                      <div className="tnum" style={{ fontSize: 32, fontWeight: 700, color: "var(--color-ink)", lineHeight: 1.1 }}>
                        {weighed.reduce((s, n) => s + n.lines.length, 0)}
                      </div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>To ring up</div>
                      <div className="tnum" style={{ fontSize: 32, fontWeight: 700, color: "var(--color-ink)", lineHeight: 1.1 }}>
                        {/* §113: the strip total pops when its value
                            changes (a new weigh lands, a re-weigh
                            replaces one) — the dollars are the money
                            moment on this tab. Keyed remount, so a
                            re-render with the same total never replays. */}
                        <motion.span key={weighed.length > 0 ? money(totalRingUp) : "—"} style={{ display: "inline-block" }} initial={{ scale: 1.12 }} animate={{ scale: 1 }} transition={{ duration: 0.2, ease: EASE_BRAND }}>{weighed.length > 0 ? money(totalRingUp) : "—"}</motion.span>
                      </div>
                    </div>
                  </div>

                  {/* Sales (§112): what was actually rung up, from the
                      frozen sale records. A sale is recorded when an
                      order is marked done (and removed if the order
                      comes back), so this is the completed record —
                      the weigh events above are what the back weighed,
                      this is what the front charged. */}
                  <div
                    data-testid="sales-section"
                    style={{
                      background: "var(--color-paper)",
                      border: "2px solid var(--color-line)",
                      borderRadius: 8,
                      padding: 16,
                      marginBottom: 16,
                    }}
                  >
                    <h3 className="font-sans text-[18px] font-bold" style={{ margin: "0 0 8px" }}>
                      Sales
                    </h3>
                    {store.sales.length === 0 ? (
                      <div className="empty-state" style={{ padding: "12px 0" }}>
                        No sales recorded yet.
                      </div>
                    ) : (
                      <>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr",
                            gap: 12,
                            marginBottom: salesToday.length > 0 ? 12 : 0,
                          }}
                        >
                          <div>
                            <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>Sales today</div>
                            <div className="tnum" style={{ fontSize: 32, fontWeight: 700, color: "var(--color-ink)", lineHeight: 1.1 }}>
                              {salesToday.length}
                            </div>
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>Total rung up today</div>
                            <div className="tnum" style={{ fontSize: 32, fontWeight: 700, color: "var(--color-ink)", lineHeight: 1.1 }}>
                              {/* §113: same keyed pop as the weigh strip
                                  above — a sale landing changes this
                                  number, and the pop is the confirmation
                                  the ring-up registered. */}
                              <motion.span key={salesToday.length > 0 ? money(salesTodayTotal) : "—"} style={{ display: "inline-block" }} initial={{ scale: 1.12 }} animate={{ scale: 1 }} transition={{ duration: 0.2, ease: EASE_BRAND }}>{salesToday.length > 0 ? money(salesTodayTotal) : "—"}</motion.span>
                            </div>
                          </div>
                        </div>
                        {salesToday.length > 0 && (
                          <div style={{ marginBottom: 12, fontSize: 15, color: "var(--color-ink)" }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-ink-soft)", marginBottom: 4 }}>Today, per feed</div>
                            {salesTodayLedger.map((l) => (
                              <div key={l.feedName} style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 2 }}>
                                <span>{l.feedName}</span>
                                <span className="tnum" style={{ whiteSpace: "nowrap" }}>{l.qtyLb} lbs · <strong>{money(l.amount)}</strong></span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {salesDays.map((d) => (
                            <div key={d.day} data-testid={`sales-day-${d.day}`} style={{ padding: "12px 16px", background: "var(--color-cream)", borderRadius: 8, fontSize: 14, color: "var(--color-ink)" }}>
                              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                                <strong style={{ whiteSpace: "nowrap" }}>
                                  {new Date(`${d.day}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" })}
                                </strong>
                                <span className="tnum" style={{ whiteSpace: "nowrap" }}>
                                  {d.count} sale{d.count === 1 ? "" : "s"} · <strong>{money(d.totalAmount)}</strong>
                                </span>
                              </div>
                              <div style={{ marginTop: 4, color: "var(--color-ink-soft)" }}>
                                {d.lines.map((l) => (
                                  <div key={l.feedName} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                                    <span>{l.feedName}</span>
                                    <span className="tnum" style={{ whiteSpace: "nowrap" }}>{l.qtyLb} lbs · <strong>{money(l.amount)}</strong></span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {weighed.length === 0 ? (
                    <div className="empty-state" style={{ padding: "24px 0" }}>
                      Nothing weighed yet today.
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 16 }}>
                      {/* §113: a weigh-in that lands while this tab is
                          open animates in at the top — the card IS the
                          signal here (Pass 31: no banner on this tab).
                          initial={false}: opening the tab never replays
                          the whole list, only a card that arrives after
                          mount animates. */}
                      <AnimatePresence initial={false}>
                      {weighed.map((n) => {
                        const ringUp = n.lines.reduce((s, l) => s + l.netLb * priceForCapturedLine(n.customerNumber, l.feedNumber), 0);
                        const receivedTime = new Date(n.receivedAt ?? 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                        const tare = n.lines.length > 0 ? n.lines[0].fullWeightLb - n.lines[0].netLb : null;
                        // Ordered qty comes from the matching order, if one
                        // exists — shown only where it differs from the net,
                        // so a short or over fill reads at a glance.
                        // Pass 38 (§53): fall back to the done order. The
                        // lookup excluded done orders, so the moment the
                        // order was marked done the card lost its ordered
                        // qty — and with it the "ordered … · short …"
                        // annotation, the one line that says the fill was
                        // short. The notification is the record of what
                        // was weighed; the order is the record of what was
                        // ordered, done or not. Same fallback shape as
                        // priceForCapturedLine above.
                        // Pass 53 (§68): the lookup is per feed, via
                        // orderForCapturedLine — a customer with two open
                        // orders used to read the FIRST order for every
                        // line, so a weigh for one feed against an order
                        // for another feed found no line and lost its
                        // "ordered … · short …" annotation (probe53-b).
                        return (
                          <motion.div key={n.id} {...cardEnter} className="card" data-testid={`weighed-card-${n.customerNumber}`} style={{ padding: 16 }}>
                            {/* Pass 87 (§101): the customer name wrapped
                                mid-identifier at 390px ("Customer" over
                                "17") — the name is one identifier, so it
                                never wraps; the row wraps instead, so a
                                long name drops the time to its own line. */}
                            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                                <div style={{ fontWeight: 700, fontSize: 17, color: "var(--color-ink)", whiteSpace: "nowrap" }}>
                                  {notificationName(n.customerNumber)}
                                </div>
                                <span className="tag tag-success">WEIGHED</span>
                              </div>
                              <div className="tnum" style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>{receivedTime}</div>
                            </div>
                            <div style={{ marginTop: 10, fontSize: 15, color: "var(--color-ink)" }}>
                              {n.lines.map((line) => {
                                const ordered = orderForCapturedLine(n.customerNumber, line.feedNumber)?.lines.find(
                                  (l) => l.feedNumber === line.feedNumber
                                )?.qtyLb;
                                const short = ordered !== undefined && line.netLb < ordered;
                                // Pass 89 (§103): the over-fill mirror of
                                // short — a weigh over the ordered qty used
                                // to print only "· ordered N lbs" in soft
                                // gray, with no bold flag, while a short
                                // fill got one. Same span, same warning
                                // color, same weight; the word carries the
                                // meaning. The ring-up dollars were already
                                // right (weighed, not ordered); this is the
                                // at-a-glance signal, not a new number.
                                const over = ordered !== undefined && line.netLb > ordered;
                                return (
                                  <div key={`${n.id}-${line.feedNumber}`} className="weigh-line" style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 6 }}>
                                    <span>{feedLabel(line.feedNumber)}</span>
                                    <span className="tnum" style={{ whiteSpace: "nowrap" }}>
                                      Full <strong>{line.fullWeightLb} lbs</strong> · Net <strong>{line.netLb} lbs</strong> · <strong>{money(line.netLb * priceForCapturedLine(n.customerNumber, line.feedNumber))}</strong>
                                      {ordered !== undefined && ordered !== line.netLb && (
                                        <span style={{ color: "var(--color-ink-soft)", fontWeight: 400 }}>
                                          {" "}· ordered {ordered} lbs
                                        </span>
                                      )}
                                      {short && (
                                        <span style={{ color: "var(--color-warning-text)", fontWeight: 700 }}>
                                          {" "}· short {ordered! - line.netLb} lbs
                                        </span>
                                      )}
                                      {over && (
                                        <span style={{ color: "var(--color-warning-text)", fontWeight: 700 }}>
                                          {" "}· over {line.netLb - ordered!} lbs
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                            {tare !== null && (
                              <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>
                                Tare (empty barrel): <span className="tnum">{tare} lbs</span>
                              </div>
                            )}
                            {/* §26: no "Total net" pounds — pounds across
                                feeds never add up. Per-feed dollars are on
                                each line above; only the dollars total.
                                Pass 17 (§32): the Ring up row renders
                                only when it is a real sum over more than
                                one feed — the same rule Pass 15 applied
                                to the earlier cards and §26.4 to the
                                phone. A single-feed card printed its
                                only dollar twice (the per-feed dollars
                                + "Ring up:" the same dollars). */}
                            {n.lines.length > 1 && (
                              <div className="summary-row" style={{ marginTop: 10 }}>
                                <span style={{ fontSize: 15 }}>
                                  Ring up: <strong className="tnum">{money(ringUp)}</strong>
                                </span>
                              </div>
                            )}
                          </motion.div>
                        );
                      })}
                      </AnimatePresence>
                    </div>
                  )}

                  {earlier.length > 0 && (
                    <>
                      <h3 className="font-sans text-[18px] font-bold" style={{ margin: "0 0 8px" }}>
                        Weighed earlier
                      </h3>
                      {/* Pass 15 (§30): this note used to print on EVERY
                          earlier card — the same 15 words stamped three
                          times. It belongs to the section, said once. */}
                      <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--color-ink-soft)" }}>
                        No weigh-in event for these orders in today's list — weighed before the list started, or the event fell off the end of the last 20. Where the per-feed weights were kept they are shown; otherwise this is the ordered amount per feed.
                      </p>
                      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 16 }}>
                        {earlier.map((order) => {
                          const displayName = order.customerName === `Customer ${order.customerNumber}` ? `Customer ${order.customerNumber}` : `${order.customerName} #${order.customerNumber}`;
                          // Pass 64 (§79): show the captured lines when
                          // the order carries them (see the filter note
                          // above) — the per-feed net and dollars the
                          // back actually weighed, with the ordered qty
                          // as the short annotation, same pattern as
                          // the event cards. A legacy order with only a
                          // captured total keeps the ordered lines.
                          const shown = order.capturedLines && order.capturedLines.length > 0 ? order.capturedLines : order.lines;
                          const hasCapture = shown !== order.lines;
                          const shownTotal = shown.reduce((s, l) => s + l.qtyLb, 0);
                          const matches = shownTotal === order.netLb;
                          const ringUp = shown.reduce((s, l) => s + l.qtyLb * l.pricePerLb, 0);
                          return (
                            <div key={order.id} className="card" data-testid={`earlier-card-${order.customerNumber}`} style={{ padding: 16 }}>
                              {/* Pass 22 (§37): the card showed no age at
                                  all, while the Still waiting rows
                                  directly below show "waiting N min" —
                                  the clerk could not tell which earlier
                                  order had sat longest awaiting ring-up.
                                  Same number, same clock as Still
                                  waiting (ageMin, minutes since the
                                  order came in), same right-aligned
                                  13px slot the weighed event cards use
                                  for their received time. */}
                              {/* Pass 87 (§101): same wrap as the event
                                  cards above — the name never breaks
                                  mid-identifier at 390px; the row wraps. */}
                              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                                <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                                  <div style={{ fontWeight: 700, fontSize: 17, color: "var(--color-ink)", whiteSpace: "nowrap" }}>{displayName}</div>
                                  <span className="tag tag-success">WEIGHED</span>
                                </div>
                                <div className="tnum" style={{ fontSize: 13, color: "var(--color-ink-soft)", whiteSpace: "nowrap" }}>waiting {order.ageMin} min</div>
                              </div>
                              <div style={{ marginTop: 10, fontSize: 15, color: "var(--color-ink)" }}>
                                {shown.map((l) => {
                                  const ordered = hasCapture
                                    ? order.lines.find((x) => x.feedNumber === l.feedNumber)?.qtyLb
                                    : undefined;
                                  const short = ordered !== undefined && l.qtyLb < ordered;
                                  // Pass 89 (§103): over-fill mirror of
                                  // short, same as the event cards above.
                                  const over = ordered !== undefined && l.qtyLb > ordered;
                                  return (
                                    <div key={`${order.id}-${l.feedNumber}`} className="weigh-line" style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
                                      <span>{feedLabel(l.feedNumber)}</span>
                                      <span className="tnum" style={{ whiteSpace: "nowrap" }}>
                                        {l.qtyLb} lbs · <strong>{money(l.qtyLb * l.pricePerLb)}</strong>
                                        {ordered !== undefined && ordered !== l.qtyLb && (
                                          <span style={{ color: "var(--color-ink-soft)", fontWeight: 400 }}>
                                            {" "}· ordered {ordered} lbs
                                          </span>
                                        )}
                                        {short && (
                                          <span style={{ color: "var(--color-warning-text)", fontWeight: 700 }}>
                                            {" "}· short {ordered! - l.qtyLb} lbs
                                          </span>
                                        )}
                                        {over && (
                                          <span style={{ color: "var(--color-warning-text)", fontWeight: 700 }}>
                                            {" "}· over {l.qtyLb - ordered!} lbs
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                              {/* Pass 15 (§30): the Ring up row repeated
                                  the card's only dollar amount — a
                                  single-feed card printed $78.00 on its
                                  line and "Ring up: $78.00" below it,
                                  the same duplication §26.4 killed on
                                  the phone. The row renders only when
                                  it adds information: a real sum over
                                  more than one feed, or the "—" warning
                                  when the ordered lines do not add up
                                  to the captured total. */}
                              {(shown.length > 1 || !matches) && (
                                <div className="summary-row" style={{ marginTop: 10 }}>
                                  <span style={{ fontSize: 15 }}>
                                    Ring up: <strong className="tnum">{matches ? money(ringUp) : "—"}</strong>
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {waiting.length > 0 && (
                    <>
                      <h3 className="font-sans text-[18px] font-bold" style={{ margin: "0 0 8px" }}>
                        Still waiting ({waiting.length})
                      </h3>
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {waiting.map((order) => {
                          const displayName = order.customerName === `Customer ${order.customerNumber}` ? `Customer ${order.customerNumber}` : `${order.customerName} #${order.customerNumber}`;
                          return (
                            <div key={order.id} style={{ padding: "12px 16px", background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, fontSize: 14, color: "var(--color-ink)" }}>
                              {/* Pass 87 (§101): the name never breaks
                                  mid-identifier at 390px; the row wraps. */}
                              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                                <strong style={{ whiteSpace: "nowrap" }}>{displayName}</strong>
                                <span style={{ color: "var(--color-ink-soft)", whiteSpace: "nowrap" }}>waiting {order.ageMin} min</span>
                              </div>
                              {/* Pass 15 (§30): quantity first, like the
                                  TV tickets — "200 lbs Feed 7",
                                  not "Feed 7 200 lbs". */}
                              <div style={{ marginTop: 4, color: "var(--color-ink-soft)" }}>
                                {order.lines.map((l) => `${l.qtyLb} lbs ${feedLabel(l.feedNumber)}`).join(", ")} — no weigh-in yet.
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {store.orders.length === 0 && weighed.length === 0 && (
                    <div className="empty-state">No orders yet.</div>
                  )}
                </>
              );
            })()}
          </section>
          </motion.div>
        )}

        {activeSection === "settings" && (
          <motion.div {...fadeSlide}>
          <section className="card" style={{ padding: 20 }}>
            <SettingsPanel />
          </section>
          </motion.div>
        )}
      </main>

      <footer style={{ padding: "12px 24px", fontSize: 12, color: "var(--color-ink-soft)", marginTop: 4, background: "var(--color-paper)" }}>
        (970) 874-7689 · 551 W 5th St, Delta, CO · <a href="/privacy" style={{ color: "inherit", textDecoration: "underline" }}>Privacy</a> · © 2026 West Slope Farm &amp; Ranch Delta · Developed by Kropf Technologies
      </footer>
    </div>
  );
}
