import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import FrontApp from "./FrontApp";
import { StoreProvider, useStore, type Store } from "../lib/store";
import { PLACEHOLDER_FEEDS } from "../lib/data";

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
  // Prices persist in localStorage: without this, test 1's edited Feed 7
  // price (0.50) leaks into test 2, which must see the placeholder 0.32.
  localStorage.clear();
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

describe("Next-up rail: waiting time never wraps mid-phrase", () => {
  it("puts 'waiting N min' on its own nowrap line in the 340px rail", () => {
    renderApp();
    const waiting = screen.getByText(/waiting 31 min/);
    expect(waiting).toBeInTheDocument();
    expect(waiting.style.whiteSpace).toBe("nowrap");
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

    // Change Feed 7 price to 0.50
    const priceInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.click(getByRole("button", { name: /New order/i }));

    // Add a Feed 7 line
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[1];
    fireEvent.change(qtyInput, { target: { value: "100" } });

    // Total should reflect 100 * 0.50 = 50.00 — twice (§26): once on
    // the per-feed line, once as the ring-up total. A single-feed
    // order still breaks down per feed first.
    expect(screen.getAllByText(/\$50\.00/)).toHaveLength(2);

    // Send requires a customer number; the form's first spinbutton is it.
    const customerInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(customerInput, { target: { value: "16" } });

    fireEvent.click(getByRole("button", { name: /Send order/i }));
    expect(screen.getByText(/Order sent/)).toBeInTheDocument();
  });

  it("falls back to placeholder price when no stored price exists", () => {
    const { getByRole } = renderApp();
    fireEvent.click(getByRole("button", { name: /New order/i }));

    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    // Spinbutton [0] is the customer number; the qty input is [1].
    const qtyInput = screen.getAllByRole("spinbutton")[1];
    fireEvent.change(qtyInput, { target: { value: "100" } });

    // Placeholder price for Feed 7 is 0.32 -> 32.00, twice (§26):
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
    const qtyInput = screen.getAllByRole("spinbutton")[1];
    fireEvent.change(qtyInput, { target: { value: "100" } });
    // Still the placeholder 0.32, not -1.00 — twice (§26): per-feed
    // line amount and ring-up total.
    expect(screen.getAllByText(/\$32\.00/)).toHaveLength(2);
  });
});

describe("Settings: role change needs two taps", () => {
  it("arms on the first tap and only switches on the second", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    const tvButton = screen.getByRole("button", { name: /TV board/i });
    fireEvent.click(tvButton);
    // First tap only arms: no saved message, button asks to confirm.
    expect(screen.queryByText(/now the TV board/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tap again to confirm/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Tap again to confirm/i }));
    expect(screen.getByText(/now the TV board/)).toBeInTheDocument();
  });

  it("disarms an unconfirmed role change after 10 seconds", () => {
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    fireEvent.click(screen.getByRole("button", { name: /TV board/i }));
    expect(screen.getByRole("button", { name: /Tap again to confirm/i })).toBeInTheDocument();
    // 10s pass with no second tap: the arm expires, no switch happened.
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.queryByRole("button", { name: /Tap again to confirm/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/now the TV board/)).not.toBeInTheDocument();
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
});

describe("Front tabs: bare pill row, no container box", () => {
  it("renders tabs in a nav with no bone background or border, active tab is a maroon pill", () => {
    // Pass 9 (DESIGN.md 20.3 F3): the segmented-control box was the AI
    // tell in a new place. Tabs are plain text on white; only the active
    // tab is a solid maroon pill.
    renderApp();
    const nav = screen.getByRole("navigation", { name: /Front counter sections/i });
    expect(nav.style.backgroundColor).toBe("transparent");
    expect(nav.style.borderStyle).toBe("none");
    const active = screen.getByRole("button", { name: /New order/i });
    expect(active.className).toContain("active");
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

describe("On the board rail: top 3 with status words, no single current order (DESIGN.md §21.2)", () => {
  it("lists the three oldest open orders with a status word each", () => {
    renderApp();
    expect(screen.getByText("On the board")).toBeInTheDocument();
    expect(screen.queryByText("Next up on the board")).not.toBeInTheDocument();
    // Demo board: S. Patel (ready), A. Garcia (missed), L. Chen (waiting).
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
