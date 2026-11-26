import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import TvBoard from "./TvBoard";
import { StoreProvider, useStore, LS_KEY, type Store } from "../lib/store";
import { DEFAULT_SETTINGS } from "../lib/data";
import { TEST_ORDERS as INITIAL_ORDERS, TEST_FEEDS as PLACEHOLDER_FEEDS, fixtureState } from "../tests/fixtures";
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
  mockedPlayChime.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

const freshOrder = (id: string, n: number, name: string) => ({
  ...INITIAL_ORDERS[1],
  id,
  customerNumber: n,
  customerName: name,
  status: "incoming" as const,
  ageMin: 0,
});

describe("TvBoard chime + flash at volume (Pass 35, §50)", () => {
  it("chimes once per staggered arrival and flashes each ticket", () => {
    // Real-browser probe35 proved this end to end (3 arrivals 200ms
    // apart: 3 flashes with flashPulse running, 6 oscillator starts =
    // 3 chimes x 2 notes, no stacking). This locks the count here.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    mockedPlayChime.mockClear();
    act(() => captured!.addOrder(freshOrder("ord-a", 90, "A. One")));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    act(() => captured!.addOrder(freshOrder("ord-b", 91, "B. Two")));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    act(() => captured!.addOrder(freshOrder("ord-c", 92, "C. Three")));
    expect(mockedPlayChime).toHaveBeenCalledTimes(3);
    expect(document.querySelectorAll(".new-flash").length).toBe(3);
  });

  it("a batch arriving in one render chimes once but flashes every ticket", () => {
    // The arrival effect runs once per render, so one playChime call
    // covers the whole batch — and that is the only sane behavior: a
    // second playChime in the same tick would call stopChime first and
    // truncate the first chime's notes, so per-order chimes in a batch
    // would still sound like one chime. The flash is per ticket, so
    // the crew still sees exactly how many landed. Probe35 measured
    // this in a real browser: 2 tickets flashing, 2 oscillator starts.
    render(
      <StoreProvider>
        <Probe>
          <TvBoard />
        </Probe>
      </StoreProvider>
    );
    mockedPlayChime.mockClear();
    act(() => {
      captured!.addOrder(freshOrder("ord-a", 90, "A. One"));
      captured!.addOrder(freshOrder("ord-b", 91, "B. Two"));
    });
    expect(mockedPlayChime).toHaveBeenCalledTimes(1);
    const flashed = document.querySelectorAll(".new-flash");
    expect(flashed.length).toBe(2);
    // Both ageMin 0, so grid order follows prepend order (B before A);
    // assert the set, not the order.
    const flashedText = [...flashed].map((el) => el.textContent).join(" ");
    expect(flashedText).toContain("A. One");
    expect(flashedText).toContain("B. Two");
  });

  it("at a full board a new arrival still chimes even though its ticket is not shown", () => {
    // Documented limitation, not a bug: the grid shows the 12 oldest
    // (Pass 15 overflow — the newest is hidden by design), so the new
    // ticket has no element to flash. The chime, the footer's Orders
    // count, and the footer's "+N more — newest not shown" line are
    // the signals that survive rush. Probe35 proved it in a real
    // browser: 12 open + 1 arrival = 13 orders, 0 flashes, 1 chime.
    // Pass 68 (§83, Westin): the strip is gone, so the count lives in
    // the footer now ("12 orders"), not in a TO PULL pill.
    const ages = [41, 36, 31, 27, 22, 19, 14, 11, 8, 6, 4, 3];
    const statuses = [
      "incoming", "incoming", "weighing", "incoming", "weighing", "incoming",
      "ready", "incoming", "weighing", "ready", "incoming", "incoming",
    ] as const;
    const open = ages.map((ageMin, i) => ({
      ...INITIAL_ORDERS[1],
      id: `ord-${24 + i}`,
      customerNumber: 24 + i,
      customerName: `Customer ${24 + i}`,
      status: statuses[i],
      ageMin,
    }));
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: open,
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
    // The footer carries the open count now ("12 orders").
    expect(screen.getByText(/12 orders · oldest waiting 41 min · 0 done/)).toBeInTheDocument();
    mockedPlayChime.mockClear();
    act(() => captured!.addOrder(freshOrder("ord-new", 95, "N. New")));
    expect(mockedPlayChime).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(".new-flash").length).toBe(0);
    expect(screen.queryByText(/N\. New/)).toBeNull();
    // The arrival is counted in the footer even though its ticket is hidden.
    expect(screen.getByText(/13 orders · oldest waiting 41 min · 0 done/)).toBeInTheDocument();
  });
});
