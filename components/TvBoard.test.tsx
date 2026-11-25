import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import TvBoard from "./TvBoard";
import { StoreProvider, useStore, LS_KEY, type Store } from "../lib/store";
import { INITIAL_ORDERS, DEFAULT_SETTINGS, PLACEHOLDER_FEEDS } from "../lib/data";

let captured: Store | null = null;
function Probe({ children }: { children: React.ReactNode }) {
  captured = useStore();
  return <>{children}</>;
}

beforeEach(() => {
  localStorage.clear();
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
    // cannot misread as 15+3=18: the strip's TO PULL 15 already
    // counts them. The strip itself stays untouched — a second count
    // there would look additive (GLM 5.3 picked the footer).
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
    const overflow = screen.getByText(/newest not shown, already counted in TO PULL 15/);
    expect(overflow.textContent).toContain("+3 more");
    expect(overflow.closest("strong")).not.toBeNull();
    expect(overflow.closest("strong")!.style.color).toBe("var(--color-maroon-dark)");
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
    // §26: the day total is dollars rung up, not pounds pulled.
    // D. Miller $50.40 + K. Brooks $36.90 = $87.30. Pounds across
    // feeds can never be added — every feed is a different price.
    expect(doneCol.textContent).toContain("2 done · $87.30 rung up");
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

  it("says ON THE SCALE for the weighing order, and counts it in the strip", () => {
    // Pass 14 (§29): Customer 16 is weighing (status "weighing", 6
    // min) — the board used to call it WAITING, the same word as an
    // untouched incoming order, so the crew could not tell the barrel
    // was already on the scale. "ON THE SCALE", not "AT": a rancher
    // says the barrel is ON the scale.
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
    expect(screen.getAllByText(/ON THE SCALE/).length).toBe(2); // ticket + strip
    expect(screen.getByText(/ON THE SCALE 1/)).toBeInTheDocument();
  });

  it("missed tickets sit in the oxblood wash plus a MISSED tag", () => {
    // Pass 7: the #3A2E1A missed-row tint read muddy brown-olive at
    // distance. Pass 10 §22: missed is the oxblood wash #F0E1E1 (ink on
    // it 14.08:1) with status said in words (MISSED tag + maroon-dark
    // time/status), never colour alone.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const missedTags = screen.getAllByText("MISSED");
    expect(missedTags.length).toBeGreaterThan(0);
    const garcia = screen.getByText("A. Garcia #17").closest("article");
    expect(garcia).not.toBeNull();
    expect(garcia!.style.backgroundColor).toBe("var(--color-wash)");
    expect(garcia!.querySelector(".tag")).not.toBeNull();
  });
});
