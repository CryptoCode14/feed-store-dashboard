'use client'

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useStore } from '../lib/store'
import { cardEnter, fadeSlide } from '../lib/motion'
import { TabPill } from './SlidingPill'
import { Order, orderCost, money, isMissed, boardStatus, perFeedAmounts, aggregateByFeed, displayLines } from '../lib/data'
import { isTestOrderId } from '../lib/testMode'
import { TestBadge } from './TestBadge'
import {
  CheckCircle2,
  Undo2,
  Truck,
  Clock,
  PackageCheck
} from 'lucide-react'
import OnlineStatus from './OnlineStatus'

function formatMoney(cents: number): string {
  return money(cents)
}

function orderDisplayName(order: Order): string {
  const name = order.customerName
  if (name && name !== `Customer ${order.customerNumber}`) {
    return `${name} #${order.customerNumber}`
  }
  return `Customer ${order.customerNumber}`
}

export default function PhoneRemote() {
  const store = useStore()
  // Header clock ticks; the old render-time new Date() froze at load time.
  const [now, setNow] = useState(() => new Date())
  // Bottom nav (Westin 23:20 MST): Orders is the working screen, Past is
  // the full record of done orders. TV Done column is the glance; phone
  // Past is the record (DESIGN.md §17.1 decision).
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 20000)
    return () => clearInterval(t)
  }, [])

  const [tab, setTab] = useState<"orders" | "past">("orders")

  // Pass 25 (§40): one window scroll shared by both tabs. A switch used to
  // keep the old offset, so tapping Past after scrolling Orders landed at
  // the OLDEST done orders — the opposite end from the order just done,
  // which is what Past is for (§17.1). Each tab remembers its own offset
  // and returns to it; a tab never visited yet opens at its top (0).
  // Plain scroll-to-top on every switch was rejected: it throws away the
  // clerk's place in Orders when they flip back (GLM 5.3).
  const scrollPos = useRef<{ orders: number; past: number }>({ orders: 0, past: 0 });
  // §113: the sliding tab pill is positioned from the active button's
  // measured box relative to the bone pill container (SlidingPill.tsx).
  const phoneNavRef = useRef<HTMLDivElement>(null);
  const switchTab = (next: "orders" | "past") => {
    scrollPos.current[tab] = window.scrollY;
    setTab(next);
  };
  useEffect(() => {
    const y = scrollPos.current[tab];
    if (window.scrollY !== y) window.scrollTo(0, y);
  }, [tab]);

  // Phone lists follow the same work order as the TV (Pass 16, §31):
  // Orders and Ready oldest first (what has waited longest is the
  // next job), Past most recent first (the order just done is the one
  // to verify or bring back). Store order is insertion order, not work
  // order — the phone used to show a weighing order (6 min, on the
  // scale) above an older incoming one (22 min) and Past oldest
  // first, so the most urgent
  // job and the most recent done order were both at the bottom.
  const waiting = store.orders.filter(o => o.status === 'incoming' || o.status === 'weighing').sort((a, b) => b.ageMin - a.ageMin)
  const ready = store.orders.filter(o => o.status === 'ready').sort((a, b) => b.ageMin - a.ageMin)
  const done = store.orders.filter(o => o.status === 'done').sort((a, b) => (a.doneMinAgo ?? 0) - (b.doneMinAgo ?? 0))

  const handleMarkDone = (id: string) => {
    store.setStatus(id, 'done')
  }

  const handleBringBack = (id: string) => {
    store.setStatus(id, 'ready')
  }

  const handleUndo = () => {
    store.undoLastDone()
  }

  return (
    <div className="min-h-screen bg-paper text-ink font-sans antialiased">
      <div className="max-w-[430px] mx-auto px-4 pb-32">
        {/* Header — Pass 71 (§86, Westin 11:55 MST): "PHONE REMOTE"
            is gone. The phone gets a proper header in the display
            face (Roboto Slab, the same face as the TV's ORDERS TODAY),
            logo + the app's name: "West Slope Scale Bot" — Westin's
            "West Slope Scale Bot App" without the redundant "App"
            (the logo already says West Slope, and it IS an app).
            Row 1 is brand + clock; row 2 is the connection status on
            its own line, dot + word as one unit (gap 6, measured 13
            before). Widths measured live at 390px: logo 76 + name
            19px (199px) + clock 53px = 348 of 356 — it fits, and the
            name never wraps (whitespace-nowrap). */}
        <header className="pt-3 pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 shrink-0 min-w-0">
              <img src="/brand-logo.png" alt="West Slope Farm & Ranch" width={76} className="h-auto shrink-0" />
              <span className="font-display font-black whitespace-nowrap shrink-0" style={{ fontSize: 19, color: "var(--color-ink)" }}>West Slope Scale Bot</span>
            </div>
            <span className="text-xs font-medium text-ink whitespace-nowrap shrink-0">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div className="mt-2 flex items-center">
            <OnlineStatus now={now} dotSize={11} fontSize={12} gap={6} />
          </div>
        </header>

        {/* Status summary — Pass 71 (§86, Westin 11:55 MST): this is
            the element Westin flagged under the header. It was a white
            thin-bordered .card with a green DONE numeral — a different
            card language from the TV and front desk. It now wears the
            TV ticket tokens: cream #E7E8E6, radius 10, no border, no
            shadow, both numerals maroon, ink text. (Identification:
            the coordinator read it off the Pass 70 phone shot — 5 TO
            PULL / 2 DONE / Oldest waiting 31 min. If Westin meant a
            different element he will say so at the next gallery.) */}
        <section className="mt-5">
          <div className="phone-ticket">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="tnum text-2xl font-bold" style={{ color: "var(--color-maroon)" }}>{waiting.length + ready.length}</span>
                <span className="text-[13px] font-label text-ink-soft uppercase">orders</span>
              </div>
              {/* Pass 11 (§24): the 3px vertical divider between TO PULL
                  and DONE was a rule on a card — the tell Westin killed
                  twice, rotated 90 degrees. Deleted, not hidden;
                  spacing (justify-between) does the separation. */}
              <div className="flex flex-col">
                <span className="tnum text-2xl font-bold" style={{ color: "var(--color-maroon)" }}>{done.length}</span>
                <span className="text-[13px] font-label text-ink-soft uppercase">done</span>
              </div>
            </div>
            {(waiting.length + ready.length) > 0 && (
              <p className="mt-3 text-[14px] text-ink-soft">
                Oldest waiting {Math.max(...[...waiting, ...ready].map((o) => o.ageMin))} min
              </p>
            )}
            {store.lastDone && (
              <div className="mt-4 flex w-full">
                <button
                  onClick={handleUndo}
                  className="btn btn-secondary w-full"
                  style={{ height: 56, whiteSpace: "normal", textAlign: "left" }}
                >
                  <Undo2 className="w-4 h-4 text-ink" />
                  Undo: {orderDisplayName(store.lastDone)} marked done by mistake?
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Orders — Orders tab only; Past tab is the done record. */}
        {/* §113: the tab content crossfades (220ms) while the pill below
            slides — one motion, two parts of it. The lists inside keep
            their own enter/exit (below), so a switch never replays
            every card. */}
        {tab === "orders" && (<motion.div {...fadeSlide}>
        <section className="mt-5">
          <h2 className="text-lg font-bold text-ink mb-2">Orders</h2>
          {waiting.length === 0 ? (
            <div className="empty-state" style={{ padding: 24, background: 'var(--color-cream-dark)' }}>
              No orders.
            </div>
          ) : (
            <AnimatePresence initial={false}>
            {waiting.map(order => (
              <motion.article key={order.id} {...cardEnter} className="phone-ticket mb-2">
                <div className="flex justify-between items-start mb-2">
                  <div>
                    <span className="text-[18px] font-bold text-ink">{orderDisplayName(order)}</span>
                  </div>
                  {isTestOrderId(order.id) && <TestBadge />}
                </div>
                {/* §26: per-feed pounds and dollars, never a summed
                    poundage. Only the dollars total. */}
                <p className="text-[16px] text-ink-soft mb-1">
                  {perFeedAmounts(order).map((l, i) => (
                    <span key={l.feedName}>
                      <span className="whitespace-nowrap">
                        {l.qtyLb} lbs {l.feedName} · {formatMoney(l.amount)}
                      </span>
                      {i < displayLines(order).length - 1 ? " " : ""}
                    </span>
                  ))}
                </p>
                <p className="text-[14px] text-ink-soft mb-2">
                  waiting {order.ageMin} min
                </p>
                {/* §26 re-review: on a single-feed order the per-feed
                    line already carries the amount, so a second total
                    line prints the same number twice on one card. The
                    total dollars show only when there is more than one
                    feed to add up. */}
                {displayLines(order).length > 1 && (
                  <p className="tnum text-[16px] font-semibold text-ink mb-3">
                    {formatMoney(orderCost(order))}
                  </p>
                )}
                {order.delivery || isMissed(order) || boardStatus(order) === "weighing" ? (
                  <div className="flex gap-2 mb-3">
                    {order.delivery && (
                      <span className="tag tag-delivery">
                        <Truck className="w-3 h-3 mr-1" />
                        Delivery
                      </span>
                    )}
                    {boardStatus(order) === "weighing" && (
                      <span className="tag tag-waiting">
                        On the scale
                      </span>
                    )}
                    {isMissed(order) && (
                      <span className="tag tag-attention">
                        <Clock className="w-3 h-3 mr-1" />
                        Missed
                      </span>
                    )}
                    {/* Pass 19 (§34): the tag is status only. The age
                        already sits one line above ("waiting N min") —
                        "Missed — 44 min" printed the same number twice
                        on one card, and 44 min is the order's age, not
                        how long it has been missed. One number per
                        surface, same rule as §26.4. */}
                  </div>
                ) : null}
                {/* Claim model killed (Westin 00:19 MST, §25): no Start
                    pulling, no Release. Mark done is the only action —
                    the ticket is the lock, first done wins. */}
                <button
                  onClick={() => handleMarkDone(order.id)}
                  disabled={order.status === 'done'}
                  className="btn btn-primary w-full"
                  style={{ height: 60 }}
                >
                  Mark done
                </button>
                {store.lastDone?.id === order.id && (
                  <div className="mt-3 card" style={{ borderRadius: 6, padding: 16 }}>
                    <p className="text-sm text-success">Marked done &mdash; {orderDisplayName(order)}. Undo?</p>
                    <button
                      onClick={handleUndo}
                      className="link-quiet"
                      style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 8px" }}
                    >
                      Undo
                    </button>
                  </div>
                )}
              </motion.article>
            ))}
            </AnimatePresence>
          )}
        </section>

        {/* Ready now */}
        <section className="mt-5">
          <h2 className="text-lg font-bold text-ink mb-2">Ready</h2>
          {ready.length === 0 ? (
            <div className="empty-state" style={{ padding: 24, background: 'var(--color-cream-dark)' }}>
              No orders ready.
            </div>
          ) : (
            <AnimatePresence initial={false}>
            {ready.map(order => (
              <motion.article key={order.id} {...cardEnter} className="phone-ticket mb-2">
                <div className="flex justify-between items-start mb-2">
                  <span className="text-[18px] font-bold text-ink">{orderDisplayName(order)}</span>
                  <span className="flex items-center gap-2">
                    {isTestOrderId(order.id) && <TestBadge />}
                    <PackageCheck className="w-4 h-4 text-success" />
                  </span>
                </div>
                {/* §26: per-feed pounds and dollars, never a summed
                    poundage. Only the dollars total. */}
                <p className="text-[16px] text-ink-soft mb-1">
                  {perFeedAmounts(order).map((l, i) => (
                    <span key={l.feedName}>
                      <span className="whitespace-nowrap">
                        {l.qtyLb} lbs {l.feedName} · {formatMoney(l.amount)}
                      </span>
                      {i < displayLines(order).length - 1 ? " " : ""}
                    </span>
                  ))}
                </p>
                <p className="text-[14px] font-semibold mb-3" style={{ color: "var(--color-success)" }}>
                  {order.delivery ? "Ready for delivery" : "Ready to pick up"} · waiting {order.ageMin} min
                </p>
                {/* Pass 21 (§36): a multi-feed Ready card printed its
                    per-feed dollars but no total — the Orders and Past
                    cards both show the total when there is more than one
                    feed to add up (§26.4), so the worker handing over a
                    ready order had to add the per-feed dollars by eye.
                    Same predicate, same line as Orders; single-feed
                    cards still show the amount once, on the per-feed
                    line. */}
                {displayLines(order).length > 1 && (
                  <p className="tnum text-[16px] font-semibold text-ink mb-3">
                    {formatMoney(orderCost(order))}
                  </p>
                )}
                {/* Pass 21 (§36): a ready delivery order read as a
                    pickup — no Delivery tag, and "Ready to pick up" on
                    a truck order. The TV ticket and the Orders card
                    both carry the tag; the Ready card is the same order
                    in a later state, so it carries the same tag, and
                    the status line above follows the order type. */}
                {order.delivery && (
                  <div className="flex gap-2 mb-3">
                    <span className="tag tag-delivery">
                      <Truck className="w-3 h-3 mr-1" />
                      Delivery
                    </span>
                  </div>
                )}
                <button
                  onClick={() => handleMarkDone(order.id)}
                  className="btn btn-primary w-full"
                  style={{ height: 60 }}
                >
                  Mark done
                </button>
              </motion.article>
            ))}
            </AnimatePresence>
          )}
        </section>
        </motion.div>)}

        {/* Past orders — the full record (Westin 23:20 MST: phone DEFINITELY
            shows past orders). Name + feed + total + amount + done time +
            Bring back, most recent first. */}
        {tab === "past" && (
        <motion.div {...fadeSlide}>
        <section className="mt-5">
          <h2 className="text-lg font-bold text-ink mb-2">Past orders</h2>
          {done.length === 0 ? (
            <div className="empty-state" style={{ padding: 24, background: 'var(--color-cream-dark)' }}>
              Nothing done yet today.
            </div>
          ) : (
          <>
          {/* Pass 18 (§33): the Past tab was a bare list — 22 done
              orders ran 4744px tall with no summary at all, so Westin
              verifying the day's rung-up work on the phone had to add
              up 22 cards by eye. The TV Done column has had "Today so
              far" + "Today by feed" since Pass 12 (§27); the phone is
              the full record (§17.1), so it gets the same ledger, same
              words, same rules: the day total is dollars only (§26 —
              pounds across feeds can never be added), the ledger sums
              pounds per feed only (aggregateByFeed, lib/data.ts, one
              source with the TV). The header card already shows the
              counts; this card answers the money question. */}
          <div className="phone-ticket mb-2" data-testid="past-summary">
            <div className="font-label font-black tracking-wide uppercase" style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>
              Today so far
            </div>
            <div className="tnum" style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: "var(--color-ink)" }}>
              {done.length} done · {formatMoney(done.reduce((s, o) => s + orderCost(o), 0))} rung up
            </div>
            <div className="font-label font-black tracking-wide uppercase" style={{ fontSize: 13, color: "var(--color-ink-soft)", marginTop: 12 }}>
              Today by feed
            </div>
            <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
              {aggregateByFeed(done).map((l) => (
                <div key={l.feedName} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 16 }}>
                  <span style={{ color: "var(--color-ink)" }}>{l.feedName}</span>
                  <span className="tnum" style={{ whiteSpace: "nowrap", color: "var(--color-ink-soft)" }}>
                    {l.qtyLb} lbs · {formatMoney(l.amount)}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <AnimatePresence initial={false}>
          {done.map(order => (
              <motion.article key={order.id} {...cardEnter} className="phone-ticket mb-2">
                <div className="flex items-center gap-2 mb-1">
                  <CheckCircle2 className="w-4 h-4 text-success" />
                  <span className="text-[18px] font-bold text-ink">{orderDisplayName(order)}</span>
                </div>
                {/* §26: per-feed pounds and dollars, never a summed
                    poundage. Only the dollars total. */}
                <p className="text-[16px] text-ink-soft mb-1">
                  {perFeedAmounts(order).map((l, i) => (
                    <span key={l.feedName}>
                      <span className="whitespace-nowrap">{l.qtyLb} lbs {l.feedName} · {formatMoney(l.amount)}</span>
                      {i < displayLines(order).length - 1 ? " " : ""}
                    </span>
                  ))}
                </p>
                {/* §26 re-review: same as Orders — a single-feed past
                    order already shows its amount on the per-feed line. */}
                {displayLines(order).length > 1 && (
                  <p className="tnum text-[16px] font-semibold text-ink mb-1">
                    {formatMoney(orderCost(order))}
                  </p>
                )}
                <p className="text-[14px] text-ink-soft mb-3">
                  done {order.doneMinAgo ?? 0} min ago
                </p>
                <button
                  onClick={() => handleBringBack(order.id)}
                  className="btn btn-secondary w-full"
                  style={{ height: 52 }}
                >
                  Bring back
                </button>
              </motion.article>
            ))}
          </AnimatePresence>
          </>
          )}
        </section>
        </motion.div>)}

        {/* Bottom note: static, never a sticky bar — a sticky bar covered
            the last card while scrolling. Safe-area padding stays. */}
        <div
          className="mt-6 px-4"
          style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <p className="text-[13px] text-ink-soft text-center">Changes here update the TV board right away.</p>
        </div>

        {/* Bottom note */}
        <footer className="mt-8 text-center pt-4">
          <p className="text-[12px] text-ink">(970) 874-7689 &middot; 551 W 5th St, Delta, CO</p>
          <p className="text-[12px] text-ink-soft mt-2"><a href="/privacy" className="link-quiet">Privacy</a></p>
          <p className="text-[12px] text-ink-soft mt-2">&copy; 2026 West Slope Farm &amp; Ranch Delta <span className="phone-copy-sep">&middot;</span> Developed by Kropf Technologies</p>
        </footer>
      </div>

      {/* Bottom nav: Orders / Past. Fixed, thumb-sized, safe-area padded. */}
      <nav
        className="fixed bottom-0 inset-x-0 z-50"
        style={{ background: "var(--color-paper)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        aria-label="Phone sections"
      >
        <div className="max-w-[430px] mx-auto px-4 py-3">
          <div ref={phoneNavRef} className="flex gap-2" style={{ position: "relative", background: "var(--color-bone)", borderRadius: 999, padding: 4 }}>
            {/* §113: one pill for the bottom nav, positioned from the
                active button's measured box (see SlidingPill.tsx). */}
            <TabPill containerRef={phoneNavRef} activeKey={tab} />
            <button
              data-pill-key="orders"
              onClick={() => switchTab("orders")}
              aria-current={tab === "orders" ? "page" : undefined}
              className="flex-1 font-label font-bold"
              style={{
                position: "relative",
                height: 52,
                borderRadius: 999,
                fontSize: 16,
                background: "transparent",
                color: tab === "orders" ? "var(--color-white)" : "var(--color-ink-soft)",
                transition: "color 200ms ease-out",
              }}
            >
              <span style={{ position: "relative", zIndex: 1 }}>Orders{waiting.length + ready.length > 0 ? ` (${waiting.length + ready.length})` : ""}</span>
            </button>
            <button
              data-pill-key="past"
              onClick={() => switchTab("past")}
              aria-current={tab === "past" ? "page" : undefined}
              className="flex-1 font-label font-bold"
              style={{
                position: "relative",
                height: 52,
                borderRadius: 999,
                fontSize: 16,
                background: "transparent",
                color: tab === "past" ? "var(--color-white)" : "var(--color-ink-soft)",
                transition: "color 200ms ease-out",
              }}
            >
              <span style={{ position: "relative", zIndex: 1 }}>Past orders{done.length > 0 ? ` (${done.length})` : ""}</span>
            </button>
          </div>
        </div>
      </nav>
    </div>
  )
}
