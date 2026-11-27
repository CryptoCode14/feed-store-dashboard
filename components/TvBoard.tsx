"use client";

// TV board, LIGHT MODE rebuild (DESIGN.md §17, Westin 2026-11-24 23:20 MST).
// Dark TV is dead. Foundation, from real KDS research (Toast, Volcora,
// UniKDS, ideku, Plaum): light board, dark ink on paper (WCAG AA 4.5:1,
// dark-on-light reads better at distance), a compact grid so many tickets
// fit at once (UniKDS: 5x2 = 10 orders on 1920x1080), oldest top-left,
// quantity first ("260 lbs Feed 11"), and a DONE column
// (Plaum's fourth-column pattern) so Westin can verify completed
// orders on the TV. The status counts strip that used to sit under
// the header is GONE (Pass 68, §83, Westin: no need for those
// counts) — the footer carries the counts now ("5 orders · oldest
// waiting 31 min · 2 done"). Status is WORDS plus tags — never a
// left or top border, never a rule on a card (Westin: the top border
// is the same AI tell as the left border was). Separation is tone +
// spacing only. NEXT UP is the one bold idea: a solid maroon ticket,
// everything else a warm tint on paper. Delivery tickets wear the
// pale brass wash plus the DELIVERY tag (Pass 68, §83) — the wash
// is the at-a-glance signal, the tag is the word that names it,
// same doubling as missed (wash + MISSED word + maroon time).

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useStore } from "../lib/store";
import { EASE_BRAND, cardEnter } from "../lib/motion";
import { playChime, stopChime, unlockChime } from "../lib/chime";
import { Order, orderCost, money, isMissed, newlyMissed, boardStatus, aggregateByFeed, displayLines, type PerFeedAmount } from "../lib/data";
import { isTestOrderId } from "../lib/testMode";
import { TestBadge } from "./TestBadge";
import { Truck } from "lucide-react";
import OnlineStatus from "./OnlineStatus";

const GRID_SLOTS = 12; // 4 columns x 3 rows of open tickets
// DONE_COL_MAX is gone (Pass 16, §31): the Done column no longer shows
// a fixed 6 entries — its content is budgeted to the rows the grid
// uses (4 / 2 / 1 entries, ledger 5 / 3 / 0 rows). A fixed 6 overflowed
// the column and printed over the footer at rush.

export default function TvBoard() {
  const store = useStore();
  const [now, setNow] = useState(new Date());
  const [flashIds, setFlashIds] = useState<ReadonlySet<string>>(new Set());
  const prevOrderIdsRef = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearInterval(t);
    };
  }, []);

  const orders = store.orders;

  const hydratedSeenRef = useRef(false);
  const flashTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const prev = prevOrderIdsRef.current;
    const current = new Set(orders.map((o) => o.id));
    if (!store.hydrated) {
      prevOrderIdsRef.current = current;
      return;
    }
    if (!hydratedSeenRef.current) {
      hydratedSeenRef.current = true;
      prevOrderIdsRef.current = current;
      return;
    }
    const arrived = orders.map((o) => o.id).filter((id) => !prev.has(id));
    if (arrived.length > 0) {
      playChime(store.settings.soundOn);
      setFlashIds((old) => new Set([...old, ...arrived]));
      arrived.forEach((id) => {
        const old = flashTimersRef.current.get(id);
        if (old) clearTimeout(old);
        flashTimersRef.current.set(
          id,
          setTimeout(() => {
            flashTimersRef.current.delete(id);
            setFlashIds((prevSet) => {
              const next = new Set(prevSet);
              next.delete(id);
              return next;
            });
          }, 900)
        );
      });
    }
    prevOrderIdsRef.current = current;
  }, [orders, store.settings.soundOn, store.hydrated]);

  useEffect(
    () => () => {
      stopChime();
      flashTimersRef.current.forEach((t) => clearTimeout(t));
      flashTimersRef.current.clear();
    },
    []
  );

  // MISSED transition chime: seed on first hydrated render, then chime
  // once per order the moment it crosses 15 min. Never on load, never twice.
  const prevMissedRef = useRef<Order[] | null>(null);
  useEffect(() => {
    if (!store.hydrated) return;
    if (prevMissedRef.current === null) {
      prevMissedRef.current = orders;
      return;
    }
    const crossed = newlyMissed(prevMissedRef.current, orders);
    prevMissedRef.current = orders;
    if (crossed.length > 0) playChime(store.settings.soundOn);
  }, [orders, store.settings.soundOn, store.hydrated]);

  const clock = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const date = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

  const byStatus = (status: Order["status"]) => orders.filter((o: Order) => o.status === status);
  const openOrders = [...byStatus("incoming"), ...byStatus("weighing"), ...byStatus("ready")].sort((a, b) => b.ageMin - a.ageMin);
  const doneOrders = byStatus("done").sort((a, b) => (a.doneMinAgo ?? 0) - (b.doneMinAgo ?? 0));
  // Pass 12 (§27): the Done column's middle was ~450px of tinted
  // breathing room — the list ended, the summary was pinned to the
  // foot, and the void sat BETWEEN two content blocks (the worst
  // kind of empty: it reads as unfinished, not calm). The summary
  // now follows the list directly, and a real "Today by feed"
  // ledger fills the middle: pounds summed PER FEED only (same
  // feed, same price — legal under §26), so Westin can verify the
  // day's rung-up work feed by feed. Whatever tinted space is left
  // sits BELOW all content, as bottom breathing room. The column
  // still spans the full grid height (Pass 11, flush right edge).
  // Today by feed: aggregate every done order's per-feed lines by
  // feed name (aggregateByFeed, lib/data.ts — one source, shared
  // with the phone Past tab since Pass 18, §33). Pounds add up only
  // within one feed (same price); dollars are the only number that
  // sums across feeds (§26).
  const todayByFeed = aggregateByFeed(doneOrders);
  const oldestWaitMin = openOrders.length > 0 ? Math.max(...openOrders.map((o) => o.ageMin)) : 0;
  // Pass 68 (§83, Westin): the status counts strip is gone, so the
  // per-status counts it carried (NEW / READY / ON THE SCALE /
  // MISSED / DONE) are gone with it — no count variables survive
  // here. The footer carries the only counts left: open orders,
  // oldest wait, done. oldestWaitMin still feeds the footer.
  const shownOpen = openOrders.slice(0, GRID_SLOTS);
  const overflowCount = openOrders.length - shownOpen.length;
  // DENSITY LOCK (Pass 13, §28, Westin 2026-11-25 00:34 MST): the TV
  // cards kept getting BIGGER every round — first round fit 9, now
  // down to 6. The causes, in order: Pass 10 reflowed a 5-order queue
  // to 3 columns (3+2) and grew the type as the board got quieter
  // (wait 44/56/64px); Pass 11 made rows 1fr so tickets stretched to
  // ~380px. Westin liked the first size. So: 4 columns ALWAYS, fixed
  // 250px rows (the 0633 size), base type ALWAYS — no reflow, no
  // stretch, no quiet-board growth. 12 open tickets fit at rush
  // (4 columns x 3 rows). These numbers are LOCKED: a future pass
  // that changes them needs Westin's say-so first, and the lock test
  // in TvBoard.test.tsx fails if they drift. A short queue shows
  // OPEN outlines for the empty slots in its rows, and the clear band
  // below the grid (not a stretched ticket) carries the caught-up
  // message — the board reads as room for more, not wasted space.
  const cols = 4;
  const rowsUsed = shownOpen.length === 0 ? 1 : Math.min(3, Math.ceil(shownOpen.length / cols));
  // Pass 16 (§31): the grid never drops below 2 rows. The Done column
  // needs a minimum height to hold a header + one entry + Today so
  // far; at 1 row its box is 250px and the content is ~320px, so it
  // overflowed on any quiet board. A 2-row minimum keeps the column
  // usable and the short queue reads as room for more, the same
  // language as the OPEN outlines. Density lock untouched: still 4
  // columns, still fixed 250px rows.
  const gridRows = Math.max(rowsUsed, 2);
  const emptySlots = gridRows * cols - shownOpen.length;
  // Pass 16 (§31): DONE-COLUMN BUDGET, in lines. Measured in a real
  // browser across 8 open/done states, not guessed: the column box is 514px
  // with 2 grid rows, 778px with 3 rows, while its content was header
  // 36 + ~91px per done entry + Today-so-far 87 + ledger 86 (2 feeds)
  // to 180 (5 feeds). It overflowed by 206px with just 2 open + 2
  // done, and by 435px with 5 open + 6 done — at rush the ledger
  // printed OVER the footer ("Feed 7 290 lbs · $92.80"
  // colliding with "12 to pull · oldest waiting 40 min · 9 done").
  // A fixed entry count cannot be right: a 3-feed done entry is two
  // lines taller than a 1-feed one. So the budget counts lines —
  // one line is ~24px, the fixed overhead (header, padding, margins,
  // Today so far) is ~240px, leaving 11 lines at 2 rows and 22 at 3.
  // An entry costs 3 lines + 1 per feed; the "+N more done" note
  // costs 2 lines; the ledger costs 1 heading line + 1 per row, and
  // a rollup line when feeds are hidden. Preference, in order: the
  // most recent entries that still leave room for the FULL ledger;
  // if no entry count leaves room, the most entries that leave room
  // for at least one ledger row plus the rollup. Anything hidden is
  // NAMED, never silently clipped (Pass 15 rule, applied to done
  // work too). GLM 5.3 picked this adaptive budget over moving the
  // ledger to the clear band (location would go unstable) and over
  // compacting the entries (legibility is the job).
  const BOX_LINES = gridRows === 3 ? 22 : 11;
  const budgetDone = () => {
    const maxEntries = gridRows === 3 ? 4 : 2;
    const entryLines = (o: Order) => 3 + displayLines(o).length;
    const ledgerCost = (rows: number, rollup: boolean) => 1 + rows + (rollup ? 1 : 0);
    for (let n = Math.min(doneOrders.length, maxEntries); n >= 1; n--) {
      const entries = doneOrders.slice(0, n);
      const cost = entries.reduce((s, o) => s + entryLines(o), 0) + (doneOrders.length > n ? 2 : 0);
      if (cost + ledgerCost(todayByFeed.length, false) <= BOX_LINES) {
        return { entries, hiddenDone: doneOrders.length - n, ledgerRows: todayByFeed, hiddenLedger: [] as PerFeedAmount[] };
      }
    }
    for (let n = Math.min(doneOrders.length, maxEntries); n >= 1; n--) {
      const entries = doneOrders.slice(0, n);
      const cost = entries.reduce((s, o) => s + entryLines(o), 0) + (doneOrders.length > n ? 2 : 0);
      const room = BOX_LINES - cost - 1; // ledger heading
      const rows = Math.max(0, Math.min(todayByFeed.length, room - 1)); // leave 1 line for the rollup
      if (rows >= 1 || todayByFeed.length === 0) {
        return { entries, hiddenDone: doneOrders.length - n, ledgerRows: todayByFeed.slice(0, rows), hiddenLedger: todayByFeed.slice(rows) };
      }
    }
    return { entries: doneOrders.slice(0, 1), hiddenDone: Math.max(0, doneOrders.length - 1), ledgerRows: [] as PerFeedAmount[], hiddenLedger: todayByFeed };
  };
  const { entries: shownDone, hiddenDone: hiddenDoneCount, ledgerRows: shownLedger, hiddenLedger } = budgetDone();
  const hiddenLedgerAmount = hiddenLedger.reduce((s, l) => s + l.amount, 0);
  // Locked base type (the 0633 sizes): names 32/34px, feed 22px,
  // wait 44px, tags 18px. No typeScale — a quiet board does not get
  // bigger glyphs, it gets OPEN slots and a clear band.
  const nameSize = 32;
  const nextUpNameSize = 34;
  const feedSize = 22;
  const waitSize = 44;
  const tagSize = 18;

  const customerLabel = (o: Order) =>
    o.customerName === `Customer ${o.customerNumber}` ? `Customer ${o.customerNumber}` : `${o.customerName} #${o.customerNumber}`;

  // Feed lines, quantity first (KDS rule), one feed per line (Pass 14,
  // §29): joining them with "·" into one wrapping string split a
  // quantity from its feed name mid-phrase ("145 lbs" ended line 1,
  // a feed name started line 2 on a multi-feed ticket). Every other
  // screen lists feeds one per line (§26); the TV does now too.
  // Per-feed only (Westin 00:21 MST, §26): pounds across feeds are
  // never added up — no "Total 400 lbs" suffix. Each feed is priced
  // on its own, so a summed poundage would be a wrong ring-up number.
  // Pass 51 (§66): displayLines — a weighed ticket shows what was
  // actually weighed, an unweighed one what was ordered.
  const feedLines = (o: Order) => (
    <>
      {displayLines(o).map((l) => (
        <div key={l.feedName}>
          <span style={{ whiteSpace: "nowrap" }}>
            {l.qtyLb} lbs {l.feedName}
          </span>
        </div>
      ))}
    </>
  );

  // Pass 14 (§29): an order ON the scale is not WAITING — a worker
  // already has the barrel on the scale. "ON THE SCALE", not "AT":
  // a rancher says the barrel is ON the scale. Precedence lives in
  // boardStatus (lib/data.ts): READY, MISSED, ON THE SCALE, WAITING.
  const statusWord = (o: Order) => {
    const s = boardStatus(o);
    return s === "ready" ? "READY TO GO" : s === "missed" ? "MISSED" : s === "weighing" ? "ON THE SCALE" : "WAITING";
  };

  return (
    <main
      className="bg-paper text-ink font-sans flex flex-col h-screen overflow-hidden px-10 py-4"
      onPointerDown={unlockChime}
      onKeyDown={unlockChime}
    >
      <header className="flex items-center justify-between gap-8">
        <div className="flex items-center gap-6">
          <img src="/brand-logo.png" alt="West Slope Farm & Ranch" width={190} height={105} className="block h-auto" />
          <h1 className="text-[44px] font-display font-black tracking-tight leading-none" style={{ color: "var(--color-ink)" }}>
            ORDERS TODAY
          </h1>
        </div>
        <div className="flex items-baseline gap-8">
          <OnlineStatus now={now} />
          <div className="text-right">
            <div className="text-[52px] font-black tnum leading-none">{clock}</div>
            <div className="mt-1 text-[20px]" style={{ color: "var(--color-ink-soft)" }}>{date}</div>
          </div>
        </div>
      </header>

      {/* Pass 68 (§83, Westin): the status counts strip is REMOVED —
          the whole row (TO PULL / NEW / READY / ON THE SCALE / MISSED
          / DONE / OLDEST). Westin: no need for those counts. The DONE
          column stays, the ticket status badges stay, and the footer
          carries the counts ("N orders · oldest waiting M min · D
          done"). Nothing replaces the strip; the grid starts under
          the header and the freed ~71px stays as board slack (§28
          lock: no 4th row, cards do not grow). */}

      {/* The queue: a compact grid, 4 ticket columns plus a narrow Done
          column, up to 3 rows — 12 open tickets fit on screen at once
          (UniKDS grid: 5x2 = 10 on 1920x1080); oldest top-left,
          row-major so the eye reads left to right. DENSITY LOCK (§28):
          4 columns always, fixed 250px rows, base type always. Empty
          slots in a used row are drawn as outlines, so a short queue
          reads as room for more, not wasted space. When the queue is
          short the clear band below the grid says so in words — the
          Pass 6 band, restored — so the space below the grid says
          "caught up" instead of sitting dead. */}
      {/* Pass 71 (§86, Westin 11:55 MST): the tickets sat flush under
          the header — measured 0px header-bottom to grid-top, the top
          row almost touching the logo. 28px of breathing room here.
          The section is flex-1, so the gap comes out of the board's
          slack below the grid, not out of the footer: at rush the
          footer still lands at y=996 with the grid 778px tall, and
          the density lock is untouched (4 cols, 250px rows, 514px
          grid on a quiet board). */}
      <section className="flex-1 min-h-0 flex flex-col" style={{ marginTop: 28 }}>
      <div
        className="grid"
        style={{ gridTemplateColumns: `repeat(${cols}, 1fr) 300px`, gridTemplateRows: `repeat(${gridRows}, 250px)`, gap: 14 }}
      >
        {/* §113: Motion owns the tickets now — mount (staggered, the
            §1 spec: 220ms, 60ms steps, capped at 5), layout (a ticket
            sliding to its new slot when NEXT UP changes, instead of
            jumping), and exit (marked done fades out instead of
            vanishing). popLayout pulls a leaving ticket out of the
            grid flow at once, so the empty slot appears under it
            instead of the row jumping. The old .ticket-enter CSS
            keyframe is deleted: its fill mode ("both") kept overriding
            Motion's inline transform forever, which would have frozen
            every layout and exit animation. The gold flash stays CSS
            (.new-flash, box-shadow only — no conflict with Motion's
            transform/opacity). */}
        <AnimatePresence mode="popLayout">
        {shownOpen.map((o, qi) => {
          const missed = isMissed(o);
          const isNew = o.ageMin <= 5;
          const isNextUp = qi === 0;
          const timeColor = isNextUp
            ? "var(--color-bone)"
            : missed
              ? "var(--color-maroon-dark)"
              : "var(--color-ink)";
          const statusColor = isNextUp
            ? "var(--color-bone)"
            : o.status === "ready"
              ? "var(--color-success)"
              : missed
                ? "var(--color-maroon-dark)"
                : boardStatus(o) === "weighing"
                  ? "var(--color-ink)"
                  : "var(--color-ink-soft)";
          return (
            <motion.article
              key={o.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.15, ease: EASE_BRAND } }}
              transition={{ duration: 0.22, ease: EASE_BRAND, delay: Math.min(qi, 5) * 0.06 }}
              className={`flex flex-col justify-between min-h-0${flashIds.has(o.id) ? " new-flash" : ""}`}
              style={{
                // Pass 68 (§83, Westin): a delivery ticket wears the
                // pale brass wash so the crew sees at a glance it goes
                // on the trailer for the delivery guy — the DELIVERY
                // tag below still names it in words. Precedence:
                // NEXT UP maroon wins (the one bold idea); delivery
                // wash beats the missed wash; a missed delivery still
                // says MISSED twice over (maroon wait time + status
                // word). Bag and bulk orders are the same — no tag,
                // no tint; the feed name and pounds say what it is.
                backgroundColor: isNextUp ? "var(--color-nextup-bg)" : o.delivery ? "var(--color-delivery-wash)" : missed ? "var(--color-wash)" : "var(--color-cream)",
                borderRadius: 10,
                padding: "18px 20px",
                color: isNextUp ? "var(--color-bone)" : "var(--color-ink)",
              }}
            >
              <div>
                <div className="flex items-baseline gap-3 flex-wrap">
                  <span className="tnum font-black shrink-0 leading-none" style={{ fontSize: 26, color: isNextUp ? "var(--color-bone)" : "var(--color-ink-soft)" }}>
                    {String(qi + 1).padStart(2, "0")}
                  </span>
                  <span className="font-black tnum leading-none truncate" style={{ fontSize: isNextUp ? nextUpNameSize : nameSize }}>
                    {customerLabel(o)}
                  </span>
                </div>
                <div className="flex gap-2 flex-wrap" style={{ marginTop: 2 }}>
                  {isTestOrderId(o.id) && <TestBadge fontSize={16} inverse={isNextUp} />}
                  {isNextUp && (
                    <span className="tag shrink-0" style={{ background: "var(--color-bone)", color: "var(--color-brand)", fontSize: tagSize, padding: "2px 14px" }}>
                      NEXT UP
                    </span>
                  )}
                  {/* Pass 88 (§102): no NEW pill on the NEXT UP
                      ticket. NEXT UP + NEW + DELIVERY wrapped the tags
                      to two rows and the 3-feed ticket overflowed its
                      250px card by 64px. NEW adds nothing here — the
                      wait time printed below already says "3 min" —
                      so the first ticket carries at most NEXT UP +
                      DELIVERY on one row. NEW stays on every other
                      ticket, where it marks a just-arrived order
                      apart from older ones in the queue. */}
                  {isNew && !isNextUp && (
                    <span className="tag shrink-0" style={{ background: "var(--color-ink)", color: "var(--color-paper)", fontSize: tagSize, padding: "2px 14px" }}>
                      NEW
                    </span>
                  )}
                  {o.delivery && (
                    <span className="tag tag-delivery flex items-center gap-2 shrink-0" style={{ fontSize: tagSize, padding: "2px 14px", ...(isNextUp ? { background: "var(--color-bone)", color: "var(--color-brass)" } : {}) }}>
                      <Truck size={16} strokeWidth={2} />
                      DELIVERY
                    </span>
                  )}
                  {/* Pass 69 (§84): on a NEXT UP ticket the brass pill
                      is 1.27:1 against the maroon — the shape melts in
                      and only the white letters carry the delivery
                      fact (probe69 close-up). The tag inverts like
                      the NEXT UP pill: bone background (7.98:1 shape
                      separation from maroon), brass text (6.3:1 on
                      bone), so the delivery signal pops the same way.
                      Size and wording unchanged — no lock touched. */}
                  {/* Pass 19 (§34): no MISSED pill here. The ticket
                      already says MISSED once, as the bottom-right status
                      word, on top of the wash tint and the maroon wait
                      time — a pill under the name was the same fact a
                      second time. Tags carry facts the status word does
                      not: NEW, DELIVERY, NEXT UP. */}
                  {/* Claim model killed (Westin 00:19 MST, §25): no
                      PULLING tag. The ticket is the lock; Mark done is
                      the only action. */}
                </div>
              </div>
              {/* Pass 88 (§102): the feed block's breathing room
                  was 12px top and bottom, and the wait row sat 12px
                  below it — on a 3-feed ticket with a tag row that
                  pushed the 44px wait time 25px past the card's
                  250px bottom edge, over the row below. Padding 4px
                  and a 4px wait margin buy the room back; short
                  tickets are unchanged (the auto margins absorb it),
                  and no type size or the locked 18px card padding
                  moves.
                  Pass 96 (§110): the last theoretical overflow is
                  real — a 5-feed ticket overflows 53-54px (scroll
                  303-304, wait row at 299-300). The Pass 88 cuts
                  cannot absorb a fifth feed line, so the spacing
                  goes further, still no type size moves: feed-block
                  padding 4px → 0, wait margin 4 → 0, tag-row margin
                  6 → 2, tag vertical padding 4 → 2, the number span
                  and the status word get leading-none (their default
                  line-heights inflated the name row 40 → 34 and the
                  wait row 47 → 44), and the feed lines tighten from
                  1.375 to 1.1 — glyphs unchanged at 22px, the rows
                  just sit closer, the way a printed ticket list
                  does. The `leading-snug` class stays on the feed
                  block: it is the density-lock test's hook (it
                  asserts 22px), the inline lineHeight overrides it.
                  After: every ticket's wait row ends at 232 — the
                  5-feed ticket included, with ~5px of slack — and
                  the 1-feed cards are byte-identical (232, as
                  before). */}
              <div className="font-medium leading-snug" style={{ fontSize: feedSize, lineHeight: 1.1, marginTop: "auto", marginBottom: "auto", padding: "0" }}>
                {feedLines(o)}
              </div>
              <div className="flex items-baseline justify-between gap-4" style={{ marginTop: 0 }}>
                <span className="tnum font-display font-black leading-none" style={{ fontSize: waitSize, color: timeColor, letterSpacing: "-0.02em" }}>
                  {o.ageMin} min
                </span>
                <span className="font-label font-bold tracking-wide leading-none" style={{ fontSize: 18, color: statusColor }}>
                  {statusWord(o)}
                </span>
              </div>
            </motion.article>
          );
        })}
        </AnimatePresence>
        {Array.from({ length: emptySlots }).map((_, i) => (
          <div
            key={`empty-${i}`}
            className="flex items-center justify-center min-h-0"
            style={{ border: "2px dashed var(--color-line)", borderRadius: 10 }}
            aria-hidden="true"
          >
            <span className="font-label font-bold tracking-wide uppercase" style={{ fontSize: 20, color: "var(--color-ink-soft)", opacity: 0.6 }}>
              Open
            </span>
          </div>
        ))}

        {/* Done column: the most recent done tickets, so Westin can verify
            on the TV that an order was done right. The full record lives
            on the phone's Past screen. Pass 11 (§24): the column spans
            all grid rows, so it ends flush with the tickets instead of
            stopping halfway down the board as a short stub (defect 2).
            Pass 12 (§27): the summary is NOT pinned to the foot — that
            left ~450px of tinted void between the list and the summary.
            It follows the list directly, and a Today-by-feed ledger
            fills the middle with real verification content. Tone +
            spacing only, no rule/border. */}
        <aside
          className="flex flex-col min-h-0"
          style={{ gridColumn: cols + 1, gridRow: `1 / ${gridRows + 1}`, alignSelf: "stretch", backgroundColor: "var(--color-bone)", borderRadius: 10, padding: "18px 20px" }}
          aria-label="Done orders"
        >
          <div className="flex items-baseline justify-between">
            <span className="font-label font-black tracking-wide uppercase" style={{ fontSize: 24, color: "var(--color-success)" }}>
              Done
            </span>
            <span className="tnum font-black" style={{ fontSize: 24 }}>{doneOrders.length}</span>
          </div>
          {/* Pass 20 (§35): at 0 done there is no "No orders done
              yet" sentence — the fact is already carried twice (DONE 0
              in the header, and "0 done" in the
              Today-so-far summary, the same words the column uses at
              every other count and the phone Past tab uses too). The
              entries area is just empty until the first done lands. */}
          {doneOrders.length > 0 && (
            <div className="flex flex-col gap-4" style={{ marginTop: 14 }}>
              {/* Pass 16 (§31): the column shows only the budgeted
                  number of recent done entries (4 / 2 / 1 by rows
                  used) — the full list overflowed the fixed-height
                  column and printed over the footer. Hidden done
                  orders are named below, never silently dropped. */}
              {/* §113: a done entry slides in at the top of the Done
                  column when its order is marked done — the TV's
                  confirmation that the work registered. initial={false}:
                  loading the board never replays the whole column, only
                  an entry that arrives after mount animates. */}
              <AnimatePresence initial={false}>
              {shownDone.map((o) => (
                <motion.div key={o.id} {...cardEnter}>
                  <div className="font-bold leading-tight" style={{ fontSize: 22 }}>{customerLabel(o)}</div>
                  {/* Pass 14 (§29): one feed per line here too — the
                      joined "·" string could split a quantity from its
                      feed name mid-phrase on a multi-feed done order.
                      Pass 51 (§66): displayLines — a done order that
                      was weighed rings up on what was actually weighed,
                      so the entry and the ledger (all orderCost /
                      aggregateByFeed, same source) agree to the cent.
                      The "Today so far" line carries the count only
                      now (§115), not the day total. */}
                  <div style={{ fontSize: 18, color: "var(--color-ink-soft)", marginTop: 2 }}>
                    {displayLines(o).map((l) => (
                      <div key={l.feedName}>
                        <span style={{ whiteSpace: "nowrap" }}>
                          {l.qtyLb} lbs {l.feedName}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="tnum" style={{ fontSize: 16, color: "var(--color-success)", marginTop: 2 }}>
                    done {o.doneMinAgo ?? 0} min ago · {money(orderCost(o))}
                  </div>
                </motion.div>
              ))}
              </AnimatePresence>
              {/* Pass 16 (§31): hidden done orders are named, Pass 15
                  style — the Done column header count already includes
                  them, so the line says where the rest of the record
                  lives instead of looking additive. */}
              {hiddenDoneCount > 0 && (
                <div style={{ fontSize: 16, color: "var(--color-ink-soft)" }}>
                  <strong style={{ color: "var(--color-success)" }}>+{hiddenDoneCount} more done</strong>
                  {" — full record on the phone Past tab"}
                </div>
              )}
            </div>
          )}
          {/* Today so far follows the list directly (Pass 12, §27):
              pinning it to the foot left a dead middle. Under it, the
              Today-by-feed ledger: pounds summed per feed only, so
              Westin can verify the day's work feed by feed. */}
          <div style={{ marginTop: 16 }}>
            <div className="font-label font-black tracking-wide uppercase" style={{ fontSize: 15, color: "var(--color-ink-soft)" }}>
              Today so far
            </div>
            {/* Today so far (§115): the count only, no dollars. The
                day total used to read here ("2 done · $87.30 rung
                up"), but the money already lives on every done entry
                ("done X min ago · $Y") and in the Today-by-feed
                ledger below, so the line was the third rendering of
                the same dollars. Pounds across feeds still cannot be
                added (§26) — the count is the only day number that
                sums across feeds without a price. The phone Past tab
                keeps its own dollars total. */}
            <div className="tnum" style={{ fontSize: 20, fontWeight: 700, marginTop: 6, color: "var(--color-ink)" }}>
              {doneOrders.length} done
            </div>
            <div style={{ fontSize: 16, color: "var(--color-ink-soft)", marginTop: 4 }}>
              Next delivery Tuesday {store.settings.tuesdayShowTime}
            </div>
          </div>
          {todayByFeed.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div className="font-label font-black tracking-wide uppercase" style={{ fontSize: 15, color: "var(--color-ink-soft)" }}>
                Today by feed
              </div>
              <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                {shownLedger.map((l) => (
                  <div key={l.feedName} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 17 }}>
                    <span style={{ color: "var(--color-ink)" }}>{l.feedName}</span>
                    <span className="tnum" style={{ whiteSpace: "nowrap", color: "var(--color-ink-soft)" }}>
                      {l.qtyLb} lbs · {money(l.amount)}
                    </span>
                  </div>
                ))}
                {/* Pass 16 (§31): the ledger is budgeted too — feeds
                    beyond the shown rows fold into one rollup line
                    that carries dollars only. Pounds across feeds can
                    never be added (§26), so the rollup names no
                    poundage at all; the dollars are the exact sum of
                    the hidden feeds. */}
                {hiddenLedger.length > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 17 }}>
                    <span style={{ color: "var(--color-ink)" }}>+{hiddenLedger.length} more feeds</span>
                    <span className="tnum" style={{ whiteSpace: "nowrap", color: "var(--color-ink-soft)" }}>
                      {money(hiddenLedgerAmount)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
      {/* Clear band, restored (Pass 13, §28 — the 0633 board Westin
          liked had it): on a short queue the space below the compact
          grid says "caught up" in words, as a real content block, not
          a stretched ticket and not one quiet line floating in a void
          (§23.1 defect 3 was a lone line; this is a bold heading plus
          a subline). Hidden at rush (3 rows used) — there is no room
          and no need. The delivery line is NOT repeated here; it lives
          in the Done summary (Pass 8 duplication lesson). */}
      {rowsUsed < 3 && (
        <div style={{ marginTop: 28 }}>
          <div className="font-display font-black tracking-wide uppercase" style={{ fontSize: 26, color: "var(--color-ink)" }}>
            Board is clear beyond these orders
          </div>
          <div style={{ fontSize: 20, color: "var(--color-ink-soft)", marginTop: 4 }}>
            All caught up for now
          </div>
        </div>
      )}
      </section>

      <footer className="font-sans tnum" style={{ color: "var(--color-ink-soft)", paddingTop: 12 }}>
        <div className="text-[20px] flex justify-between gap-8">
          <span>(970) 874-7689 · 551 W 5th St, Delta, CO</span>
          <span>
            {/* Pass 68 (§83, Westin): the section is "Orders" now, not
                "To Pull" — the strip that carried that name is gone.
                The footer is the one place the open count is named,
                so it says "N orders" and the overflow line counts
                against it in the same words. */}
            {openOrders.length} orders · oldest waiting {oldestWaitMin} min · {doneOrders.length} done
          {/* Pass 15 (§30): overflow used to whisper "+N more" in quiet
              20px ink-soft at the end of this line — the board hid work
              and the only reconciliation was the smallest text on the
              screen. The hidden orders are the newest; the footer's
              Orders count already includes them, so the footer says so
              in bold maroon, in words that cannot misread as 15+3=18.
              Pass 68 (§83): "TO PULL" became "Orders" with the strip
              removal — the count itself is unchanged. */}
          {overflowCount > 0 && (
            <>
              {" · "}
              <strong style={{ color: "var(--color-maroon-dark)" }}>
                +{overflowCount} more — newest not shown, already counted in the {openOrders.length} orders
              </strong>
            </>
          )}
          </span>
        </div>
        {/* Pass 50 (§65.7): the site address ("551 W 5th St", not "Fifth
            St") plus the copyright / developed-by line, as a quiet second
            line — same footer, no new border, no layout change to the
            ticket grid above it. */}
        <div style={{ fontSize: 14, marginTop: 4 }}>© 2026 West Slope Farm &amp; Ranch Delta · Developed by Kropf Technologies</div>
      </footer>
    </main>
  );
}
