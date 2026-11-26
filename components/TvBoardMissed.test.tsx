import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import TvBoard from "./TvBoard";
import { StoreProvider, useStore, LS_KEY, type Store } from "../lib/store";
import { TEST_ORDERS as INITIAL_ORDERS, fixtureState } from "../tests/fixtures";
import { playChime } from "../lib/chime";

vi.mock("../lib/chime", () => ({
  playChime: vi.fn(),
  stopChime: vi.fn(),
  unlockChime: vi.fn(),
}));

const mockedPlayChime = vi.mocked(playChime);

let captured: Store | null = null;
function Probe({ children }: { children: React.ReactNode }) {
  captured = useStore();
  return <>{children}</>;
}

beforeEach(() => {
  // Fixture board, seeded like the old module defaults (see
  // TvBoard.test.tsx beforeEach): the live app starts empty.
  localStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
  captured = null;
  vi.mocked(playChime).mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("TvBoard MISSED chime (Pass 6)", () => {
  it("does not chime on load for orders that were already missed", () => {
    // A. Garcia is 22 min old in the fixture data — already missed at load.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    // Pass 68 (§83): the status strip is gone, so MISSED is said on
    // the board only by the missed order's own row — scope the check
    // to Garcia's ticket all the same, so the assertion stays about
    // the row, not about any other text on the board.
    const garcia = screen.getByText(/Garcia/).closest("article");
    expect(garcia).not.toBeNull();
    expect(garcia!.textContent).toContain("MISSED");
    expect(mockedPlayChime).not.toHaveBeenCalled();
  });

  it("chimes once when a new order arrives already missed, and not again", () => {
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    mockedPlayChime.mockClear();
    const late = {
      ...INITIAL_ORDERS[1],
      id: "ord-late",
      customerNumber: 98,
      customerName: "L. Late",
      status: "incoming" as const,
      ageMin: 20,
    };
    act(() => captured!.addOrder(late));
    // Late arrival chimes (new-order chime and missed-transition chime
    // both fire for an order that arrives already missed).
    expect(mockedPlayChime).toHaveBeenCalled();
    // A later status change on the same still-missed order must not
    // chime again — the transition already happened.
    mockedPlayChime.mockClear();
    act(() => captured!.setStatus("ord-late", "weighing"));
    expect(mockedPlayChime).not.toHaveBeenCalled();
  });

  it("draws empty slots as outlines when the queue is short, with a quiet clear line below", () => {
    // Light rebuild (Westin 23:20 MST): a short queue draws the free grid
    // boxes in its used rows as outlines, so the board reads as room for
    // more, not wasted space. The space below the grid carries the clear
    // band, so it says "caught up" instead of sitting dead.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    // Pass 13 (§28, density lock): the clear band sits directly under
    // the grid, not floating mid-board; the grid is 4 columns, so a
    // 5-order queue is 4+1 with 3 empty slots, not 3+2 with 1.
    expect(screen.getByText(/All caught up for now/)).toBeInTheDocument();
    const tickets = document.querySelectorAll("section article");
    expect(screen.getAllByText("Open").length).toBe(Math.max(1, Math.ceil(tickets.length / 4)) * 4 - tickets.length);
  });

  it("shows the most recent done tickets in the Done column", () => {
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    const doneCol = screen.getByLabelText("Done orders");
    expect(doneCol.textContent).toContain("Done");
    expect(doneCol.textContent).toMatch(/done \d+ min ago/);
  });
});
