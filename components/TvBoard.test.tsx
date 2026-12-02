import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, within } from "@testing-library/react";
import TvBoard from "./TvBoard";
import { StoreProvider, useStore, LS_KEY, type Store } from "../lib/store";
import { DEFAULT_SETTINGS } from "../lib/data";
import { TEST_ORDERS as INITIAL_ORDERS, TEST_FEEDS as PLACEHOLDER_FEEDS, fixtureState } from "../tests/fixtures";

let captured: Store | null = null;
function Probe({ children }: { children: React.ReactNode }) {
  captured = useStore();
  return <>{children}</>;
}

beforeEach(() => {
  // Fixture board, seeded like the old module defaults: the live app
  // starts empty, so tests that need a populated board seed it here
  // (tests/fixtures.ts — test data only, never shipped).
  localStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
  captured = null;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("TvBoard new-order flash", () => {
  it("flashes a newly arrived order and does not flash the initial board", () => {
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    // Initial board: no flash on hydration.
    expect(document.querySelectorAll(".new-flash").length).toBe(0);

    const order = {
      ...INITIAL_ORDERS[1],
      id: "ord-99",
      customerNumber: 99,
      customerName: "T. Rivera",
      status: "incoming" as const,
      ageMin: 0,
    };
    act(() => captured!.addOrder(order));
    // The new row flashes; existing rows do not.
    const flashed = document.querySelectorAll(".new-flash");
    expect(flashed.length).toBe(1);
    expect(flashed[0].textContent).toContain("T. Rivera");
    expect(screen.getByText(/T\. Rivera/)).toBeInTheDocument();
  });

  it("does not flash for orders restored from a previous session", () => {
    // Regression: the provider hydrates persisted orders in its own
    // effect, which runs AFTER child effects, so restored orders used
    // to arrive as a "new order" diff and flash (and chime) on load.
    const restored = {
      ...INITIAL_ORDERS[1],
      id: "ord-99",
      customerNumber: 99,
      customerName: "T. Rivera",
      status: "incoming" as const,
      ageMin: 0,
    };
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: [...INITIAL_ORDERS, restored],
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [],
      })
    );
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    expect(screen.getByText(/T\. Rivera/)).toBeInTheDocument();
    expect(document.querySelectorAll(".new-flash").length).toBe(0);

    // ...but a genuinely new order after hydration still flashes.
    const fresh = { ...restored, id: "ord-100", customerNumber: 100, customerName: "J. Park" };
    act(() => captured!.addOrder(fresh));
    const flashed = document.querySelectorAll(".new-flash");
    expect(flashed.length).toBe(1);
    expect(flashed[0].textContent).toContain("J. Park");
  });

  it("clears each order's flash on its own 900ms timer when arrivals are staggered", () => {
    // Regression: a single shared removal timer meant order B arriving
    // 500ms after A cancelled A's removal in the effect cleanup, so A's
    // flash never cleared and flashIds grew stale.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const a = { ...INITIAL_ORDERS[1], id: "ord-a", customerNumber: 90, customerName: "A. One", status: "incoming" as const, ageMin: 0 };
    const b = { ...INITIAL_ORDERS[1], id: "ord-b", customerNumber: 91, customerName: "B. Two", status: "incoming" as const, ageMin: 0 };
    act(() => captured!.addOrder(a));
    expect(document.querySelectorAll(".new-flash").length).toBe(1);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    act(() => captured!.addOrder(b));
    expect(document.querySelectorAll(".new-flash").length).toBe(2);
    // 900ms after A arrived (400ms more): A's flash clears, B's stays.
    act(() => {
      vi.advanceTimersByTime(400);
    });
    let flashed = document.querySelectorAll(".new-flash");
    expect(flashed.length).toBe(1);
    expect(flashed[0].textContent).toContain("B. Two");
    // 900ms after B arrived (500ms more): B's flash clears too.
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(document.querySelectorAll(".new-flash").length).toBe(0);
  });

  it("renders the online dot with a text label", () => {
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(document.querySelector('[aria-label^="Online"]')).not.toBeNull();
  });

  it("renders NEXT UP as the first compact ticket in the light grid, solid maroon via token", () => {
    // Light rebuild (Westin 23:20 MST): full-width rows are gone, the
    // board is a compact grid — 4 ticket columns plus a narrow Done
    // column. NEXT UP is the first ticket, solid maroon; the rest are
    // warm-tint tickets. Token, not raw hex (design-system three-layer
    // rule): jsdom does not resolve var(), so assert the token reference.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    expect(screen.getByText("NEXT UP")).toBeInTheDocument();
    const nextUp = screen.getByText("NEXT UP").closest("article");
    expect(nextUp).not.toBeNull();
    expect(nextUp!.style.backgroundColor).toBe("var(--color-nextup-bg)");
    // DENSITY LOCK (§28, Westin 00:34 MST): the grid is 4 ticket
    // columns + a 300px Done column, ALWAYS — no reflow to 3 columns
    // for a short queue (Pass 10), no 1fr stretch (Pass 11). 5 tickets
    // in 4 columns is 4+1 with 3 OPEN outlines: 8 slots, the size
    // Westin liked in the first round.
    expect(document.querySelector('[style*="repeat(4, 1fr) 300px"]')).not.toBeNull();
    // Fixed 250px rows (the 0633 size), not 1fr stretch.
    expect(document.querySelector('[style*="repeat(2, 250px)"]')).not.toBeNull();
    // NEXT UP is the first ticket in the queue.
    const tickets = document.querySelectorAll("section article");
    expect(tickets.length).toBeGreaterThan(0);
    expect(tickets[0]).toBe(nextUp);
    // Done column is present with the most recent done tickets.
    expect(screen.getByLabelText("Done orders")).toBeInTheDocument();
    // Short queue: empty slots are drawn as outlines, not dead space.
    expect(screen.getAllByText("Open").length).toBe(Math.max(1, Math.ceil(tickets.length / 4)) * 4 - tickets.length);
  });

  it("DENSITY LOCK: cards never grow again — 4 columns, 250px rows, base type (§28)", () => {
    // Westin 2026-11-25 00:34 MST: TV cards kept getting BIGGER every
    // round — first round fit 9, now down to 6. Locked: 4 columns
    // always, fixed 250px rows (the 0633 size), base type always (wait
    // 44px, names 32/34px, feed 22px). If this test fails, a pass grew
    // the cards again — revert it, do not argue with the test. Density
    // is the requirement: more orders on screen at once, compact and
    // readable.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    expect(document.querySelector('[style*="repeat(4, 1fr) 300px"]')).not.toBeNull();
    expect(document.querySelector('[style*="repeat(2, 250px)"]')).not.toBeNull();
    // Base type even on a quiet 5-order board: no quiet-board growth.
    expect(screen.getByText("31 min").style.fontSize).toBe("44px");
    // Pass 43 (§58 audit): the lock text names names 32/34px, feed 22px,
    // tags 18px, and 18px 20px ticket padding, but the test only ever
    // asserted the 44px wait — the rest could have drifted silently.
    // NEXT UP name 34px, any other ticket's name 32px, feed lines 22px,
    // NEXT UP tag 18px, ticket padding 18px 20px. Inline styles, so
    // jsdom reads them exactly as the component sets them.
    const lockTickets = document.querySelectorAll("section article");
    expect((lockTickets[0].querySelector(".truncate") as HTMLElement).style.fontSize).toBe("34px");
    expect((lockTickets[1].querySelector(".truncate") as HTMLElement).style.fontSize).toBe("32px");
    expect((lockTickets[0].querySelector(".leading-snug") as HTMLElement).style.fontSize).toBe("22px");
    expect(within(lockTickets[0] as HTMLElement).getByText("NEXT UP").style.fontSize).toBe("18px");
    expect((lockTickets[0] as HTMLElement).style.padding).toBe("18px 20px");
    // 5 tickets in 4 columns = 4+1 with 3 OPEN outlines.
    expect(screen.getAllByText("Open").length).toBe(3);
    // The clear band below the grid carries the caught-up message.
    expect(screen.getByText("Board is clear beyond these orders")).toBeInTheDocument();
    expect(screen.getByText("All caught up for now")).toBeInTheDocument();
  });

  it("overflow past 12: the grid stays 12 tickets and the footer names the hidden newest orders (§30)", () => {
    // Pass 15 (§30): with 15 open orders the grid shows the 12
    // oldest and the only overflow signal was small grey "+3 more"
    // at the end of the footer — the board hid work and the
    // reconciliation was the smallest text on the screen. The footer
    // now names the hidden orders in bold maroon, in words that
    // cannot misread as 15+3=18: the footer's Orders count (15)
    // already counts them. Pass 68 (§83, Westin): the strip is gone,
    // so the old "already counted in TO PULL 15" wording is now
    // "already counted in the 15 orders" — same count, same footer,
    // the section's new name.
    const extra = Array.from({ length: 10 }, (_, i) => ({
      ...INITIAL_ORDERS[1],
      id: `ord-9${i}`,
      customerNumber: 90 + i,
      customerName: `T. Extra ${i}`,
      status: "incoming" as const,
      delivery: false,
      ageMin: i + 1,
    }));
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: [...INITIAL_ORDERS, ...extra],
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [],
      })
    );
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    // Still 12 tickets at the locked sizes — overflow never grows
    // the grid, and all 3 rows are used (no clear band: the board is
    // not clear, it is hiding three orders).
    expect(document.querySelectorAll("section article").length).toBe(12);
    expect(document.querySelector('[style*="repeat(3, 250px)"]')).not.toBeNull();
    expect(screen.queryByText("Board is clear beyond these orders")).toBeNull();
    // The footer names the 3 hidden newest orders, bold maroon.
    const overflow = screen.getByText(/newest not shown, already counted in the 15 orders/);
    expect(overflow.textContent).toContain("+3 more");
    expect(overflow.closest("strong")).not.toBeNull();
    expect(overflow.closest("strong")!.style.color).toBe("var(--color-maroon-dark)");
  });

  // Pass 68 (§83, Westin): the three TV changes, locked here so a
  // future pass cannot silently re-add the strip, drop the delivery
  // signal, or rename the section back.
  it("Pass 68: the status counts strip is gone and the footer names the section Orders", () => {
    // Westin: no need for those counts. The whole strip row (TO PULL
    // / NEW / READY / ON THE SCALE / MISSED / DONE / OLDEST) is
    // removed — not hidden, not restyled. The DONE column stays (its
    // own header + summary), the ticket status words stay, and the
    // footer is the one place the open count is named: "5 orders".
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    expect(screen.queryByText(/To pull/)).toBeNull();
    expect(screen.queryByText(/NEW 1/)).toBeNull();
    expect(screen.queryByText(/READY 1/)).toBeNull();
    expect(screen.queryByText(/MISSED 1/)).toBeNull();
    expect(screen.queryByText(/DONE 2/)).toBeNull();
    expect(screen.queryByText(/OLDEST/)).toBeNull();
    expect(screen.queryByText(/ON THE SCALE 1/)).toBeNull();
    // The ticket words survive: Customer 16 still says ON THE SCALE,
    // Garcia still says MISSED — the strip carried counts, the
    // tickets carry the facts.
    expect(screen.getAllByText(/ON THE SCALE/).length).toBe(1);
    const garcia = screen.getByText(/Garcia/).closest("article");
    expect(garcia!.textContent).toContain("MISSED");
    // The footer names the section Orders, with the counts.
    expect(screen.getByText(/5 orders · oldest waiting 31 min · 2 done/)).toBeInTheDocument();
    // The Done column is untouched: header, entries, summary.
    expect(screen.getByLabelText("Done orders")).toBeInTheDocument();
    expect(screen.getByText("2 done")).toBeInTheDocument();
  });

  it("Pass 68: a delivery ticket wears the brass wash AND the DELIVERY tag; a pickup ticket wears neither", () => {
    // Westin: delivery orders must be tagged clearly so the guys know
    // it goes on the trailer for the delivery guy. The 18px tag alone
    // was too quiet at a glance — the ticket now also wears the pale
    // brass wash (tone + tag, the same doubling as missed). Bag and
    // bulk are the same: no tag, no tint. NEXT UP maroon still wins
    // over the wash (the one bold idea); a missed delivery keeps its
    // MISSED word and maroon wait time even though the wash gives way
    // to the delivery tint (GLM 5.3 picked this precedence).
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    // Garcia #17 is the seed's open delivery order (also missed).
    const garcia = screen.getByText(/Garcia/).closest("article");
    expect(garcia).not.toBeNull();
    expect(garcia!.style.backgroundColor).toBe("var(--color-delivery-wash)");
    expect(within(garcia as HTMLElement).getByText("DELIVERY")).toBeInTheDocument();
    expect(garcia!.textContent).toContain("MISSED");
    expect(within(garcia as HTMLElement).getByText("22 min").style.color).toBe("var(--color-maroon-dark)");
    // Chen #21 is a pickup: plain cream, no DELIVERY tag.
    const chen = screen.getByText(/Chen/).closest("article");
    expect(chen).not.toBeNull();
    expect(chen!.style.backgroundColor).toBe("var(--color-cream)");
    expect(within(chen as HTMLElement).queryByText("DELIVERY")).toBeNull();
    // NEXT UP (Patel, a pickup) is still solid maroon, wash-free.
    const patel = screen.getByText(/Patel/).closest("article");
    expect(patel!.style.backgroundColor).toBe("var(--color-nextup-bg)");
  });

  it("Pass 69: a NEXT UP delivery inverts the DELIVERY tag to bone-on-maroon; other deliveries keep the brass pill", () => {
    // §83.5, photographed in probe69: on a solid-maroon NEXT UP
    // ticket the brass pill is 1.27:1 against the maroon — the shape
    // melts in and only the white letters carry the delivery fact,
    // while the bone NEXT UP pill next to it pops. The tag inverts
    // like the NEXT UP pill: bone background (7.98:1 shape
    // separation from maroon), brass text (6.3:1 on bone). Tag size
    // and wording are unchanged — no lock touched. Seed Garcia as
    // the oldest open order so he is NEXT UP and a delivery.
    const garciaNext = { ...INITIAL_ORDERS[1], ageMin: 40 };
    const novak = { ...INITIAL_ORDERS[1], id: "ord-novak", customerNumber: 53, customerName: "K. Novak", status: "incoming" as const, delivery: true, ageMin: 12 };
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: INITIAL_ORDERS.map((o) => (o.id === "ord-17" ? garciaNext : o)).concat([novak]),
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [],
      })
    );
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const garcia = screen.getByText(/Garcia/).closest("article");
    expect(garcia!.style.backgroundColor).toBe("var(--color-nextup-bg)");
    const nextTag = within(garcia as HTMLElement).getByText("DELIVERY");
    expect(nextTag.getAttribute("style")).toContain("var(--color-bone)");
    expect(nextTag.getAttribute("style")).toContain("var(--color-brass)");
    // Novak is a delivery but not NEXT UP: brass pill, white text.
    const novakTicket = screen.getByText(/Novak/).closest("article");
    expect(novakTicket!.style.backgroundColor).toBe("var(--color-delivery-wash)");
    const plainTag = within(novakTicket as HTMLElement).getByText("DELIVERY");
    expect(plainTag.getAttribute("style") ?? "").not.toContain("var(--color-bone)");
  });

  it("Done column spans the full grid height, summary follows the list with a today-by-feed ledger, amount on every done entry", () => {
    // Pass 11 (§24, defect 2): the Done column was a short stub ending
    // halfway down the board while the grid ran to ~850px — a ragged
    // right edge. It still spans all grid rows and ends flush with the
    // tickets. Pass 12 (§27): the summary was pinned to its foot,
    // leaving ~450px of tinted void between the list and the summary.
    // It now follows the list directly, and a Today-by-feed ledger
    // (pounds summed per feed only — legal under §26) fills the
    // middle with real verification content. Every done entry still
    // carries its ring-up amount, so Westin can verify completed
    // work from the TV.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.style.alignSelf).toBe("stretch");
    expect(doneCol.style.gridRow).toBe("1 / 3");
    expect(doneCol.textContent).toContain("$50.40");
    expect(doneCol.textContent).toContain("Today so far");
    // §115: the Today-so-far line is the count only ("2 done"), no
    // dollars — the money already lives on every done entry
    // (D. Miller $50.40 + K. Brooks $36.90) and in the ledger below.
    // Pounds across feeds can never be added (§26) — every feed is
    // a different price.
    expect(doneCol.textContent).toContain("2 done");
    expect(doneCol.textContent).not.toContain("2 done · $");
    expect(doneCol.textContent).not.toContain("lbs pulled");
    expect(doneCol.textContent).toContain("Next delivery Tuesday 8:00 AM");
    // Pass 12: the ledger aggregates done work per feed — Barley is
    // Miller's 180 lbs ($50.40), Layer Pellets is Brooks' 90 lbs
    // ($36.90). Pounds add up only within one feed (same price).
    expect(doneCol.textContent).toContain("Today by feed");
    expect(doneCol.textContent).toContain("Barley");
    expect(doneCol.textContent).toContain("180 lbs · $50.40");
    expect(doneCol.textContent).toContain("Layer Pellets");
    expect(doneCol.textContent).toContain("90 lbs · $36.90");
    // The summary is no longer pinned to the foot: its block must
    // come before the ledger in the column, not after a dead middle.
    const summaryAt = doneCol.textContent!.indexOf("Today so far");
    const ledgerAt = doneCol.textContent!.indexOf("Today by feed");
    expect(summaryAt).toBeGreaterThan(-1);
    expect(ledgerAt).toBeGreaterThan(summaryAt);
  });

  it("multi-feed ticket shows per-feed lines only, never a summed poundage", () => {
    // §26 (Westin 00:21 MST): a customer with 130 lbs Cracked Corn,
    // 145 lbs Barley and 125 lbs Layer Pellets must be rung up per
    // feed. The ticket shows each feed with its own pounds and no
    // "Total 400 lbs" — a summed poundage would be a wrong ring-up.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const ticket = screen.getByText("Customer 16").closest("article");
    expect(ticket).not.toBeNull();
    expect(ticket!.textContent).toContain("130 lbs Cracked Corn");
    expect(ticket!.textContent).toContain("145 lbs Barley");
    expect(ticket!.textContent).toContain("125 lbs Layer Pellets");
    expect(ticket!.textContent).not.toContain("Total 400 lbs");
    expect(ticket!.textContent).not.toContain("400 lbs");
    // Pass 14 (§29): one feed per line — the joined "·" string split a
    // quantity from its feed name mid-phrase ("145 lbs" ended line 1,
    // "Barley" started line 2). Each feed is its own element now, so
    // the exact feed text resolves to one element each, and no "·"
    // joins two feeds anywhere on the ticket.
    expect(screen.getByText("130 lbs Cracked Corn")).toBeInTheDocument();
    expect(screen.getByText("145 lbs Barley")).toBeInTheDocument();
    expect(screen.getByText("125 lbs Layer Pellets")).toBeInTheDocument();
    expect(ticket!.textContent).not.toContain("Cracked Corn · 145");
    expect(ticket!.textContent).not.toContain("Barley · 125");
  });

  it("says ON THE SCALE for the weighing order, on the ticket only (Pass 68: the strip is gone)", () => {
    // Pass 14 (§29): Customer 16 is weighing (status "weighing", 6
    // min) — the board used to call it WAITING, the same word as an
    // untouched incoming order, so the crew could not tell the barrel
    // was already on the scale. "ON THE SCALE", not "AT": a rancher
    // says the barrel is ON the scale.
    // Pass 68 (§83, Westin): the status counts strip is removed, so
    // the phrase appears ONCE now — on Customer 16's ticket. The old
    // assertion counted 2 (ticket + strip) and looked for the strip's
    // "ON THE SCALE 1"; both are gone with the strip, by design.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const ticket = screen.getByText("Customer 16").closest("article");
    expect(ticket).not.toBeNull();
    expect(ticket!.textContent).toContain("ON THE SCALE");
    expect(ticket!.textContent).not.toContain("WAITING");
    expect(screen.getAllByText(/ON THE SCALE/).length).toBe(1); // ticket only, no strip
    expect(screen.queryByText(/ON THE SCALE 1/)).toBeNull();
  });

  it("missed tickets sit in the oxblood wash with MISSED said once, as the status word", () => {
    // Pass 7: the #3A2E1A missed-row tint read muddy brown-olive at
    // distance. Pass 10 §22: missed is the oxblood wash #F0E1E1 (ink on
    // it 14.08:1) with status said in words, never colour alone.
    // Pass 19 (§34): the words were said TWICE — a MISSED pill under
    // the name plus the MISSED status word bottom-right, on top of the
    // wash and the maroon wait time. The pill is gone; the status word
    // carries it, once. Tags still render for facts the status word
    // does not (Garcia keeps DELIVERY).
    // Pass 68 (§83, Westin): Garcia is missed AND a delivery order,
    // and the delivery wash now beats the missed wash — so Garcia's
    // ticket is brass, not oxblood, and MISSED is carried by the word
    // and the maroon wait time alone. The oxblood wash is asserted
    // below on a missed PICKUP order instead, so the wash itself is
    // still locked.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const garcia = screen.getByText("A. Garcia #17").closest("article");
    expect(garcia).not.toBeNull();
    expect(within(garcia!).getAllByText("MISSED")).toHaveLength(1);
    expect(within(garcia!).getByText("DELIVERY")).toBeInTheDocument();
    expect(garcia!.style.backgroundColor).toBe("var(--color-delivery-wash)");
    // A missed pickup order still wears the oxblood wash.
    const latePickup = { ...INITIAL_ORDERS[1], id: "ord-late98", customerNumber: 98, customerName: "L. Late", status: "incoming" as const, delivery: false, ageMin: 20 };
    act(() => captured!.addOrder(latePickup));
    const late = screen.getByText("L. Late #98").closest("article");
    expect(late).not.toBeNull();
    expect(late!.style.backgroundColor).toBe("var(--color-wash)");
    expect(within(late!).getAllByText("MISSED")).toHaveLength(1);
    expect(within(late!).queryByText("DELIVERY")).toBeNull();
  });

  it("Done column is budgeted to the grid rows — entries trade for a full ledger at rush, hidden done named (§31)", () => {
    // Pass 16 (§31): with 12 open + 9 done the Done column showed all
    // 6 entries plus the full ledger in a 778px box and the ledger
    // printed OVER the footer. The column now budgets lines: 4 entries
    // (16 lines) + the more-note (2) + the full 5-feed ledger (6) is
    // 24 lines in a 22-line box, so it shows the 3 most recent entries
    // and the COMPLETE ledger instead (12 + 2 + 6 = 20). Today so far
    // still counts ALL 9 done (§115: count only, no dollars — the
    // dollars live in the ledger, which is the only place a day
    // total sums, per feed).
    localStorage.setItem(LS_KEY, JSON.stringify({ orders: MANY_DONE_ORDERS, scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] }));
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const doneCol = screen.getByLabelText("Done orders");
    // Most recent 3 shown, 4th (Vance, 8 min ago) is not.
    for (const name of ["L. Grant #37", "A. Ruiz #36", "M. Cole #35"]) {
      expect(doneCol.textContent).toContain(name);
    }
    expect(doneCol.textContent).not.toContain("S. Vance #34");
    // Hidden done is named, Pass 15 style, and points at the record.
    expect(doneCol.textContent).toContain("+6 more done");
    expect(doneCol.textContent).toContain("full record on the phone Past tab");
    // Today so far counts all 9 done, not just the 3 shown.
    expect(doneCol.textContent).toContain("9 done");
    // Ledger keeps all 5 feeds at rush (no rollup needed).
    expect(doneCol.textContent).toContain("290 lbs · $92.80");
    expect(doneCol.textContent).toContain("285 lbs · $102.60");
    expect(doneCol.textContent).toContain("480 lbs · $134.40");
    expect(doneCol.textContent).not.toContain("more feeds");
  });

  it("Done column at 2 rows shows 1 entry and folds the ledger into a dollars-only rollup (§31)", () => {
    // 5 open (INITIAL_ORDERS) + the same 9 done: the box is 514px,
    // 11 lines. 2 entries (8) + the more-note (2) + heading + 1 row +
    // rollup (3) is 13 — too many — so it drops to 1 entry and shows
    // 3 ledger rows. The other 2 feeds fold into one rollup line
    // carrying dollars only — pounds across feeds can never be added
    // (§26), so the rollup names no poundage: Alfalfa $63.00 +
    // Barley $134.40 = $197.40.
    const open5 = INITIAL_ORDERS.filter((o) => o.status !== "done");
    const done9 = MANY_DONE_ORDERS.filter((o) => o.status === "done");
    localStorage.setItem(LS_KEY, JSON.stringify({ orders: [...open5, ...done9], scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] }));
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.textContent).toContain("L. Grant #37");
    expect(doneCol.textContent).not.toContain("A. Ruiz #36");
    expect(doneCol.textContent).toContain("+8 more done");
    expect(doneCol.textContent).toContain("Cracked Corn");
    expect(doneCol.textContent).toContain("Sweet Feed");
    expect(doneCol.textContent).toContain("Layer Pellets");
    expect(doneCol.textContent).not.toContain("Alfalfa Pellets");
    expect(doneCol.textContent).toContain("+2 more feeds");
    expect(doneCol.textContent).toContain("$197.40");
    expect(doneCol.textContent).toContain("9 done");
  });

  it("Done budget prices entries by feed count — 3-feed done entries cost 6 lines each (§31, Pass 28)", () => {
    // Pass 28 (§43): the budget tests above all use single-feed done
    // entries (4 lines each). The line budget's whole point is that a
    // fixed entry count cannot be right — a 3-feed entry is two lines
    // taller than a 1-feed one — so this locks the multi-feed path in
    // both grid states, with the same 6 done orders. Done dollars:
    // 600 $133.45, 601 $152.20, 602 $144.90, 603 $54.40, 604 $63.00,
    // 605 $57.40 — $605.35 total. Ledger: Cracked Corn 410 lbs ·
    // $131.20, Barley 325 · $91.00, Layer Pellets 355 · $145.55,
    // Sweet Feed 360 · $129.60, Alfalfa Pellets 360 · $108.00.
    // Stored oldest-first (doneMinAgo descending) so the test proves
    // the sort, like MANY_DONE_ORDERS.
    const base = INITIAL_ORDERS[1];
    const multiDone = [
      { ...base, id: "ord-605", customerNumber: 605, customerName: "Customer 605", lines: [doneLine(9, "Layer Pellets", 140, 0.41)], status: "done" as const, delivery: false, ageMin: 40, doneMinAgo: 25 },
      { ...base, id: "ord-604", customerNumber: 604, customerName: "Customer 604", lines: [doneLine(11, "Alfalfa Pellets", 210, 0.3)], status: "done" as const, delivery: false, ageMin: 36, doneMinAgo: 18 },
      { ...base, id: "ord-603", customerNumber: 603, customerName: "Customer 603", lines: [doneLine(7, "Cracked Corn", 170, 0.32)], status: "done" as const, delivery: false, ageMin: 32, doneMinAgo: 12 },
      { ...base, id: "ord-602", customerNumber: 602, customerName: "Customer 602", lines: [doneLine(8, "Barley", 180, 0.28), doneLine(9, "Layer Pellets", 90, 0.41), doneLine(10, "Sweet Feed", 160, 0.36)], status: "done" as const, delivery: false, ageMin: 28, doneMinAgo: 7 },
      { ...base, id: "ord-601", customerNumber: 601, customerName: "Customer 601", lines: [doneLine(10, "Sweet Feed", 200, 0.36), doneLine(11, "Alfalfa Pellets", 150, 0.3), doneLine(7, "Cracked Corn", 110, 0.32)], status: "done" as const, delivery: false, ageMin: 24, doneMinAgo: 4 },
      { ...base, id: "ord-600", customerNumber: 600, customerName: "Customer 600", lines: [doneLine(7, "Cracked Corn", 130, 0.32), doneLine(8, "Barley", 145, 0.28), doneLine(9, "Layer Pellets", 125, 0.41)], status: "done" as const, delivery: false, ageMin: 20, doneMinAgo: 1 },
    ];
    const open12 = MANY_DONE_ORDERS.filter((o) => o.status !== "done");
    // Rush (3 rows, 22 lines): 3 three-feed entries (18) + the
    // more-note (2) + the full 5-feed ledger (6) is 26 — too many —
    // so it shows the 2 most recent entries and the COMPLETE ledger
    // instead (12 + 2 + 6 = 20). The third 3-feed entry is hidden.
    localStorage.setItem(LS_KEY, JSON.stringify({ orders: [...open12, ...multiDone], scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] }));
    const { unmount } = render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    let doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.textContent).toContain("Customer 600");
    expect(doneCol.textContent).toContain("Customer 601");
    expect(doneCol.textContent).not.toContain("Customer 602");
    expect(doneCol.textContent).toContain("+4 more done");
    expect(doneCol.textContent).toContain("6 done");
    expect(doneCol.textContent).toContain("410 lbs · $131.20");
    expect(doneCol.textContent).toContain("360 lbs · $108.00");
    expect(doneCol.textContent).not.toContain("more feeds");
    unmount();
    // 2 rows (11 lines): 1 three-feed entry (6) + the more-note (2)
    // leaves room for 1 ledger row plus the rollup (1 + 1 + 1) — the
    // other 4 feeds fold into one dollars-only rollup: Barley $91.00
    // + Layer Pellets $145.55 + Sweet Feed $129.60 + Alfalfa $108.00
    // = $474.15.
    localStorage.setItem(LS_KEY, JSON.stringify({ orders: [...open12.slice(0, 6), ...multiDone], scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] }));
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.textContent).toContain("Customer 600");
    expect(doneCol.textContent).not.toContain("Customer 601");
    expect(doneCol.textContent).toContain("+5 more done");
    // The shown entry itself lists Barley and Layer Pellets as feed
    // lines, so the ledger check is on the amounts, not the names:
    // only the Cracked Corn ledger row survives, the rest fold into
    // the rollup.
    expect(doneCol.textContent).toContain("410 lbs · $131.20");
    expect(doneCol.textContent).not.toContain("325 lbs · $91.00");
    expect(doneCol.textContent).not.toContain("355 lbs · $145.55");
    expect(doneCol.textContent).toContain("+4 more feeds");
    expect(doneCol.textContent).toContain("$474.15");
    expect(doneCol.textContent).toContain("6 done");
  });

  it("Grid never drops below 2 rows — a 2-open board keeps a usable Done column (§31)", () => {
    // 2 open + 2 done: the old 1-row grid gave the Done column a
    // 250px box for ~320px of content, so it overflowed on any quiet
    // board. The grid now has a 2-row minimum (density lock untouched:
    // still 4 columns, still fixed 250px rows), the column holds both
    // done entries plus the full ledger, and the short queue reads as
    // room for more (6 OPEN outlines).
    const open2 = INITIAL_ORDERS.filter((o) => o.id === "ord-19" || o.id === "ord-17");
    const done2 = INITIAL_ORDERS.filter((o) => o.status === "done");
    localStorage.setItem(LS_KEY, JSON.stringify({ orders: [...open2, ...done2], scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] }));
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    expect(document.querySelector('[style*="repeat(2, 250px)"]')).not.toBeNull();
    expect(screen.getAllByText("Open").length).toBe(6);
    const doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.textContent).toContain("D. Miller #14");
    expect(doneCol.textContent).toContain("K. Brooks #15");
    expect(doneCol.textContent).not.toContain("more done");
    expect(doneCol.textContent).toContain("2 done");
    expect(doneCol.textContent).toContain("Today by feed");
    expect(doneCol.textContent).toContain("180 lbs · $50.40");
  });
});

// Pass 16 (§31) seed: 12 open + 9 done, done stored OLDEST-first in
// state (doneMinAgo descending) so the tests prove the screens sort
// rather than trusting insertion order. Done dollars: Grant $44.80,
// Ruiz $59.40, Cole $30.75, Vance $63.00, Miller $50.40, Diaz $76.00,
// Brooks $36.90, Hale $43.20, Quinn $56.00 — $460.45 total.
const doneLine = (feedNumber: number, feedName: string, qtyLb: number, pricePerLb: number) => ({ feedNumber, feedName, qtyLb, pricePerLb });
const MANY_DONE_ORDERS = [
  ...INITIAL_ORDERS.filter((o) => o.status !== "done"),
  { ...INITIAL_ORDERS[1], id: "ord-22", customerNumber: 22, customerName: "J. Alvarez", lines: [doneLine(7, "Cracked Corn", 180, 0.32)], status: "incoming" as const, delivery: false, ageMin: 40 },
  { ...INITIAL_ORDERS[1], id: "ord-23", customerNumber: 23, customerName: "T. Nguyen", lines: [doneLine(9, "Layer Pellets", 95, 0.41)], status: "incoming" as const, delivery: false, ageMin: 28 },
  { ...INITIAL_ORDERS[1], id: "ord-24", customerNumber: 24, customerName: "B. Walsh", lines: [doneLine(8, "Barley", 220, 0.28)], status: "incoming" as const, delivery: false, ageMin: 19 },
  { ...INITIAL_ORDERS[1], id: "ord-25", customerNumber: 25, customerName: "H. Ortiz", lines: [doneLine(11, "Alfalfa Pellets", 140, 0.3)], status: "incoming" as const, delivery: false, ageMin: 11 },
  { ...INITIAL_ORDERS[1], id: "ord-26", customerNumber: 26, customerName: "E. Foster", lines: [doneLine(10, "Sweet Feed", 175, 0.36)], status: "incoming" as const, delivery: false, ageMin: 9 },
  { ...INITIAL_ORDERS[1], id: "ord-27", customerNumber: 27, customerName: "C. Reed", lines: [doneLine(7, "Cracked Corn", 160, 0.32)], status: "incoming" as const, delivery: false, ageMin: 5 },
  { ...INITIAL_ORDERS[1], id: "ord-28", customerNumber: 28, customerName: "N. Brooks", lines: [doneLine(8, "Barley", 130, 0.28)], status: "incoming" as const, delivery: false, ageMin: 2 },
  { ...INITIAL_ORDERS[1], id: "ord-31", customerNumber: 31, customerName: "P. Quinn", lines: [doneLine(8, "Barley", 200, 0.28)], status: "done" as const, delivery: false, ageMin: 90, doneMinAgo: 48 },
  { ...INITIAL_ORDERS[1], id: "ord-32", customerNumber: 32, customerName: "G. Hale", lines: [doneLine(10, "Sweet Feed", 120, 0.36)], status: "done" as const, delivery: false, ageMin: 85, doneMinAgo: 38 },
  { ...INITIAL_ORDERS[1], id: "ord-15", customerNumber: 15, customerName: "K. Brooks", lines: [doneLine(9, "Layer Pellets", 90, 0.41)], status: "done" as const, delivery: true, ageMin: 74, doneMinAgo: 25 },
  { ...INITIAL_ORDERS[1], id: "ord-33", customerNumber: 33, customerName: "W. Diaz", lines: [doneLine(7, "Cracked Corn", 150, 0.32), doneLine(8, "Barley", 100, 0.28)], status: "done" as const, delivery: false, ageMin: 70, doneMinAgo: 18 },
  { ...INITIAL_ORDERS[1], id: "ord-14", customerNumber: 14, customerName: "D. Miller", lines: [doneLine(8, "Barley", 180, 0.28)], status: "done" as const, delivery: false, ageMin: 58, doneMinAgo: 12 },
  { ...INITIAL_ORDERS[1], id: "ord-34", customerNumber: 34, customerName: "S. Vance", lines: [doneLine(11, "Alfalfa Pellets", 210, 0.3)], status: "done" as const, delivery: false, ageMin: 55, doneMinAgo: 8 },
  { ...INITIAL_ORDERS[1], id: "ord-35", customerNumber: 35, customerName: "M. Cole", lines: [doneLine(9, "Layer Pellets", 75, 0.41)], status: "done" as const, delivery: false, ageMin: 50, doneMinAgo: 5 },
  { ...INITIAL_ORDERS[1], id: "ord-36", customerNumber: 36, customerName: "A. Ruiz", lines: [doneLine(10, "Sweet Feed", 165, 0.36)], status: "done" as const, delivery: false, ageMin: 45, doneMinAgo: 3 },
  { ...INITIAL_ORDERS[1], id: "ord-37", customerNumber: 37, customerName: "L. Grant", lines: [doneLine(7, "Cracked Corn", 140, 0.32)], status: "done" as const, delivery: false, ageMin: 40, doneMinAgo: 1 },
];
describe("Pass 20 (§35): Done column at 0 done says zero once", () => {
  it("drops the 'No orders done yet' sentence — DONE 0 plus the summary line already say it", () => {
    // The column used to say zero three times at 0 done: the DONE 0
    // header count, the "No orders done yet" sentence, and the
    // "0 done" summary line — the same words the
    // column uses at every other count, and the same line the phone
    // Past tab uses (its dollars total stays on the phone only).
    // The sentence is the echo; the summary stays.
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: INITIAL_ORDERS.filter((o) => o.status !== "done"),
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [],
      })
    );
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.textContent).not.toContain("No orders done yet");
    expect(doneCol.textContent).toContain("0 done");
    expect(doneCol.textContent).toContain("Next delivery Tuesday 8:00 AM");
    expect(doneCol.textContent).not.toContain("Today by feed");
    // "0 done" said once inside the column (the summary line only).
    expect(doneCol.textContent!.match(/0 done/g)).toHaveLength(1);
  });
});

describe("Live app starts empty (§111): fresh load with no saved state", () => {
  it("shows OPEN outlines and the clear band, no tickets, footer 0 orders", () => {
    localStorage.clear();
    render(
      <StoreProvider>
        <TvBoard />
      </StoreProvider>
    );
    expect(screen.getByText("Board is clear beyond these orders")).toBeInTheDocument();
    expect(screen.getByText("All caught up for now")).toBeInTheDocument();
    expect(screen.getAllByText("Open")).toHaveLength(8);
    expect(document.querySelectorAll("article").length).toBe(0);
    expect(screen.getByText("0 orders · oldest waiting 0 min · 0 done")).toBeInTheDocument();
  });
});
