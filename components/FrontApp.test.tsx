import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import FrontApp from "./FrontApp";
import { StoreProvider, useStore, LS_KEY, type Store } from "../lib/store";
import { DEFAULT_SETTINGS } from "../lib/data";
import { TEST_ORDERS as INITIAL_ORDERS, TEST_FEEDS as PLACEHOLDER_FEEDS, fixtureState } from "../tests/fixtures";

let captured: Store | null = null;
function Probe({ children }: { children: React.ReactNode }) {
  captured = useStore();
  return <>{children}</>;
}

// FrontApp calls useSearchParams() from next/navigation, which returns
// null outside the Next router. Mock it to an empty query string.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const renderApp = () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <StoreProvider>{children}</StoreProvider>;
  return render(<FrontApp />, { wrapper });
};

beforeEach(() => {
  // Fixture board, seeded like the old module defaults (see
  // TvBoard.test.tsx beforeEach): the live app starts empty. Prices
  // persist in localStorage: without the re-seed, test 1's edited
  // Feed 7 price (0.50) leaks into test 2, which must see the
  // fixture 0.32.
  localStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
  vi.useFakeTimers();
});

describe("Weigh banner: per-feed pounds and dollars, never a summed poundage (DESIGN.md §26)", () => {
  it("shows each feed with its own big weight and its own dollars, ring-up total only in dollars", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    // Customer 16 capture, per the terminology sheet: 130 / 145 / 125.
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    expect(screen.getByText("WEIGH-IN READY")).toBeInTheDocument();
    // Per-feed dollars, scoped to the banner (.weigh-arrive): the same
    // amounts also appear in the weigh-in-ready rail panel, so a bare
    // getByText would match twice. 130 × $0.32, 145 × $0.28, 125 × $0.41.
    const banner = document.querySelector(".weigh-arrive") as HTMLElement;
    expect(banner).not.toBeNull();
    expect(within(banner).getByText("$41.60")).toBeInTheDocument();
    expect(within(banner).getByText("$40.60")).toBeInTheDocument();
    expect(within(banner).getByText("$51.25")).toBeInTheDocument();
    // Total dollars only: $133.45. Never "400 lbs" — pounds across
    // feeds can never be added up for ring-up.
    expect(within(banner).getByText("$133.45")).toBeInTheDocument();
    expect(screen.queryByText(/400 lbs/)).toBeNull();
  });

  it("centers the weights + ring-up as one group, so the banner is one composition, not two islands", () => {
    // Pass 14 (§29, supersedes the Pass 12 centering): centering the
    // per-feed block in its own flex:1 zone still left ~400px of dead
    // maroon between the weights and the ring-up — one-sided dead
    // space reads as a layout accident, and the total floats unowned.
    // The weights and the ring-up are now one centered group with a
    // fixed gap, so the leftover maroon is symmetric outer margin.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    const perFeed = screen.getByTestId("weigh-per-feed");
    expect(perFeed.style.alignItems).toBe("center");
    expect(perFeed.style.flexDirection).toBe("column");
    const row = screen.getByTestId("weigh-row");
    expect(row.style.justifyContent).toBe("center");
  });
});

describe("Pass 35 (§50): the weigh pulse fires only for live arrivals", () => {
  it("a weigh-in restored from a previous session shows its banner but never pulses", () => {
    // The pulse used to live on .weigh-arrive itself, so it ran on
    // every mount — including banners restored from localStorage on
    // load, where it falsely said "just landed". The chime already
    // refused to fire on load; the pulse told the opposite story.
    // .weigh-arrive is the banner's permanent identity class; the
    // pulse is the separate .weigh-pulse-live, added only for live
    // arrivals. Probe35 proved the load case in a real browser: the
    // seeded stack pulsed on load (both banners, weighPulse running).
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [
          {
            id: "notif-old",
            customerNumber: 22,
            lines: [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }],
            receivedAt: Date.now(),
          },
        ],
      })
    );
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    expect(screen.getByText("WEIGH-IN READY")).toBeInTheDocument();
    expect(document.querySelectorAll(".weigh-arrive")).toHaveLength(1);
    expect(document.querySelectorAll(".weigh-pulse-live")).toHaveLength(0);
  });

  it("a live weigh-in pulses for 3s, then the pulse clears while the banner stays", () => {
    // Per-id timers, same shape as the TV's flashIds: after 3s (the
    // animation length) the id leaves the live set, so a later remount
    // (tab switch) never re-pulses an old banner.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(22, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    expect(document.querySelectorAll(".weigh-arrive")).toHaveLength(1);
    expect(document.querySelectorAll(".weigh-pulse-live")).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(document.querySelectorAll(".weigh-pulse-live")).toHaveLength(0);
    expect(document.querySelectorAll(".weigh-arrive")).toHaveLength(1);
    expect(screen.getByText("WEIGH-IN READY")).toBeInTheDocument();
  });
});

describe("Weigh banner stack: hidden on the Weigh-ins tab, footnote said once (DESIGN.md §46)", () => {
  it("hides the banner stack on the Weigh-ins tab and says the footnote once on other tabs", () => {
    // Pass 31 (§46): with two weigh-ins up, the banners duplicated the
    // top two cards of the Weigh-ins list below (same customer, same
    // weights, same dollars, twice on one screen), and the "+N more"
    // line pointed at the tab already open. The footnote used to print
    // inside every banner — twice with two up.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    act(() =>
      captured!.receiveWeighResult(24, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
      ])
    );
    // Two banners on New order, footnote exactly once for the stack.
    expect(screen.getAllByText("WEIGH-IN READY")).toHaveLength(2);
    expect(screen.getAllByText("Captured lines are also on the Weigh-ins tab.")).toHaveLength(1);
    // Open the Weigh-ins tab: the stack is gone, the records remain.
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(screen.queryByText("WEIGH-IN READY")).toBeNull();
    expect(screen.queryByText("Captured lines are also on the Weigh-ins tab.")).toBeNull();
    // Per-card testids, not the name text: "Customer 16" also appears
    // on the Weighed-earlier card below, so a bare name match is ambiguous.
    expect(screen.getByTestId("weighed-card-16")).toBeInTheDocument();
    expect(screen.getByTestId("weighed-card-24")).toBeInTheDocument();
    // Back to New order: nothing was dismissed, so both banners return.
    fireEvent.click(screen.getByRole("button", { name: "New order" }));
    expect(screen.getAllByText("WEIGH-IN READY")).toHaveLength(2);
    expect(screen.getAllByText("Captured lines are also on the Weigh-ins tab.")).toHaveLength(1);
  });
});

describe("Pass 33 (§48): banner stack shows on the Scheduled tab with 3 weigh-ins up", () => {
  it("shows 2 banners + the '+1 more' line + the footnote once above the Scheduled list", () => {
    // Pass 33 (§48): the Scheduled tab was last stressed at volume in
    // Pass 28, before the Pass 31 stack rule (stack shows on New order,
    // Scheduled, and Settings; hides only on the Weigh-ins tab). The
    // Pass 31 test locks New order and Weigh-ins but never opens
    // Scheduled — so the stack-above-the-scheduled-list surface this
    // review exercised in the browser was unlocked. Three weigh-ins up:
    // the two newest banners, the "+1 more" line pointing at the
    // Weigh-ins tab (which is NOT the open tab here), and the footnote
    // exactly once — all above the "Scheduled deliveries" heading.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    act(() =>
      captured!.receiveWeighResult(24, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
      ])
    );
    act(() =>
      captured!.receiveWeighResult(43, [{ feedNumber: 7, fullWeightLb: 340, netLb: 130 }])
    );
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    expect(screen.getByText("Scheduled deliveries")).toBeInTheDocument();
    expect(screen.getAllByText("WEIGH-IN READY")).toHaveLength(2);
    expect(screen.getByText("+1 more weigh-ins — see them on the Weigh-ins tab.")).toBeInTheDocument();
    expect(screen.getAllByText("Captured lines are also on the Weigh-ins tab.")).toHaveLength(1);
    // The destination tab hides the stack; Scheduled does not.
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(screen.queryByText("WEIGH-IN READY")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    expect(screen.getAllByText("WEIGH-IN READY")).toHaveLength(2);
  });
});

describe("Next-up rail: waiting time never wraps mid-phrase", () => {
  it("puts 'waiting N min' on its own nowrap line in the 340px rail", () => {
    // Pass 15 (§30): this used to assert "waiting 31 min" — but 31 min
    // belongs to S. Patel, who is READY, and the age line no longer
    // says "waiting" under a READY word (it contradicts it). L. Chen
    // is the waiting row now: "waiting 14 min", still nowrap.
    renderApp();
    const waiting = screen.getByText(/waiting 14 min/);
    expect(waiting).toBeInTheDocument();
    expect(waiting.style.whiteSpace).toBe("nowrap");
  });

  it("says 'on the board N min', not 'waiting N min', under a READY word", () => {
    // Pass 15 (§30): the rail showed READY in green at the top of the
    // row and "waiting 31 min" at the bottom of the same row. A clerk
    // reading it sees a contradiction: is it ready or waiting? The
    // verb follows the status now.
    renderApp();
    expect(screen.getByText(/on the board 31 min/)).toBeInTheDocument();
    expect(screen.queryByText(/waiting 31 min/)).toBeNull();
  });
});

describe("Totals panel: empty state shows no stray dash", () => {
  it("shows no value line at all for Amount to ring up until a feed and weight are entered", () => {
    // Pass 8: the empty-state "—" rendered at 32px in brass — a stray
    // mark, not a total. Pass 14 (§29): the blank replacement was
    // still a 32px ghost line that pushed the hint to the bottom of
    // the panel, two islands in a quiet stone panel. Empty, there is
    // no value line at all — the hint sits right under the label; the
    // dash survives only as a quiet bone-dim placeholder once a line
    // is half-filled.
    renderApp();
    const amountLabel = screen.getByText("Amount to ring up");
    expect(amountLabel.parentElement!.querySelector(".tnum")).toBeNull();
    expect(screen.getByText("Add a feed and a weight to see the total.")).toBeInTheDocument();
  });

  it("renders as a quiet stone panel when empty, not a maroon slab", () => {
    // Pass 12 (§27): the empty state was a maroon slab with just a
    // label and a hint — maroon is the "money to ring up" signal, and
    // with nothing to ring up it shouted about nothing. Empty, the
    // panel is stone like the rail panels below it; maroon appears
    // only once a feed and a weight are entered.
    renderApp();
    const panel = screen.getByTestId("totals-panel");
    expect(panel.style.background).toBe("var(--color-cream)");
    expect(panel.style.color).toBe("var(--color-ink)");
  });
});

describe("Settings price edits price new orders", () => {
  it("uses the edited price for a new order total", () => {
    const { getByText, getByLabelText, getByRole } = renderApp();

    // Open Settings
    fireEvent.click(getByRole("button", { name: /Settings/i }));

    // Change Feed 7 price to 0.50 — the commit lands on blur (Pass 37,
    // §52), so blur before leaving Settings.
    const priceInput = screen.getByLabelText("Price per lb for Feed 7 Cracked Corn");
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.blur(priceInput);
    fireEvent.click(getByRole("button", { name: /New order/i }));

    // Add a Feed 7 line
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });

    // Total should reflect 100 * 0.50 = 50.00 — twice (§26): once on
    // the per-feed line, once as the ring-up total. A single-feed
    // order still breaks down per feed first.
    expect(screen.getAllByText(/\$50\.00/)).toHaveLength(2);

    // §115: no customer number to type — Send auto-assigns the next
    // number of the day, and the sent card names it.
    fireEvent.click(getByRole("button", { name: /Send order/i }));
    expect(screen.getByText(/Order sent — Customer 1/)).toBeInTheDocument();
  });

  it("rings up at the stored list price", () => {
    const { getByRole } = renderApp();
    fireEvent.click(getByRole("button", { name: /New order/i }));

    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    // §115: the only spinbutton on the form is the qty input — the
    // customer number is read-only text now, never an input.
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });

    // Fixture list price for Feed 7 is 0.32 -> 32.00, twice (§26):
    // per-feed line amount and ring-up total.
    expect(screen.getAllByText(/\$32\.00/)).toHaveLength(2);
  });
});

describe("Settings: negative prices never save", () => {
  it("rejects a negative price and keeps the old one for new orders", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 7 Cracked Corn");
    fireEvent.change(priceInput, { target: { value: "-1" } });
    expect(screen.getByText(/cannot be below \$0\.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    // Still the fixture 0.32, not -1.00 — twice (§26): per-feed
    // line amount and ring-up total.
    expect(screen.getAllByText(/\$32\.00/)).toHaveLength(2);
  });
});

describe("Settings: a half-typed price never zeroes the stored price (Pass 34, §49)", () => {
  it("typing '0.' leaves the stored price alone — no commit, no error", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 9 Layer Pellets");
    fireEvent.change(priceInput, { target: { value: "0." } });
    // No error mid-keystroke, and the stored price is untouched: a
    // new order still rings up at the fixture 0.41. Before the
    // fix, parseFloat("0.") read as 0 and committed $0.00 — the feed
    // rang up free until someone noticed.
    expect(screen.queryByText(/cannot be below \$0\.00/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "9" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$41\.00/)).toHaveLength(2);
  });

  it("a bare '0' typed while aiming for 0.50 does not commit either", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 7 Cracked Corn");
    fireEvent.change(priceInput, { target: { value: "0" } });
    expect(screen.queryByText(/cannot be below \$0\.00/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$32\.00/)).toHaveLength(2);
  });

  it("finishing the half-typed price still commits — 0.45 lands", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 9 Layer Pellets");
    fireEvent.change(priceInput, { target: { value: "0." } });
    fireEvent.change(priceInput, { target: { value: "0.45" } });
    // The commit lands on blur (Pass 37, §52): without it the finished
    // draft is not a stored price yet.
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "9" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$45\.00/)).toHaveLength(2);
  });

  it("blurring after a rejected negative price clears the stale error", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 8 Barley");
    fireEvent.change(priceInput, { target: { value: "-1" } });
    expect(screen.getByText(/cannot be below \$0\.00/)).toBeInTheDocument();
    fireEvent.blur(priceInput);
    // The input shows the stored price again (0.28) and the error is
    // gone with the draft — before the fix it stayed under the valid
    // field. The stored price never moved.
    expect(screen.queryByText(/cannot be below \$0\.00/)).not.toBeInTheDocument();
    // Text input (Pass 37, §52), so the value is the string "0.28".
    expect(priceInput).toHaveValue("0.28");
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "8" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$28\.00/)).toHaveLength(2);
  });
});

describe("Settings: role change needs two taps", () => {
  it("arms on the first tap and only switches on the second", () => {
    // Pass 27 (§42): the "Saved — …" notice is emitted to the store
    // (captured.roleNotice), not rendered by this panel — the panel
    // unmounts on the switch in the real app, so a panel-local message
    // could never paint. Rendering the notice on the new screen is the
    // role router's job, covered in RoleRouter.test.tsx and e2e.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const tvButton = screen.getByRole("button", { name: /TV board/i });
    fireEvent.click(tvButton);
    // First tap only arms: no notice emitted, button asks to confirm.
    expect(captured!.roleNotice).toBeNull();
    expect(screen.getByRole("button", { name: /Tap again/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Tap again/i }));
    expect(captured!.settings.role).toBe("tv");
    expect(captured!.roleNotice).toMatch(/now the TV board/);
    // The panel itself renders no saved-message region at all — the
    // notice is the router toast's job, not this panel's. Pass 56
    // (§71): probe by the saved text, not by role="status" — the
    // header's connection dot now carries role="status" too.
    expect(screen.queryByText(/Saved —/)).toBeNull();
  });

  it("disarms an unconfirmed role change after 10 seconds", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    fireEvent.click(screen.getByRole("button", { name: /TV board/i }));
    expect(screen.getByRole("button", { name: /Tap again/i })).toBeInTheDocument();
    // 10s pass with no second tap: the arm expires, no switch happened.
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.queryByRole("button", { name: /Tap again/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/now the TV board/)).not.toBeInTheDocument();
  });

  it("Pass 69: tapping the already-active role arms VISIBLY — the confirm label shows on it too", () => {
    // §82.5, photographed in probe69: tapping the active Front
    // tablet button armed silently — the label stayed "Front tablet"
    // and the only clue was the helper line below the row. The arm
    // itself is real (a second tap confirms), so the fix is one
    // condition: the confirm label shows on the armed role whether
    // or not it is active. Second tap is a no-op role change plus
    // the saved notice, never a surprise switch.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    fireEvent.click(screen.getByRole("button", { name: /Front tablet/i }));
    expect(captured!.roleNotice).toBeNull();
    expect(screen.getByRole("button", { name: /Tap again/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Tap again/i }));
    expect(captured!.settings.role).toBe("front");
    expect(captured!.roleNotice).toMatch(/now the Front tablet/);
  });
});

describe("Weigh-ins tab: events first, waiting after", () => {
  it("shows the today summary, weighed-earlier orders, and the waiting list", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    // No weigh-in events in the seed data: summary is empty, honestly.
    expect(screen.getByText("Weighed today")).toBeInTheDocument();
    expect(screen.getByText("Nothing weighed yet today.")).toBeInTheDocument();
    // Orders with a captured total but no event: weighed earlier.
    expect(screen.getByText("Weighed earlier")).toBeInTheDocument();
    // S. Patel (ready, 260 lbs net) is one of them.
    expect(screen.getByText(/S\. Patel/)).toBeInTheDocument();
    // Orders with no capture and not done: still waiting.
    expect(screen.getByText(/Still waiting \(3\)/)).toBeInTheDocument();
    expect(screen.getByText(/A\. Garcia/)).toBeInTheDocument();
  });

  it("lists Still waiting oldest first, like the rail and the phone (§34)", () => {
    // Pass 19: the list mapped store order — Garcia (22 min), Thompson
    // (3 min), Chen (14 min) — so the least urgent job sat between the
    // two more urgent ones. Same work order as the rail (§30) and the
    // phone To Pull list (§31): oldest first.
    // Pass 22 (§37): the earlier cards above now carry the same
    // "waiting N min" line, so the tab's full age sequence in DOM
    // order is earlier (Patel 31, Customer 16 6) then Still waiting
    // (Garcia 22, Chen 14, Thompson 3) — both lists oldest-first.
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    const waits = screen.getAllByText(/waiting \d+ min/).map((el) => el.textContent);
    expect(waits).toEqual(["waiting 31 min", "waiting 6 min", "waiting 22 min", "waiting 14 min", "waiting 3 min"]);
  });
});

describe("Pass 15 (§30): quantity first everywhere, earlier cards say each fact once", () => {
  it("lists feed lines quantity-first on the rail, Scheduled tab, and Still waiting rows", () => {
    // The TV tickets are quantity-first ("260 lbs Alfalfa Pellets",
    // the KDS rule); the front listed feed name first in three
    // places. One rule everywhere now.
    renderApp();
    // Rail: S. Patel, ready, 260 lbs Alfalfa Pellets.
    expect(screen.getByText(/260 lbs Alfalfa Pellets/)).toBeInTheDocument();
    // Scheduled tab: M. Johnson, 300 lbs Cracked Corn.
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    expect(screen.getByText(/300 lbs Cracked Corn/)).toBeInTheDocument();
    // Weigh-ins tab, Still waiting: A. Garcia, 200 lbs Cracked Corn.
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    expect(screen.getByText(/200 lbs Cracked Corn/)).toBeInTheDocument();
  });

  it("says the Weighed-earlier note once and drops the duplicate Ring up row on single-feed cards", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    // The note was stamped on every earlier card; now it is said once
    // under the section heading. Pass 64 (§79): the wording changed —
    // a pruned same-day weigh is not "before today".
    expect(screen.getAllByText(/No weigh-in event for these orders/)).toHaveLength(1);
    // Pass 17 (§32): the seed earlier cards are Patel (single-feed)
    // and Customer 16 (three feeds) only. Miller and Brooks are done
    // orders — they used to sit here as if still awaiting ring-up,
    // but a done order's record is the TV Done column and the phone
    // Past tab, not this list, so their amounts are gone from the tab
    // entirely. Patel's single-feed amount appears exactly once, on
    // its line; Customer 16's row survives — $133.45 is a real sum over
    // three feeds, so it is the one "Ring up" left on the tab.
    expect(screen.getAllByText("$78.00")).toHaveLength(1);
    expect(screen.queryByText("$50.40")).toBeNull();
    expect(screen.queryByText("$36.90")).toBeNull();
    expect(screen.queryByText(/D\. Miller/)).toBeNull();
    expect(screen.queryByText(/K\. Brooks/)).toBeNull();
    expect(screen.getAllByText(/Ring up:/)).toHaveLength(1);
    expect(screen.getByText("$133.45")).toBeInTheDocument();
  });

  it("keeps the Ring up row on a multi-feed earlier card, where it is a real sum", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.addOrder({
        id: "ord-40",
        customerNumber: 40,
        customerName: "J. Hale",
        lines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 },
        ],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 2,
        acknowledged: false,
        netLb: 200,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    // 100 × $0.32 + 100 × $0.28 = $60.00, a sum the lines alone do
    // not state — so the row survives here, alongside Customer 16's
    // three-feed $133.45. Two Ring up rows total, both real sums.
    expect(screen.getByText("$60.00")).toBeInTheDocument();
    expect(screen.getAllByText(/Ring up:/)).toHaveLength(2);
  });
});

describe("Settings: saved notice lives in the store, not the panel (Pass 27, §42)", () => {
  it("renders no saved-message region in the panel at all; the switch emits the notice to the store", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    // Pass 15: the message used to reserve a permanent 44px empty
    // slot — a ghost band above "This device" on every Settings
    // visit, the same class as the Pass 14 totals ghost line.
    // Pass 27: the panel renders no saved region at all now, before
    // or after a switch — the notice moved to the store, and the role
    // router renders it as a toast on the screen the device becomes.
    // A panel-local message could never paint: the switch unmounts
    // the panel in the same commit, so the old test asserting the
    // message here was proving the feedback in isolation while the
    // real app never showed it (the Pass 24 flash trap). Pass 56
    // (§71): probe by the saved text, not by role="status" — the
    // header's connection dot now carries role="status" too.
    expect(screen.queryByText(/Saved —/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /TV board/i }));
    fireEvent.click(screen.getByRole("button", { name: /Tap again/i }));
    expect(screen.queryByText(/Saved —/)).toBeNull();
    expect(captured!.roleNotice).toMatch(/now the TV board/);
  });
});

describe("Front tabs: bare pill row, no container box", () => {
  it("renders tabs in a nav with no bone background or border, active tab is a maroon pill", () => {
    // Pass 9 (DESIGN.md 20.3 F3): the segmented-control box was the AI
    // tell in a new place. Tabs are plain text on white; only the active
    // tab is a solid maroon pill.
    // Pass 26 (§41): the background is now var(--color-paper), not
    // transparent — the row is sticky, and list text would show through
    // a transparent row while it is stuck. Paper IS the page
    // background, so at rest it still reads as plain text on white;
    // the "no container box" rule is about bone, not about paper.
    // Updated with the reason recorded, not silently.
    renderApp();
    const nav = screen.getByRole("navigation", { name: /Front counter sections/i });
    expect(nav.style.background).toBe("var(--color-paper)");
    expect(nav.style.background).not.toContain("bone");
    expect(nav.style.borderStyle).toBe("none");
    const active = screen.getByRole("button", { name: /New order/i });
    expect(active.className).toContain("active");
  });

  it("§113: the active pill is one shared element that travels to the tapped tab", () => {
    // The pill is one maroon span per tab set (TabPill), positioned
    // from the active button's measured box and carrying
    // data-active-key. jsdom has no layout engine (all rects are
    // zero), so the test asserts the handoff — the pill's key follows
    // the active tab — and the travel itself is proven by the
    // Playwright mid-slide screenshots in shot.mjs. The frame loop is
    // dead under fake timers, see the FrontApp banner-stack comment.
    renderApp();
    const nav = screen.getByRole("navigation", { name: /Front counter sections/i });
    const pillKey = () => nav.querySelector("span[data-active-key]")?.getAttribute("data-active-key");
    expect(pillKey()).toBe("orders");
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    expect(pillKey()).toBe("scheduled");
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(pillKey()).toBe("weighins");
    // The Settings role switcher is the third tab set: the pill sits
    // on the device's current role. Which role that is depends on
    // sessionStorage (per-tab identity, Pass 39/§54) — the file's
    // beforeEach clears localStorage only, so a role switch in an
    // earlier test leaks into this one and the active role here may be
    // TV, not Front. Assert the pill follows the active role,
    // whichever it is, instead of assuming one.
    fireEvent.click(screen.getByRole("button", { name: /Settings/ }));
    const roleBtns = Array.from(document.querySelectorAll(".seg-btn")).filter((b) =>
      /TV board|Front tablet|Phone remote/.test(b.textContent || "")
    );
    expect(roleBtns).toHaveLength(3);
    const activeRoleBtns = roleBtns.filter((b) => b.classList.contains("active"));
    expect(activeRoleBtns).toHaveLength(1);
    const roleRow = (activeRoleBtns[0] as HTMLElement).closest(".seg");
    expect(roleRow?.querySelector("span[data-active-key]")?.getAttribute("data-active-key")).toBe(
      (activeRoleBtns[0] as HTMLElement).getAttribute("data-pill-key")
    );
  });
});

describe("Front form fits an 820px viewport (Pass 10)", () => {
  it("uses compact chrome: 48px tabs, 48px Send order, so the whole New-order form shows without scrolling", () => {
    // The form used to scroll below 820px: 56px tabs, 64px Send button,
    // 16px header/main padding. Chrome shrank a step; touch targets
    // stay at 48px. jsdom has no layout, so assert the heights that
    // add up to the fit.
    renderApp();
    const tab = screen.getByRole("button", { name: /New order/i });
    expect(tab.style.height).toBe("48px");
    const send = screen.getByRole("button", { name: /^Send order$/i });
    expect(send.style.height).toBe("48px");
  });
});

describe("Front form validation: a half-filled line never sends (Pass 30, §45)", () => {
  // Before this pass the form sent anything:
  // no lines at all ("Order sent — Customer 42: ."), a feed with no
  // weight ("Cracked Corn 0 lbs"), a weight with no feed (silently
  // dropped), and a negative weight ("Cracked Corn -50 lbs") — all
  // with the green success message. A line is complete only with a
  // feed AND a weight over 0 lbs; a fully blank line is ignored.
  // §115: there is no customer number to type anymore — Send
  // auto-assigns the next number of the day — so a refused send is
  // also the proof no number was burned: the board is unchanged.
  const renderWithProbe = () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    return render(<FrontApp />, { wrapper });
  };
  const send = () => fireEvent.click(screen.getByRole("button", { name: /^Send order$/i }));
  const expectNotSent = () => {
    expect(screen.queryByText(/Order sent/)).toBeNull();
    expect(captured!.orders).toHaveLength(INITIAL_ORDERS.length);
  };

  it("refuses an order with no feed lines at all", () => {
    renderWithProbe();
    send();
    expect(screen.getByText("Add at least one feed with a weight.")).toBeInTheDocument();
    expectNotSent();
  });

  it("refuses a feed picked with no weight, naming the line", () => {
    renderWithProbe();
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    send();
    expect(screen.getByText("Line 1: Cracked Corn needs a weight over 0 lbs.")).toBeInTheDocument();
    expectNotSent();
  });

  it("refuses a zero weight and a negative weight, naming the line", () => {
    renderWithProbe();
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "0" } });
    send();
    expect(screen.getByText("Line 1: Cracked Corn needs a weight over 0 lbs.")).toBeInTheDocument();
    expectNotSent();
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "-50" } });
    send();
    expect(screen.getByText("Line 1: Cracked Corn needs a weight over 0 lbs.")).toBeInTheDocument();
    expectNotSent();
  });

  it("refuses a weight typed with no feed, naming the line", () => {
    renderWithProbe();
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "200" } });
    send();
    expect(screen.getByText("Line 1: pick a feed for the 200 lbs.")).toBeInTheDocument();
    expectNotSent();
  });

  it("clears the line error as soon as the line is fixed", () => {
    renderWithProbe();
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    send();
    expect(screen.getByText(/needs a weight over 0 lbs/)).toBeInTheDocument();
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "130" } });
    expect(screen.queryByText(/needs a weight over 0 lbs/)).toBeNull();
    send();
    // First order of the day: Customer 1, auto-assigned at Send.
    expect(screen.getByText(/Order sent — Customer 1: Cracked Corn 130 lbs/)).toBeInTheDocument();
  });

  it("sends a valid line and ignores a fully blank second line", () => {
    renderWithProbe();
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "130" } });
    fireEvent.click(screen.getByRole("button", { name: /Add another feed/i }));
    send();
    expect(screen.getByText(/Order sent — Customer 1: Cracked Corn 130 lbs/)).toBeInTheDocument();
    const sent = captured!.orders.find((o) => o.customerNumber === 1)!;
    expect(sent.lines).toHaveLength(1);
    expect(sent.lines[0].qtyLb).toBe(130);
  });
});

describe("On the board rail: top 3 with status words, no single current order (DESIGN.md §21.2)", () => {
  it("lists the three oldest open orders with a status word each", () => {
    renderApp();
    expect(screen.getByText("On the board")).toBeInTheDocument();
    expect(screen.queryByText("Next up on the board")).not.toBeInTheDocument();
    // Fixture board: S. Patel (ready), A. Garcia (missed), L. Chen (waiting).
    expect(screen.getByText("READY")).toBeInTheDocument();
    expect(screen.getByText("MISSED")).toBeInTheDocument();
    expect(screen.getByText("WAITING")).toBeInTheDocument();
  });

  it("says ON THE SCALE for the weighing order once it reaches the rail", () => {
    // Pass 14 (§29): Customer 16 is weighing, but the rail shows only
    // the three oldest open orders, so it starts off the rail. Mark
    // the three older orders done and it surfaces — as ON THE SCALE,
    // not WAITING.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() => {
      captured!.setStatus("ord-19", "done");
      captured!.setStatus("ord-17", "done");
      captured!.setStatus("ord-21", "done");
    });
    expect(screen.getByText("ON THE SCALE")).toBeInTheDocument();
    expect(screen.getByText("Customer 16")).toBeInTheDocument();
  });
});

describe("Pass 17 (§32): weigh-in surfaces at higher counts — one dollar per surface, newest banner first, done orders out of earlier", () => {
  const weigh = (cust: number, lines: { feedNumber: number; fullWeightLb: number; netLb: number }[]) =>
    act(() => captured!.receiveWeighResult(cust, lines));

  it("drops the Ring up row on a single-feed weighed card, keeps it on a multi-feed one", () => {
    // The weighed event card printed its only dollar twice — on the
    // feed line ("Full 390 · Net 180 · $57.60") and in a "Ring up:
    // $57.60" row below. Same echo Pass 15 killed on the earlier
    // cards and §26.4 on the phone. The row renders only when it is
    // a real sum over more than one feed; the per-feed dollars stay,
    // because the card IS the receipt.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    weigh(22, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }]);
    weigh(16, [
      { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
      { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
      { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    const single = screen.getByTestId("weighed-card-22");
    expect(within(single).getAllByText("$57.60")).toHaveLength(1);
    expect(within(single).queryByText(/Ring up:/)).toBeNull();
    const multi = screen.getByTestId("weighed-card-16");
    expect(within(multi).getByText(/Ring up:/)).toBeInTheDocument();
    expect(within(multi).getByText("$133.45")).toBeInTheDocument();
  });

  it("stacks the two visible weigh banners newest first", () => {
    // slice(-2) in arrival order put the just-chimed weigh-in at the
    // bottom, under an older one — the clerk reads the wrong customer
    // first. The newest arrival belongs on top.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    weigh(16, [
      { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
      { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
      { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
    ]);
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    weigh(22, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }]);
    const banners = document.querySelectorAll(".weigh-arrive");
    expect(banners).toHaveLength(2);
    expect(within(banners[0] as HTMLElement).getByText("Customer 22")).toBeInTheDocument();
    expect(within(banners[1] as HTMLElement).getByText("Customer 16")).toBeInTheDocument();
  });

  it("prints a single-feed amount once on the banner and once in the rail panel, never twice on either", () => {
    // A single-feed banner printed "$57.60" on the per-feed line and
    // again as the 48px RING UP hero; the rail panel did the same
    // ("180 lbs Cracked Corn · $57.60" + "ring up $57.60"). Per-feed
    // dollars are the breakdown — they render only when there is more
    // than one feed to break down. The ring-up always renders: it is
    // the charge, and on the banner it is the co-hero.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    weigh(22, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }]);
    const banner = document.querySelector(".weigh-arrive") as HTMLElement;
    expect(within(banner).getAllByText("$57.60")).toHaveLength(1);
    expect(within(banner).getByText("Cracked Corn")).toBeInTheDocument();
    expect(within(banner).getByText("180 lbs")).toBeInTheDocument();
    // One in the banner hero, one in the rail panel's "ring up" line.
    expect(screen.getAllByText("$57.60")).toHaveLength(2);
  });

  it("keeps per-feed dollars on a multi-feed banner, where they are a real breakdown", () => {
    // Guard the other side of the rule: on a multi-feed banner the
    // per-feed dollars are a real breakdown and must survive.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    weigh(16, [
      { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
      { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
      { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
    ]);
    const banner = document.querySelector(".weigh-arrive") as HTMLElement;
    expect(within(banner).getByText("$41.60")).toBeInTheDocument();
    expect(within(banner).getByText("$40.60")).toBeInTheDocument();
    expect(within(banner).getByText("$51.25")).toBeInTheDocument();
    expect(within(banner).getByText("$133.45")).toBeInTheDocument();
  });
});

describe("Pass 18 (§33): weigh banners scroll away, they never pin over the form", () => {
  it("the banner stack is not sticky — two banners must not cover the 820px viewport while the clerk works the form", () => {
    // Measured in the real browser: with two banners up, the sticky
    // stack pinned 517px of maroon over an 820px viewport while the
    // clerk scrolled to Send order (at 1221px) — the form was worked
    // in a ~300px slot at the bottom and the voice panel slid under
    // the banners. Same mistake the phone already learned (its
    // bottom note is static because a sticky bar covered the last
    // card). The banner's job is the instant of arrival; the rail
    // panel and the Weigh-ins badge carry the weigh-in after it
    // scrolls away. jsdom has no layout, so this asserts the locked
    // property directly; the real-browser measurement asserts the
    // layout (see DESIGN.md §33).
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    act(() =>
      captured!.receiveWeighResult(22, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    expect(document.querySelectorAll(".weigh-arrive")).toHaveLength(2);
    const stack = (document.querySelector(".weigh-arrive") as HTMLElement).parentElement!;
    expect(stack.style.position).not.toBe("sticky");
    expect(stack.style.position).toBe("");
  });
});

describe("Pass 26 (§41): front tab row sticks, so the remembered offset is the reading position", () => {
  it("the section nav is sticky top 0 on opaque paper", () => {
    // Pass 25 (§40) made each front section remember its scroll offset,
    // but the tab row was in-flow below the banners: from the bottom of
    // a 4200px Weigh-ins list the clerk had to scroll up to reach it,
    // and that scroll overwrote the remembered offset at tap time, so
    // returning landed at 167 instead of 3402 (proved with a scrollTo
    // interceptor in the real browser). Sticky keeps the tap from
    // needing a scroll, so the saved offset is the reading position.
    // jsdom has no layout, so this asserts the locked properties
    // directly; the real-browser e2e proves the round trip. The
    // background must be opaque paper, not transparent, or list text
    // shows through while the row is stuck.
    renderApp();
    const nav = screen.getByRole("navigation", { name: "Front counter sections" });
    expect(nav.style.position).toBe("sticky");
    expect(nav.style.top).toBe("0px");
    expect(nav.style.background).toBe("var(--color-paper)");
    expect(nav.style.zIndex).toBe("10");
  });
});

describe("Pass 20 (§35): Scheduled cards say the day, time, and delivery once", () => {
  it("drops the per-card 'Tuesday at 8:00 AM' line and the DELIVERY tag", () => {
    // The intro already says "Deliveries go out on Tuesday. They show
    // on the board at 8:00 AM", from the same global setting the card
    // used to repeat — every card printed the identical string, 8
    // times at 8 scheduled, so the per-card line could never add
    // "individual scheduling visibility" (the card never read the
    // per-order showTime). And every scheduled order is a delivery
    // by type (ScheduledOrder carries delivery: true), so the
    // DELIVERY tag distinguished nothing on a tab that is only
    // deliveries. Both gone; the card keeps customer + feed lines.
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    expect(screen.getByText(/Deliveries go out on Tuesday/)).toBeInTheDocument();
    expect(screen.queryByText(/Tuesday at 8:00 AM/)).toBeNull();
    expect(screen.queryByText("DELIVERY")).toBeNull();
    expect(screen.getByText(/Customer 20/)).toBeInTheDocument();
    expect(screen.getByText(/300 lbs Cracked Corn/)).toBeInTheDocument();
    // Re-review: deleting the third line left the card 170px tall
    // with the two text lines pinned to the top and ~120px of dead
    // card below them on the left, while the button stack fills the
    // right. The text block is vertically centered against the
    // buttons now, so the card reads as one row.
    const card = screen.getByText(/Customer 20/).closest(".card") as HTMLElement;
    expect(card.style.alignItems).toBe("center");
  });
});

describe("Pass 22 (§37): Weighed earlier sorts oldest-first and shows its age; Scheduled empty state says Tuesday once", () => {
  it("lists Weighed earlier oldest first, with 'waiting N min' on each card", () => {
    // The earlier filter had no sort: at 5 earlier orders the list ran
    // in store insertion order (Diaz 9 first, Alvarez 41 second), the
    // last unsorted work list in the app — rail (§30), Still waiting
    // (§34), and the phone lists (§31) all sort oldest-first. And the
    // cards showed no age at all, while the Still waiting rows below
    // show "waiting N min". Two orders are added in an order that
    // defeats insertion order: Hale (41) first, then Fox (20) — addOrder
    // prepends, so without the sort the list would read Fox, Hale,
    // Patel, Customer 16. With it: 41, 31, 20, 6.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.addOrder({
        id: "ord-40",
        customerNumber: 40,
        customerName: "J. Hale",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 41,
        acknowledged: false,
        netLb: 200,
      })
    );
    act(() =>
      captured!.addOrder({
        id: "ord-41",
        customerNumber: 41,
        customerName: "M. Fox",
        lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 150, pricePerLb: 0.28 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 20,
        acknowledged: false,
        netLb: 150,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    const cards = document.querySelectorAll('[data-testid^="earlier-card-"]');
    expect([...cards].map((c) => c.getAttribute("data-testid"))).toEqual([
      "earlier-card-40",
      "earlier-card-19",
      "earlier-card-41",
      "earlier-card-16",
    ]);
    // Each card carries its age, same clock as Still waiting (ageMin,
    // minutes since the order came in).
    expect(within(screen.getByTestId("earlier-card-40")).getByText("waiting 41 min")).toBeInTheDocument();
    expect(within(screen.getByTestId("earlier-card-19")).getByText("waiting 31 min")).toBeInTheDocument();
    expect(within(screen.getByTestId("earlier-card-16")).getByText("waiting 6 min")).toBeInTheDocument();
  });

  it("says Tuesday once on an empty Scheduled tab", () => {
    // The intro says "Deliveries go out on Tuesday" and the empty
    // state said "No deliveries scheduled for Tuesday yet." — the day
    // twice in adjacent lines, the Pass 20 defect 2 class. The empty
    // state drops the day; the intro carries it.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() => captured!.cancelScheduled("sch-20"));
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    expect(screen.getByText("No deliveries scheduled yet.")).toBeInTheDocument();
    expect(screen.queryByText(/for Tuesday yet/)).toBeNull();
    expect(screen.getAllByText(/Tuesday/)).toHaveLength(1);
  });
});

describe("Pass 23 (§38): fresh-eyes sweep — each fact once on the voice notice and the Settings price panel", () => {
  it("says talk is not available once, then the typed fallback (§115)", () => {
    // §115: talk runs on the device when the browser exposes Web
    // Speech; jsdom exposes none, so the panel says so once, in
    // one line, and the typed path below is the whole entry. No
    // banner about any connection state, anywhere.
    renderApp();
    expect(
      screen.getByText("Talk is not available in this browser. Type the order below and it works the same way.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/not connected/i)).toBeNull();
    expect(screen.queryByText(/disconnected/i)).toBeNull();
    expect(screen.queryByText(/voice service/i)).toBeNull();
  });

  it("says the price-change scope once, in the exact 'new orders only' line", () => {
    // The panel read "Change them here and they update everywhere."
    // then, directly below, "Any price you change here is used for
    // every new order from now on." — the same fact twice, and the
    // first is the loose one ("everywhere" reads retroactive). The
    // first clause goes; the second keeps the exact scope.
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    expect(screen.queryByText(/update everywhere/)).toBeNull();
    expect(screen.getByText("Any price you change here is used for every new order from now on.")).toBeInTheDocument();
  });

  it("with an empty feed list, Settings says the list is empty and offers Add feed", () => {
    // The live app starts with no feed list (no placeholder prices):
    // the panel must say so plainly and offer the way to fill it in,
    // not render an empty price table.
    localStorage.setItem(LS_KEY, JSON.stringify(fixtureState({ feeds: [] })));
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    expect(screen.getByText(/No feeds in the list yet/)).toBeInTheDocument();
    expect(document.querySelector("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Add feed" })).toBeInTheDocument();
    expect(screen.getByLabelText("New feed number")).toBeInTheDocument();
    expect(screen.getByLabelText("New feed name")).toBeInTheDocument();
    expect(screen.getByLabelText("New feed price per lb")).toBeInTheDocument();
  });

  it("Add feed puts the feed on the list, and the order form offers it", () => {
    // The list is filled in from Settings: a feed added here appears
    // in the order form's feed picker with its name and price.
    localStorage.setItem(LS_KEY, JSON.stringify(fixtureState({ feeds: [] })));
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    fireEvent.change(screen.getByLabelText("New feed number"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("New feed name"), { target: { value: "Test Feed" } });
    fireEvent.change(screen.getByLabelText("New feed price per lb"), { target: { value: "0.35" } });
    fireEvent.click(screen.getByRole("button", { name: "Add feed" }));
    expect(screen.getByLabelText("Price per lb for Feed 12 Test Feed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    expect(screen.getByRole("option", { name: "Feed 12 · Test Feed" })).toBeInTheDocument();
  });

  it("Add feed refuses a duplicate number, a missing name, and a zero price", () => {
    localStorage.setItem(LS_KEY, JSON.stringify(fixtureState({ feeds: [] })));
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    fireEvent.change(screen.getByLabelText("New feed number"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("New feed name"), { target: { value: "Test Feed" } });
    fireEvent.change(screen.getByLabelText("New feed price per lb"), { target: { value: "0.35" } });
    fireEvent.click(screen.getByRole("button", { name: "Add feed" }));
    // Duplicate number.
    fireEvent.change(screen.getByLabelText("New feed number"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("New feed name"), { target: { value: "Other" } });
    fireEvent.change(screen.getByLabelText("New feed price per lb"), { target: { value: "0.40" } });
    fireEvent.click(screen.getByRole("button", { name: "Add feed" }));
    expect(screen.getByText("Feed 12 is already on the list.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Price per lb for Feed 12 Other")).toBeNull();
    // Missing name.
    fireEvent.change(screen.getByLabelText("New feed number"), { target: { value: "13" } });
    fireEvent.change(screen.getByLabelText("New feed name"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("New feed price per lb"), { target: { value: "0.40" } });
    fireEvent.click(screen.getByRole("button", { name: "Add feed" }));
    expect(screen.getByText("Enter a feed name.")).toBeInTheDocument();
    // Zero price.
    fireEvent.change(screen.getByLabelText("New feed name"), { target: { value: "Other" } });
    fireEvent.change(screen.getByLabelText("New feed price per lb"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Add feed" }));
    expect(screen.getByText("Enter a price over $0.00 per lb.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Price per lb for Feed 13 Other")).toBeNull();
  });
});

describe("Voice transcript: follows itself, asks each question once (DESIGN.md §39)", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };

  it("asks the pending question once — as the pi bubble, not also under the input", () => {
    // "customer 16" names a customer but no feed and no action, so the
    // board asks "Which feed?" (Pass 93, §107: feed before action).
    // It used to render twice: the pi bubble in the transcript AND an
    // italic line under the input. The bubble is the prompt now that
    // the box auto-scrolls to it.
    // (Pass 90, §104: "customer 16 feed 7" no longer asks — a complete
    // order sentence approves as an order — so the once-rendering case
    // uses the shape that still asks.)
    renderApp();
    typeOrder("customer 16");
    expect(screen.getAllByText("Which feed?")).toHaveLength(1);
    expect(screen.getByTestId("voice-transcript")).toBeInTheDocument();
  });

  it("pins the transcript to the latest message instead of stranding it below the fold", () => {
    // jsdom has no layout (scrollHeight is 0), so the box's scrollHeight
    // is mocked to a tall value after the first message; the second
    // message must then pin scrollTop to it.
    renderApp();
    typeOrder("customer 16 feed 7");
    const box = screen.getByTestId("voice-transcript");
    Object.defineProperty(box, "scrollHeight", { value: 500, configurable: true });
    typeOrder("customer 17 feed 3");
    expect(box.scrollTop).toBe(500);
  });
});

describe("Pass 50 (§65): a fragment answer to the pending voice question resolves it", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  // The approval card is the proof the pending order completed: its
  // heading names the customer and its Send order button is the only
  // one inside the voice section (the form's sits outside it). Scoped
  // to that section because the feed <option> in the form carries the
  // same "Feed 7 · Cracked Corn" text as the approval line.
  const voiceSection = () =>
    screen.getByText("Talk to take an order").closest("section") as HTMLElement;
  const approvalFor = (customer: number) => {
    const voice = within(voiceSection());
    expect(voice.getByText(`Customer ${customer}`, { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 7 · Cracked Corn")).toBeInTheDocument();
  };

  it("a bare '16' answers 'Which customer?' — it does not re-ask", () => {
    renderApp();
    typeOrder("feed 7 capture");
    expect(screen.getByText("Which customer?", { exact: true })).toBeInTheDocument();
    typeOrder("16");
    expect(screen.queryAllByText("Which customer?", { exact: true })).toHaveLength(1);
    approvalFor(16);
  });

  it("a bare '16.' with a spoken period still answers 'Which customer?'", () => {
    renderApp();
    typeOrder("feed 7 capture");
    typeOrder("16.");
    expect(screen.queryAllByText("Which customer?", { exact: true })).toHaveLength(1);
    approvalFor(16);
  });

  it("'customer 16' answers 'Which customer?' and keeps the pending feed", () => {
    // The old rule treated any named customer as a fresh order, so the
    // pending feed 7 and capture were thrown away and the board asked
    // "Tare or full weight?" instead of approving.
    renderApp();
    typeOrder("feed 7 capture");
    typeOrder("customer 16");
    expect(screen.queryByText("Tare or full weight?", { exact: true })).toBeNull();
    approvalFor(16);
  });

  it("a bare '7' answers 'Which feed?'", () => {
    renderApp();
    typeOrder("customer 16 capture");
    expect(screen.getByText("Which feed?", { exact: true })).toBeInTheDocument();
    typeOrder("7");
    expect(screen.queryAllByText("Which feed?", { exact: true })).toHaveLength(1);
    approvalFor(16);
  });

  it("a bare 'sixteen' to 'Which customer?' asks 16-or-60, and 60 resolves it", () => {
    renderApp();
    typeOrder("feed 7 capture");
    typeOrder("sixteen");
    expect(screen.getByText("Did you say 16 or 60? Tap one:")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "60" }));
    approvalFor(60);
  });

  it("a bare 'sixteen' to 'Which feed?' asks 16-or-60 on the feed, and 60 resolves it", () => {
    renderApp();
    typeOrder("customer 16 capture");
    typeOrder("sixteen");
    expect(screen.getByText("Did you say 16 or 60? Tap one:")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "60" }));
    const voice = within(voiceSection());
    expect(voice.getByText("Customer 16", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 60 · Feed 60")).toBeInTheDocument();
  });

  it("a DIFFERENT customer still starts a fresh order instead of merging", () => {
    renderApp();
    typeOrder("customer 16 feed 7");
    // Pass 90 (§104): a complete order sentence now approves as an order
    // instead of asking "Tare or full weight?". §115: the order
    // approval shows the NEXT auto number (1), not the spoken 16.
    approvalFor(1);
    typeOrder("customer 17 feed 8 capture");
    const voice = within(voiceSection());
    expect(voice.getByText("Customer 17", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 8 · Barley")).toBeInTheDocument();
  });

  it("the approval card names the action that was said, not whether a weight was typed", () => {
    // The label used to read quantityLb: "capture" with no pounds
    // showed TARE, and "tare" with pounds showed FULL WEIGHT — the
    // review card reported the opposite of what the clerk said.
    renderApp();
    typeOrder("customer 16 feed 7 capture");
    let voice = within(voiceSection());
    expect(voice.getByText("Full Weight")).toBeInTheDocument();
    expect(voice.queryByText("Tare", { exact: true })).toBeNull();
    fireEvent.click(voice.getByRole("button", { name: "Fix it" }));
    typeOrder("customer 16 feed 7 tare");
    voice = within(voiceSection());
    expect(voice.getByText("Tare", { exact: true })).toBeInTheDocument();
    expect(voice.queryByText("Full Weight")).toBeNull();
    fireEvent.click(voice.getByRole("button", { name: "Fix it" }));
    typeOrder("customer 16 feed 7 tare 400 pounds");
    voice = within(voiceSection());
    expect(voice.getByText("Tare", { exact: true })).toBeInTheDocument();
    expect(voice.queryByText("Full Weight")).toBeNull();
  });
});

describe("Pass 90 (§104): a plain typed order sentence lands as an order, not the weigh question", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  const voiceSection = () =>
    screen.getByText("Talk to take an order").closest("section") as HTMLElement;
  // The approval card is the proof the sentence landed as an order: its
  // heading names the customer, its label reads Order (not Tare), and
  // the weigh question is nowhere on the page. §115: the heading
  // names the NEXT auto number (1 on a fresh day), not the number
  // the clerk happened to say — Send assigns it.
  const approvalAsOrder = (customer: number, feedLine: string, qty?: string) => {
    const voice = within(voiceSection());
    expect(voice.getByText(`Customer ${customer}`, { exact: true })).toBeInTheDocument();
    expect(voice.getByText(feedLine)).toBeInTheDocument();
    if (qty) expect(voice.getByText(qty)).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("Tare or full weight?", { exact: true })).toBeNull();
  };

  it("customer 16 feed 7 400 pounds approves as an order", () => {
    renderApp();
    typeOrder("customer 16 feed 7 400 pounds");
    approvalAsOrder(1, "Feed 7 · Cracked Corn", "400 lbs");
  });

  it("the Pass 89 sentence approves as an order: Customer 41 wants 200 pounds of cracked corn", () => {
    renderApp();
    typeOrder("Customer 41 wants 200 pounds of cracked corn");
    approvalAsOrder(1, "Feed 7 · Cracked Corn", "200 lbs");
  });

  it("the word 'order' is not needed, and does not break it either", () => {
    renderApp();
    typeOrder("order customer 16 feed 7 400 pounds");
    approvalAsOrder(1, "Feed 7 · Cracked Corn", "400 lbs");
  });

  it("customer 16 feed 7, no quantity yet, approves as an order", () => {
    renderApp();
    typeOrder("customer 16 feed 7");
    approvalAsOrder(1, "Feed 7 · Cracked Corn");
  });

  it("an order with no customer approves as an order — it never asks Which customer (§115.8)", () => {
    renderApp();
    typeOrder("200 pounds of cracked corn");
    approvalAsOrder(1, "Feed 7 · Cracked Corn", "200 lbs");
    expect(screen.queryByText("Which customer?", { exact: true })).toBeNull();
  });

  it("a bare '7' to 'Which feed?' on an order fills the feed, not a customer (§115.8)", () => {
    renderApp();
    typeOrder("130 pounds");
    expect(screen.getByText("Which feed?", { exact: true })).toBeInTheDocument();
    typeOrder("7");
    approvalAsOrder(1, "Feed 7 · Cracked Corn", "130 lbs");
    expect(screen.queryByText("Which customer?", { exact: true })).toBeNull();
  });

  it("an ambiguous spoken number on an order is ignored, never resolved with tap choices (§115.8)", () => {
    renderApp();
    typeOrder("sixteen feed 7");
    expect(screen.queryByText("Did you say 16 or 60? Tap one:")).toBeNull();
    approvalAsOrder(1, "Feed 7 · Cracked Corn");
    expect(screen.queryByText("Which customer?", { exact: true })).toBeNull();
  });

  it("the weigh words still approve as weigh captures, not orders", () => {
    renderApp();
    typeOrder("customer 16 feed 7 capture");
    let voice = within(voiceSection());
    expect(voice.getByText("Full Weight")).toBeInTheDocument();
    expect(voice.queryByText("Order", { exact: true })).toBeNull();
    fireEvent.click(voice.getByRole("button", { name: "Fix it" }));
    typeOrder("customer 43 feed 8 tare");
    voice = within(voiceSection());
    expect(voice.getByText("Tare", { exact: true })).toBeInTheDocument();
    expect(voice.queryByText("Order", { exact: true })).toBeNull();
  });

  it("answering the feed question with a feed asks the weigh question, then 'tare' completes the capture", () => {
    // "customer 16" alone asks "Which feed?" (Pass 93, §107: feed
    // before action — no feed to complete an order with, and no weigh
    // word to assume a capture), and a feed fragment answers THAT
    // question: the feed fills in, the weigh question follows until a
    // weigh word arrives. This is the locked weigh fragment flow
    // ("customer 42" -> "feed 7" -> "tare", e2e/weigh65.spec.ts) in
    // miniature — the feed does NOT convert a pending question into an
    // order. Only a FRESH complete sentence does that (the tests above).
    renderApp();
    typeOrder("customer 16");
    expect(screen.getByText("Which feed?", { exact: true })).toBeInTheDocument();
    typeOrder("feed 7");
    expect(screen.getByText("Tare or full weight?", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("Order", { exact: true })).toBeNull();
    typeOrder("tare");
    const voice = within(voiceSection());
    expect(voice.getByText("Customer 16", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 7 · Cracked Corn")).toBeInTheDocument();
    expect(voice.getByText("Tare", { exact: true })).toBeInTheDocument();
  });

  it("the approval Send order fills the form with the ordered lines", () => {
    renderApp();
    typeOrder("customer 16 feed 7 400 pounds");
    const voice = within(voiceSection());
    fireEvent.click(voice.getByRole("button", { name: "Send order" }));
    // §115: an order names no customer number in the fill message —
    // Send assigns it. The form shows the next number read-only.
    expect(screen.getByText("Filled in. Feed 7. Check it, then send it.")).toBeInTheDocument();
    expect(screen.getByText("Customer #1")).toBeInTheDocument();
    const numbers = screen.getAllByRole("spinbutton");
    expect(numbers).toHaveLength(1);
    expect(numbers[0]).toHaveValue(400);
  });
});

describe("Pass 91 (§105): a single-word feed shorthand lands as an order, a rejected word still asks", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  const voiceSection = () =>
    screen.getByText("Talk to take an order").closest("section") as HTMLElement;

  it("Pass 93 (§107): 'customer 16 400 pounds' asks which feed, then the weigh question, then tare completes", () => {
    // The sentence is genuinely ambiguous (order or weigh) — the board
    // must not assume weigh intent by asking "Tare or full weight?".
    renderApp();
    typeOrder("customer 16 400 pounds");
    expect(screen.getByText("Which feed?", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("Tare or full weight?", { exact: true })).toBeNull();
    expect(screen.queryByText("Order", { exact: true })).toBeNull();
    typeOrder("feed 7");
    expect(screen.getByText("Tare or full weight?", { exact: true })).toBeInTheDocument();
    typeOrder("tare");
    const voice = within(voiceSection());
    expect(voice.getByText("Customer 16", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 7 · Cracked Corn")).toBeInTheDocument();
    expect(voice.getByText("Tare", { exact: true })).toBeInTheDocument();
  });

  it("Pass 93 (§107): '16 400 pounds' asks which feed instead of approving a phantom Feed 400", () => {
    renderApp();
    typeOrder("16 400 pounds");
    expect(screen.getByText("Which feed?", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("Feed 400", { exact: true })).toBeNull();
    expect(screen.queryByText("Order", { exact: true })).toBeNull();
  });

  it("'customer 16 corn 400 pounds' approves as an order for Cracked Corn", () => {
    renderApp();
    typeOrder("customer 16 corn 400 pounds");
    const voice = within(voiceSection());
    // §115: the order approval shows the next auto number, not 16.
    expect(voice.getByText("Customer 1", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 7 · Cracked Corn")).toBeInTheDocument();
    expect(voice.getByText("400 lbs")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("Tare or full weight?", { exact: true })).toBeNull();
  });

  it("'customer 16 alfalfa 200 pounds' approves as an order for Alfalfa Pellets", () => {
    renderApp();
    typeOrder("customer 16 alfalfa 200 pounds");
    const voice = within(voiceSection());
    expect(voice.getByText("Feed 11 · Alfalfa Pellets")).toBeInTheDocument();
    expect(voice.getByText("200 lbs")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
  });

  it("'pellets' still asks — it names two feeds, so no approval card appears", () => {
    // Pass 92 (§106): the question is now the specific one — "Which
    // pellets: Layer or Alfalfa?" with two tap choices — not the generic
    // "Tare or full weight?" / "Which feed?" this test used to expect.
    // The word still asks, and still no approval card appears.
    renderApp();
    typeOrder("customer 16 pellets 200 pounds");
    expect(screen.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("Order", { exact: true })).toBeNull();
    typeOrder("customer 16 pellets capture");
    // The transcript keeps both asks: the question appears twice, once
    // per sentence, and still no approval card.
    expect(screen.getAllByText("Which pellets: Layer or Alfalfa?", { exact: true })).toHaveLength(2);
    expect(screen.queryByText("Order", { exact: true })).toBeNull();
  });
});

describe("Pass 92 (§106): 'Which pellets?' is a tap-choice — Layer or Alfalfa, same approval as typing the feed", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  const voiceSection = () =>
    screen.getByText("Talk to take an order").closest("section") as HTMLElement;
  const tapChoice = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };

  it("asks which pellets with two tap choices, no approval card yet", () => {
    renderApp();
    typeOrder("customer 16 pellets 200 pounds");
    const voice = within(voiceSection());
    expect(voice.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeInTheDocument();
    expect(voice.getByRole("button", { name: "Layer Pellets" })).toBeInTheDocument();
    expect(voice.getByRole("button", { name: "Alfalfa Pellets" })).toBeInTheDocument();
    expect(voice.queryByText("Order", { exact: true })).toBeNull();
    expect(screen.queryByText("Tare or full weight?", { exact: true })).toBeNull();
    expect(screen.queryByText("Which feed?", { exact: true })).toBeNull();
  });

  it("tapping Layer Pellets approves as ORDER for Feed 9, exactly as typing 'layer pellets' would", () => {
    renderApp();
    typeOrder("customer 16 pellets 200 pounds");
    tapChoice("Layer Pellets");
    const voice = within(voiceSection());
    // §115: the order approval shows the next auto number, not 16.
    expect(voice.getByText("Customer 1", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 9 · Layer Pellets")).toBeInTheDocument();
    expect(voice.getByText("200 lbs")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
    // The question bubble stays in the transcript as the record of what
    // was asked — but the choice buttons are gone once tapped.
    expect(voice.queryByRole("button", { name: "Layer Pellets" })).toBeNull();
    expect(voice.queryByRole("button", { name: "Alfalfa Pellets" })).toBeNull();
  });

  it("tapping Alfalfa Pellets approves as ORDER for Feed 11", () => {
    renderApp();
    typeOrder("customer 16 pellets 200 pounds");
    tapChoice("Alfalfa Pellets");
    const voice = within(voiceSection());
    expect(voice.getByText("Feed 11 · Alfalfa Pellets")).toBeInTheDocument();
    expect(voice.getByText("200 lbs")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
  });

  it("a capture sentence plus a tap still approves FULL WEIGHT, never ORDER", () => {
    renderApp();
    typeOrder("customer 16 pellets capture");
    expect(screen.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeInTheDocument();
    tapChoice("Layer Pellets");
    const voice = within(voiceSection());
    expect(voice.getByText("Feed 9 · Layer Pellets")).toBeInTheDocument();
    expect(voice.getByText("Full Weight")).toBeInTheDocument();
    expect(voice.queryByText("Order", { exact: true })).toBeNull();
  });

  it("a tare sentence plus a tap still approves TARE", () => {
    renderApp();
    typeOrder("customer 16 pellets tare");
    expect(screen.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeInTheDocument();
    tapChoice("Alfalfa Pellets");
    const voice = within(voiceSection());
    expect(voice.getByText("Feed 11 · Alfalfa Pellets")).toBeInTheDocument();
    expect(voice.getByText("Tare")).toBeInTheDocument();
    expect(voice.queryByText("Order", { exact: true })).toBeNull();
  });

  it("typing the feed name after the question completes the same way as a tap", () => {
    renderApp();
    typeOrder("customer 16 pellets 200 pounds");
    typeOrder("layer");
    const voice = within(voiceSection());
    expect(voice.getByText("Feed 9 · Layer Pellets")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
  });

  it("typing the feed number after the question completes the same way as a tap", () => {
    renderApp();
    typeOrder("customer 16 pellets 200 pounds");
    typeOrder("11");
    const voice = within(voiceSection());
    expect(voice.getByText("Feed 11 · Alfalfa Pellets")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
  });

  it("pellets with no customer asks which pellets first, never for a customer (§115.8)", () => {
    renderApp();
    typeOrder("pellets 200 pounds");
    expect(screen.queryByText("Which customer?", { exact: true })).toBeNull();
    expect(screen.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeInTheDocument();
    tapChoice("Alfalfa Pellets");
    const voice = within(voiceSection());
    // §115: the order approval shows the next auto number, not a spoken one.
    expect(voice.getByText("Customer 1", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 11 · Alfalfa Pellets")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
  });

  it("an ambiguous number plus pellets goes straight to which pellets, never 16-or-60 (§115.8)", () => {
    renderApp();
    typeOrder("customer sixteen pellets 200 pounds");
    expect(screen.queryByText("Did you say 16 or 60? Tap one:")).toBeNull();
    expect(screen.getByText("Which pellets: Layer or Alfalfa?", { exact: true })).toBeInTheDocument();
    tapChoice("Layer Pellets");
    const voice = within(voiceSection());
    // §115: the order approval shows the next auto number, not 16.
    expect(voice.getByText("Customer 1", { exact: true })).toBeInTheDocument();
    expect(voice.getByText("Feed 9 · Layer Pellets")).toBeInTheDocument();
    expect(voice.getByText("Order", { exact: true })).toBeInTheDocument();
  });
});

describe("Pass 37 (§52): a price commits on blur, never mid-keystroke; a price edit never re-prices an open weigh-in", () => {
  it("typing '1.' keystroke by keystroke never commits $1.00 — the integer prefix is not a price until blur", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 9 Layer Pellets");
    // Real typing delivers one change per keystroke: "1" lands before
    // the ".". Commit-on-change stored $1.00 at that first keystroke,
    // so an abandoned "1." edit silently re-priced the feed — the Pass
    // 34 guard only ever saw the finished string in tests. With the
    // commit on blur, the draft is just a draft until the clerk leaves
    // the field, and "1." is half-typed, so the stored 0.41 survives.
    fireEvent.change(priceInput, { target: { value: "1" } });
    fireEvent.change(priceInput, { target: { value: "1." } });
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "9" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$41\.00/)).toHaveLength(2);
  });

  it("finishing a $1 price still commits on blur — 1.25 lands", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 9 Layer Pellets");
    fireEvent.change(priceInput, { target: { value: "1" } });
    fireEvent.change(priceInput, { target: { value: "1." } });
    fireEvent.change(priceInput, { target: { value: "1.25" } });
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "9" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$125\.00/)).toHaveLength(2);
  });

  it("Enter commits the finished price — the clerk need not click away", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 9 Layer Pellets");
    fireEvent.change(priceInput, { target: { value: "0.45" } });
    // The input must be focused for Enter to blur it — in a real
    // browser it is (the clerk is typing in it); jsdom needs the
    // focus set explicitly before the keydown.
    priceInput.focus();
    fireEvent.keyDown(priceInput, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "9" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$45\.00/)).toHaveLength(2);
  });

  it("a price edit never re-prices an open weigh-in — banner, rail, and Weigh-ins tab keep the order-time price", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    // Customer 16 capture: 130 / 145 / 125 at the order-time prices.
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    // Re-price Cracked Corn 0.32 → 0.50. A new order must see $50.00
    // for 100 lbs — but the already-weighed $133.45 must not move:
    // before this fix the banner, rail, and tab all read the live
    // price and the ring-up jumped to $170.75.
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 7 Cracked Corn");
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const banner = document.querySelector(".weigh-arrive") as HTMLElement;
    expect(within(banner).getByText("$41.60")).toBeInTheDocument();
    expect(within(banner).getByText("$40.60")).toBeInTheDocument();
    expect(within(banner).getByText("$51.25")).toBeInTheDocument();
    expect(within(banner).getByText("$133.45")).toBeInTheDocument();
    // The same $133.45 twice on the New order screen: banner + rail
    // "Weigh-in ready" panel. The rail priced the same capture.
    expect(screen.getAllByText("$133.45")).toHaveLength(2);
    // The Weigh-ins tab hides the banner stack (Pass 31), so its two
    // $133.45s are the summary "To ring up" and the weighed card.
    // The tab carries the unread badge while the weigh-in is unseen,
    // so its accessible name is "Weigh-ins 1", not bare "Weigh-ins".
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(screen.getAllByText("$133.45")).toHaveLength(2);
    expect(screen.getByText("$41.60")).toBeInTheDocument();
    // And the new price still prices a NEW order: 100 lbs is $50.00.
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    expect(screen.getAllByText(/\$50\.00/)).toHaveLength(2);
  });

  it("a price edit never re-prices a weighed-earlier card either", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.addOrder({
        id: "ord-40",
        customerNumber: 40,
        customerName: "J. Hale",
        lines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 },
        ],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 2,
        acknowledged: false,
        netLb: 200,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 7 Cracked Corn");
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    const card = screen.getByTestId("earlier-card-40");
    // 100 × $0.32 + 100 × $0.28 = $60.00 at the order-time prices.
    // At the live price it would read $50.00 + $28.00 = $78.00.
    expect(within(card).getByText("$32.00")).toBeInTheDocument();
    expect(within(card).getByText("$28.00")).toBeInTheDocument();
    expect(within(card).getByText("$60.00")).toBeInTheDocument();
    expect(within(card).queryByText("$78.00")).toBeNull();
  });
});

describe("Pass 38 (§53): weighed card keeps the short annotation after the order is marked done", () => {
  it("still shows 'ordered 200 lbs · short 20 lbs' on the done order's card", () => {
    // The weighed card's ordered-qty lookup excluded done orders, so
    // the moment the order was marked done the card lost its ordered
    // qty — and with it the short annotation, the one line that says
    // the fill was short. The probe proved it live: the annotation
    // was there before done, gone after, back after undo.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    // Garcia ordered 200 lbs Cracked Corn; the back weighed 180.
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    const card = screen.getByTestId("weighed-card-17");
    expect(within(card).getByText(/short 20 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/ordered 200 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/\$57\.60/)).toBeInTheDocument();
    // Mark it done: the card is the record of what was weighed, and
    // the short fill is part of that record — it must not vanish with
    // the order's open status.
    act(() => captured!.setStatus("ord-17", "done"));
    expect(within(card).getByText(/short 20 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/ordered 200 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/\$57\.60/)).toBeInTheDocument();
  });
});

describe("Pass 52 (§67): Weigh-ins strip 'To ring up' counts the latest weigh per customer, not every event", () => {
  it("a re-weigh does not double-count: 190 lbs then 180 lbs rings up $57.60, not $118.40", () => {
    // Garcia ordered 200 lbs Cracked Corn; the back weighed 190, then
    // re-weighed 180. The second capture replaces the first on the
    // order (§66), so the ticket, the phone, and Done all say $57.60
    // — but the strip summed every event and read $118.40, the one
    // surface disagreeing with the rest. The probe proved it live.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 410, netLb: 190 }])
    );
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    // Both banners stay — the record of both weighs — newest first.
    const banners = document.querySelectorAll(".weigh-arrive");
    expect(banners).toHaveLength(2);
    expect(within(banners[0] as HTMLElement).getByText("$57.60")).toBeInTheDocument();
    expect(within(banners[1] as HTMLElement).getByText("$60.80")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    // Both event cards stay too.
    expect(screen.getAllByTestId("weighed-card-17")).toHaveLength(2);
    // But the strip sums only the latest per customer: $57.60 twice
    // on the tab (strip + the new card's line), never $118.40.
    expect(screen.getAllByText("$57.60")).toHaveLength(2);
    expect(screen.queryByText("$118.40")).toBeNull();
  });

  it("two different customers still add up: Garcia $57.60 + Customer 16 $133.45 = $191.05", () => {
    // The latest-per-customer rule must not drop a whole customer:
    // two customers' latest weighs sum, only one customer's two
    // weighs collapse to the latest.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(screen.getByText("$191.05")).toBeInTheDocument();
    expect(screen.getByText("$133.45")).toBeInTheDocument();
  });
});

describe("Pass 53 (§68): captured-line price + annotation read the order that has the feed, not the first order for the customer", () => {
  it("two open orders, Barley weighed: rings up at the Barley order's own price and keeps 'ordered 150 lbs · short 10 lbs'", () => {
    // Customer 42 has two open orders: Cracked Corn first in the list,
    // Barley second — and the Barley order's price was edited at order
    // time to $0.30, off the $0.28 list price. The Barley weigh (140
    // lbs) must price at $0.30 ($42.00), not fall back to the live
    // $0.28 ($39.20), and the card must keep its short annotation.
    // Before the fix both lookups took the first order for the
    // customer (the Cracked Corn order), found no Barley line, and
    // priced at live + dropped the annotation — probe53-b caught the
    // annotation live, the price only because the fixture prices
    // happened to match. The strip rule itself (§67.3) is untouched:
    // this is the per-line price/annotation lookup, feed-aware like
    // the receiveWeighResult match (§66.2).
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: [
          { id: "ord-42a", customerNumber: 42, customerName: "J. Alvarez",
            lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.32 }],
            status: "incoming", delivery: false, scheduled: false, ageMin: 5, acknowledged: true },
          { id: "ord-42b", customerNumber: 42, customerName: "J. Alvarez",
            lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 150, pricePerLb: 0.3 }],
            status: "incoming", delivery: false, scheduled: false, ageMin: 30, acknowledged: true },
          ...INITIAL_ORDERS,
        ],
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [
          { id: "notif-42b", customerNumber: 42,
            lines: [{ feedNumber: 8, fullWeightLb: 350, netLb: 140 }],
            receivedAt: Date.now() },
        ],
      })
    );
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    const card = screen.getByTestId("weighed-card-42");
    expect(within(card).getByText(/ordered 150 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/short 10 lbs/)).toBeInTheDocument();
    expect(within(card).getByText("$42.00")).toBeInTheDocument();
    expect(within(card).queryByText("$39.20")).toBeNull();
    // The strip rings up the same $42.00 — the per-line price is the
    // strip's price too, so $42.00 appears twice (strip + card line).
    expect(screen.getAllByText("$42.00")).toHaveLength(2);
    expect(screen.queryByText("$39.20")).toBeNull();
  });
});

describe("Pass 53 (§68): combined-seed strip — re-weigh plus other customers (probe53-a, locked in unit tests)", () => {
  it("Garcia re-weighed 190 then 180, plus C16 multi-feed, Thompson, Chen: strip $269.45, events 5, lines 7", () => {
    // The combined seed from probe53, driven through the real
    // receiveWeighResult (so the attach is real, not a hand-built
    // seed): Garcia 190 lbs then 180 lbs ($60.80 superseded by
    // $57.60), Customer 16 weighed 130/145/125 ($133.45), Thompson
    // 140 lbs Sweet Feed ($50.40), Chen 100 lbs Barley ($28.00).
    // Latest-per-customer: 57.60 + 133.45 + 50.40 + 28.00 = $269.45.
    // All-events sum ($330.25) must never appear; "Weighed today" and
    // "Lines weighed" still count EVENTS (5 and 7).
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 410, netLb: 190 }])
    );
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    act(() =>
      captured!.receiveWeighResult(16, [
        { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
        { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
        { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
      ])
    );
    act(() =>
      captured!.receiveWeighResult(18, [{ feedNumber: 10, fullWeightLb: 350, netLb: 140 }])
    );
    act(() =>
      captured!.receiveWeighResult(21, [{ feedNumber: 8, fullWeightLb: 310, netLb: 100 }])
    );
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(screen.getByText("$269.45")).toBeInTheDocument();
    expect(screen.queryByText("$330.25")).toBeNull();
    expect(screen.getByText("Weighed today").parentElement).toHaveTextContent("5");
    expect(screen.getByText("Lines weighed").parentElement).toHaveTextContent("7");
    // Every event card kept: 2 Garcia + 1 each for 16, 18, 21.
    expect(screen.getAllByTestId("weighed-card-17")).toHaveLength(2);
    expect(screen.getAllByTestId("weighed-card-16")).toHaveLength(1);
    expect(screen.getAllByTestId("weighed-card-18")).toHaveLength(1);
    expect(screen.getAllByTestId("weighed-card-21")).toHaveLength(1);
  });
});

describe("Pass 54 (§69): a price edit never re-prices a captured foreign feed — banner, strip, and card read the baked captured price", () => {
  it("mixed capture (ordered Corn + foreign Barley), then a Barley edit: front stays $85.60, never $107.60", () => {
    // The probe54-B case, locked in unit tests. Garcia ordered Corn
    // only; the capture adds 100 lbs Barley the order never had.
    // The Barley price baked into capturedLines is the list price at
    // weigh time ($0.28 → $28.00). Editing Barley to $0.50 must not
    // move it: before the fix the banner, strip, and card all priced
    // the foreign feed at the LIVE list, so the strip read $107.60
    // while the phone still said $85.60 — a $22.00 overcharge on the
    // ring-up surface. The Corn line keeps its short annotation.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(17, [
        { feedNumber: 7, fullWeightLb: 380, netLb: 180 },
        { feedNumber: 8, fullWeightLb: 480, netLb: 100 },
      ])
    );
    const banner = document.querySelector(".weigh-arrive") as HTMLElement;
    expect(within(banner).getByText("$57.60")).toBeInTheDocument();
    expect(within(banner).getByText("$28.00")).toBeInTheDocument();
    expect(within(banner).getByText("$85.60")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 8 Barley");
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    expect(within(banner).getByText("$28.00")).toBeInTheDocument();
    expect(within(banner).getByText("$85.60")).toBeInTheDocument();
    expect(within(banner).queryByText("$50.00")).toBeNull();
    expect(within(banner).queryByText("$107.60")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    // The two $85.60s on the tab: strip "To ring up" + card ring-up row.
    expect(screen.getAllByText("$85.60")).toHaveLength(2);
    expect(screen.queryByText("$107.60")).toBeNull();
    expect(screen.queryByText("$50.00")).toBeNull();
    const card = screen.getByTestId("weighed-card-17");
    expect(within(card).getByText("$28.00")).toBeInTheDocument();
    expect(within(card).getByText(/ordered 200 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/short 20 lbs/)).toBeInTheDocument();
  });

  it("captured Garcia stays $57.60 on the front after a Corn edit, even once marked done", () => {
    // The captured Done-total invariant at the front level: the
    // weigh-in record is the notification, and the strip sums the
    // latest event per customer through the same baked-price lookup.
    // A Corn edit to $0.50 must move nothing — no $90.00 anywhere.
    // (The TV Done total itself is locked by the Pass 54 e2e test,
    // which drives the real Settings UI and the phone's Mark done.)
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.receiveWeighResult(17, [{ feedNumber: 7, fullWeightLb: 380, netLb: 180 }])
    );
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const priceInput = screen.getByLabelText("Price per lb for Feed 7 Cracked Corn");
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.blur(priceInput);
    fireEvent.click(screen.getByRole("button", { name: /New order/i }));
    const banner = document.querySelector(".weigh-arrive") as HTMLElement;
    expect(within(banner).getByText("$57.60")).toBeInTheDocument();
    expect(within(banner).queryByText("$90.00")).toBeNull();
    act(() => captured!.setStatus("ord-17", "done"));
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    // Strip + card line: the notification is the record, and it
    // survives the order being done. The count is 6, not 2: marking
    // the order done also records its sale (§112), and the Sales
    // section shows the same rung-up dollars four more times — its
    // strip total, today's per-feed ledger line, the per-day header,
    // and the per-day per-feed line. All six are the same baked
    // captured price; none is the ordered $64.00 or the edited $90.00.
    expect(screen.getAllByText("$57.60")).toHaveLength(6);
    expect(screen.queryByText("$90.00")).toBeNull();
    expect(screen.queryByText("$64.00")).toBeNull();
  });
});

describe("Pass 64 (§79): pruned weighs and the strip at the 20 cap", () => {
  it("a pruned weigh's earlier card shows the captured dollars, not the ordered dollars", () => {
    // probe64: R. Diaz ordered 100 lbs Cracked Corn ($32.00), the
    // back weighed 90 lbs ($28.80), and the event aged out of the
    // last 20 — so the order lands in "Weighed earlier" with a
    // captured total but no event. Before the fix the card showed
    // the ordered lines (100 lbs · $32.00) with a "Ring up: —",
    // quoting the ordered dollars for a $28.80 weigh under a
    // "Weighed before today" note. Now it shows the captured
    // lines, with the ordered qty as the short annotation — the
    // same pattern as the event cards — and agrees with the
    // ticket and the phone. The legacy shape is untouched: Patel
    // (captured total only, no capturedLines) still shows the
    // ordered $78.00 with no Ring up row.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.addOrder({
        id: "ord-22",
        customerNumber: 22,
        customerName: "R. Diaz",
        lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.32 }],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 40,
        acknowledged: false,
        netLb: 90,
        capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 90, pricePerLb: 0.32 }],
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    const card = screen.getByTestId("earlier-card-22");
    // "90 lbs" shares its span with the dollars, so the $28.80 in
    // its own <strong> is the assertion that pins the captured line.
    expect(within(card).getByText("$28.80")).toBeInTheDocument();
    expect(within(card).getByText(/ordered 100 lbs/)).toBeInTheDocument();
    expect(within(card).getByText(/short 10 lbs/)).toBeInTheDocument();
    expect(within(card).queryByText("$32.00")).toBeNull();
    expect(within(card).queryByText(/Ring up:/)).toBeNull();
    const patel = screen.getByTestId("earlier-card-19");
    expect(within(patel).getByText("$78.00")).toBeInTheDocument();
    expect(within(patel).queryByText(/Ring up:/)).toBeNull();
  });

  it("a multi-feed pruned weigh's earlier card keeps its Ring up row on the captured sum", () => {
    // Same shape, two feeds: ordered CC 150 + Barley 100 ($48.00 +
    // $28.00), captured CC 140 + Barley 90 ($44.80 + $25.20). The
    // Ring up row is a real sum over the captured feeds ($70.00),
    // never the ordered $76.00, and the ordered dollars appear
    // nowhere on the card.
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    act(() =>
      captured!.addOrder({
        id: "ord-23",
        customerNumber: 23,
        customerName: "T. Nguyen",
        lines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 150, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 },
        ],
        status: "incoming",
        delivery: false,
        scheduled: false,
        ageMin: 35,
        acknowledged: false,
        netLb: 230,
        capturedLines: [
          { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 140, pricePerLb: 0.32 },
          { feedNumber: 8, feedName: "Barley", qtyLb: 90, pricePerLb: 0.28 },
        ],
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    const card = screen.getByTestId("earlier-card-23");
    expect(within(card).getByText("$44.80")).toBeInTheDocument();
    expect(within(card).getByText("$25.20")).toBeInTheDocument();
    expect(within(card).getByText("$70.00")).toBeInTheDocument();
    expect(within(card).getAllByText(/short 10 lbs/)).toHaveLength(2);
    expect(within(card).queryByText("$48.00")).toBeNull();
    expect(within(card).queryByText("$28.00")).toBeNull();
    expect(within(card).queryByText("$76.00")).toBeNull();
  });

  it("strip at the cap with a re-weigh present: 21 arrivals, oldest pruned, strip $633.60, never $694.40", () => {
    // Prune + latest-per-customer together, driven through the real
    // receiveWeighResult (so the attach is real, not a hand-built
    // seed). 19 distinct customers weigh 100 lbs Cracked Corn
    // ($32.00 each), then customer 43 weighs 190 lbs ($60.80) and
    // re-weighs 180 lbs ($57.60). The 21st arrival prunes the
    // oldest event (customer 24, $32.00); the kept 20 are 18 ×
    // $32.00 + both 43 events. Latest-per-customer: 576.00 +
    // 57.60 = $633.60 — the all-events sum $694.40 must never
    // appear, and the superseded $60.80 survives only on its own
    // event card, never in the strip. "Weighed today" and "Feed
    // lines weighed" still count EVENTS (20 and 20).
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    for (let n = 24; n <= 42; n++) {
      act(() =>
        captured!.receiveWeighResult(n, [{ feedNumber: 7, fullWeightLb: 310, netLb: 100 }])
      );
    }
    act(() =>
      captured!.receiveWeighResult(43, [{ feedNumber: 7, fullWeightLb: 400, netLb: 190 }])
    );
    act(() =>
      captured!.receiveWeighResult(43, [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }])
    );
    fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));
    expect(screen.getByText("$633.60")).toBeInTheDocument();
    expect(screen.queryByText("$694.40")).toBeNull();
    expect(screen.getByText("Weighed today").parentElement).toHaveTextContent("20");
    expect(screen.getByText("Lines weighed").parentElement).toHaveTextContent("20");
    expect(document.querySelectorAll('[data-testid^="weighed-card-"]')).toHaveLength(20);
    expect(screen.queryAllByTestId("weighed-card-24")).toHaveLength(0);
    expect(screen.getAllByTestId("weighed-card-43")).toHaveLength(2);
  });
});

describe("Live app starts empty (§111): fresh load with no saved state", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  const voiceSection = () =>
    screen.getByText("Talk to take an order").closest("section") as HTMLElement;

  it("shows an empty board, an empty feed picker, and the empty-list note", () => {
    localStorage.clear();
    renderApp();
    expect(screen.getByText("Board is clear. Nothing waiting to pull.")).toBeInTheDocument();
    expect(screen.getByText(/No feeds in the list yet/)).toBeInTheDocument();
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Pick a feed");
    fireEvent.click(screen.getByRole("button", { name: "Weigh-ins" }));
    expect(screen.getByText("No orders yet.")).toBeInTheDocument();
  });

  it("an order for a feed with no price cannot send — never a $0.00 ring-up", () => {
    // Voice can fill a feed number that is not on the list; the form
    // must refuse it with the no-price error, never a $0.00 ring-up.
    localStorage.clear();
    renderApp();
    typeOrder("customer 16 feed 7 100 pounds");
    const voice = within(voiceSection());
    fireEvent.click(voice.getByRole("button", { name: "Send order" }));
    // §115: an order names no customer number in the fill message.
    expect(screen.getByText("Filled in. Feed 7. Check it, then send it.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Send order$/i }));
    expect(screen.getByText("Line 1: Feed 7 has no price yet — set it in Settings.")).toBeInTheDocument();
    expect(screen.queryByText(/Order sent/)).toBeNull();
  });
});

describe("Sales section (§112): frozen sale records on the Weigh-ins tab", () => {
  const renderWithProbe = () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    return render(<FrontApp />, { wrapper });
  };
  const openWeighins = () => fireEvent.click(screen.getByRole("button", { name: /Weigh-ins/ }));

  it("shows 'No sales recorded yet.' when nothing has been rung up", () => {
    renderApp();
    openWeighins();
    const section = screen.getByTestId("sales-section");
    expect(within(section).getByText("No sales recorded yet.")).toBeInTheDocument();
    expect(within(section).queryByText("Sales today")).toBeNull();
    expect(within(section).queryByText("Total rung up today")).toBeNull();
  });

  it("marking an order done lists its rung-up sale for today and per day, per feed only", () => {
    renderWithProbe();
    // Garcia ordered 200 lbs, no capture: the sale rings up the ordered $64.00.
    act(() => captured!.setStatus("ord-17", "done"));
    openWeighins();
    const section = screen.getByTestId("sales-section");
    expect(within(section).getByText("Sales today")).toBeInTheDocument();
    expect(within(section).getByText("Total rung up today")).toBeInTheDocument();
    // Four renderings of the same $64.00: strip total, today's ledger
    // line, per-day header, per-day per-feed line. No summed pounds.
    expect(within(section).getAllByText("$64.00")).toHaveLength(4);
    // The 200 lbs appears twice: today's ledger line and the per-day line.
    expect(within(section).getAllByText(/200 lbs/)).toHaveLength(2);
    expect(screen.getByText(/1 sale ·/)).toBeInTheDocument();
    expect(document.querySelector('[data-testid^="sales-day-"]')).not.toBeNull();
  });

  it("undoing the done removes the sale again", () => {
    renderWithProbe();
    act(() => captured!.setStatus("ord-17", "done"));
    openWeighins();
    expect(within(screen.getByTestId("sales-section")).queryByText("No sales recorded yet.")).toBeNull();
    act(() => captured!.undoLastDone());
    expect(within(screen.getByTestId("sales-section")).getByText("No sales recorded yet.")).toBeInTheDocument();
  });
});

describe("Front form contact fields (§112): optional phone and address ride on the order", () => {
  it("stores the phone and address on the sent order", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    // §115: no customer number to type — Send assigns Customer 1.
    fireEvent.change(screen.getByLabelText("Phone (optional)"), { target: { value: "555-0142" } });
    fireEvent.change(screen.getByLabelText("Address (optional, for deliveries)"), { target: { value: "12 County Rd" } });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "130" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send order$/i }));
    expect(screen.getByText(/Order sent — Customer 1: Cracked Corn 130 lbs/)).toBeInTheDocument();
    const sent = captured!.orders.find((o) => o.customerNumber === 1)!;
    expect(sent.customerPhone).toBe("555-0142");
    expect(sent.customerAddress).toBe("12 County Rd");
    // And the customer record picked them up.
    expect(captured!.customers.find((c) => c.customerNumber === 1)).toMatchObject({
      phone: "555-0142",
      address: "12 County Rd",
      orderCount: 1,
    });
  });

  it("an order without phone or address still sends, with no contact stored", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StoreProvider>
        <Probe>{children}</Probe>
      </StoreProvider>
    );
    render(<FrontApp />, { wrapper });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "130" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send order$/i }));
    const sent = captured!.orders.find((o) => o.customerNumber === 1)!;
    expect(sent.customerPhone).toBeUndefined();
    expect(sent.customerAddress).toBeUndefined();
  });
});

describe("Settings feed CRUD + bulk import (§112)", () => {
  const openSettings = () => fireEvent.click(screen.getByRole("button", { name: /Settings/i }));

  it("renames a feed inline and keeps the new name on the list", () => {
    renderApp();
    openSettings();
    fireEvent.click(screen.getByRole("button", { name: "Rename Feed 7" }));
    fireEvent.change(screen.getByLabelText("New name for Feed 7"), { target: { value: "Renamed Feed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Feed 7 · Renamed Feed")).toBeInTheDocument();
    expect(screen.queryByText("Feed 7 · Cracked Corn")).toBeNull();
  });

  it("rename with a blank name keeps the old name and explains why", () => {
    renderApp();
    openSettings();
    fireEvent.click(screen.getByRole("button", { name: "Rename Feed 7" }));
    fireEvent.change(screen.getByLabelText("New name for Feed 7"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a feed name.")).toBeInTheDocument();
    // The rename stays open (the old name is still the stored one);
    // cancelling shows the unchanged row again.
    expect(screen.getByLabelText("New name for Feed 7")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Feed 7 · Cracked Corn")).toBeInTheDocument();
  });

  it("remove is two-tap and blocked while an open order uses the feed", () => {
    renderApp();
    openSettings();
    // The accessible name stays "Remove Feed 7" (aria-label); the
    // visible label is what arms: "Remove" first, "Tap again" second.
    const removeBtn = () => screen.getByRole("button", { name: "Remove Feed 7" });
    expect(removeBtn()).toHaveTextContent("Remove");
    fireEvent.click(removeBtn());
    expect(removeBtn()).toHaveTextContent("Tap again");
    fireEvent.click(removeBtn());
    expect(screen.getByText(/is on 2 open orders/)).toBeInTheDocument();
    expect(screen.getByText("Feed 7 · Cracked Corn")).toBeInTheDocument();
  });

  it("bulk import adds new feeds, skips existing numbers and bad lines, and reports both", () => {
    renderApp();
    openSettings();
    fireEvent.change(screen.getByLabelText("Bulk import feed list"), {
      target: { value: "12, Test Feed Twelve, 0.35\n7, Cracked Corn, 0.32\nbad line\n13; Test Feed Thirteen; 0.40" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import feeds" }));
    expect(screen.getByText(/Imported 2 feeds\./)).toBeInTheDocument();
    expect(screen.getByText(/Skipped 2:/)).toBeInTheDocument();
    expect(screen.getByText(/Feed 7: already on the list, skipped\./)).toBeInTheDocument();
    expect(screen.getByText("Feed 12 · Test Feed Twelve")).toBeInTheDocument();
    expect(screen.getByText("Feed 13 · Test Feed Thirteen")).toBeInTheDocument();
  });

  it("the About line names the two env vars the Supabase connection needs", () => {
    renderApp();
    openSettings();
    expect(screen.getByText(/Supabase is not set up yet/)).toBeInTheDocument();
    expect(screen.getByText(/NEXT_PUBLIC_SUPABASE_URL/)).toBeInTheDocument();
    expect(screen.getByText(/NEXT_PUBLIC_SUPABASE_ANON_KEY/)).toBeInTheDocument();
  });
});

describe("§115: customer numbers are auto-assigned, never typed", () => {
  const typeOrder = (text: string) => {
    const input = screen.getByPlaceholderText(/Type it like you would say it/);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  const voiceSection = () =>
    screen.getByText("Talk to take an order").closest("section") as HTMLElement;
  const fillLine = () => {
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "7" } });
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "130" } });
  };
  const sendForm = () => fireEvent.click(screen.getByRole("button", { name: /^Send order$/i }));

  it("shows the next number read-only and no number input", () => {
    renderApp();
    // First customer of the day: the form reads it off, it is not typed.
    expect(screen.getByText("Customer #1")).toBeInTheDocument();
    // The only number input on the form is the qty — nothing to type
    // a customer number into.
    expect(screen.getAllByRole("spinbutton")).toHaveLength(1);
  });

  it("assigns 1, then 2, and a refused send burns no number", () => {
    renderApp();
    // A refused send assigns nothing: the next number stays 1.
    sendForm();
    expect(screen.getByText("Add at least one feed with a weight.")).toBeInTheDocument();
    expect(screen.getByText("Customer #1")).toBeInTheDocument();
    fillLine();
    sendForm();
    expect(screen.getByText(/Order sent — Customer 1: Cracked Corn 130 lbs/)).toBeInTheDocument();
    // The form already shows the next number for the next customer.
    expect(screen.getByText("Customer #2")).toBeInTheDocument();
    fillLine();
    sendForm();
    expect(screen.getByText(/Order sent — Customer 2: Cracked Corn 130 lbs/)).toBeInTheDocument();
    expect(screen.getByText("Customer #3")).toBeInTheDocument();
  });

  it("a voice order ignores the spoken number; a weigh capture keeps it", () => {
    renderApp();
    typeOrder("customer 16 feed 7 400 pounds");
    const voice = within(voiceSection());
    // Order: the approval shows the next auto number, not 16.
    expect(voice.getByText("Customer 1", { exact: true })).toBeInTheDocument();
    fireEvent.click(voice.getByRole("button", { name: "Send order" }));
    expect(screen.getByText("Customer #1")).toBeInTheDocument();
    sendForm();
    expect(screen.getByText(/Order sent — Customer 1: Cracked Corn 400 lbs/)).toBeInTheDocument();
    // Capture: the spoken number addresses an existing customer, so
    // it stays — the form shows #16, not the next auto number.
    typeOrder("customer 16 feed 7 tare");
    const voice2 = within(voiceSection());
    expect(voice2.getByText("Customer 16", { exact: true })).toBeInTheDocument();
    expect(voice2.getByText("Tare", { exact: true })).toBeInTheDocument();
    fireEvent.click(voice2.getByRole("button", { name: "Send order" }));
    expect(screen.getByText("Customer #16")).toBeInTheDocument();
  });

  it("Fill a test order keeps 901, sends as 901, and burns no sequence number", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Fill a test order" }));
    expect(screen.getByText("Customer #901")).toBeInTheDocument();
    sendForm();
    expect(screen.getByText(/Order sent — Customer 901: Cracked Corn 130 lbs/)).toBeInTheDocument();
    // The test fill never touched the sequence: the next real
    // customer is still 1.
    expect(screen.getByText("Customer #1")).toBeInTheDocument();
  });
});
