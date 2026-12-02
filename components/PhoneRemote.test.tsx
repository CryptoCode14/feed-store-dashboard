import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import PhoneRemote from "./PhoneRemote";
import { StoreProvider, LS_KEY } from "../lib/store";
import { DEFAULT_SETTINGS } from "../lib/data";
import { TEST_ORDERS as INITIAL_ORDERS, TEST_FEEDS as PLACEHOLDER_FEEDS, fixtureState } from "../tests/fixtures";

// Pass 16 (§31) seed, same 9 done orders as the TvBoard budget tests:
// stored OLDEST-first (doneMinAgo descending) so the test proves Past
// sorts most-recent-first rather than trusting insertion order.
const doneLine = (feedNumber: number, feedName: string, qtyLb: number, pricePerLb: number) => ({ feedNumber, feedName, qtyLb, pricePerLb });
const DONE_9_ORDERS = [
  ...INITIAL_ORDERS.filter((o) => o.status !== "done"),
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

beforeEach(() => {
  // Fixture board, seeded like the old module defaults (see
  // TvBoard.test.tsx beforeEach): the live app starts empty.
  localStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(fixtureState()));
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("PhoneRemote bottom nav (Westin 23:20 MST)", () => {
  it("shows a bottom nav with Orders and Past orders, Orders active by default", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const nav = screen.getByLabelText("Phone sections");
    expect(nav).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Orders/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Past orders/ })).toBeInTheDocument();
    // Orders tab is the working screen by default.
    expect(screen.getByText("Orders", { selector: "h2" })).toBeInTheDocument();
    expect(screen.queryByText("Past orders", { selector: "h2" })).toBeNull();
  });

  it("§113: the active pill is one shared element that travels to the tapped tab", () => {
    // Same handoff as the front nav (TabPill): one maroon span for
    // the bottom nav, carrying data-active-key for the active tab.
    // jsdom has no layout engine, so the test asserts the handoff,
    // not the frames; the travel is proven by the Playwright
    // mid-slide screenshots in shot.mjs.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const nav = screen.getByLabelText("Phone sections");
    const pillKey = () => nav.querySelector("span[data-active-key]")?.getAttribute("data-active-key");
    expect(pillKey()).toBe("orders");
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    expect(pillKey()).toBe("past");
  });

  it("Past tab shows the full done record with feed, total, amount and Bring back", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    expect(screen.getByText("Past orders", { selector: "h2" })).toBeInTheDocument();
    // D. Miller: 180 lbs Barley, done 12 min ago, with amount to ring up.
    expect(screen.getByText(/D\. Miller/)).toBeInTheDocument();
    expect(screen.getByText(/180 lbs Barley/)).toBeInTheDocument();
    expect(screen.getByText(/done 12 min ago/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Bring back" }).length).toBeGreaterThan(0);
    // Orders tab is hidden while Past is open.
    expect(screen.queryByText("Orders", { selector: "h2" })).toBeNull();
  });

  it("Bring back returns a past order to the Orders tab", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Bring back" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Orders/ }));
    // D. Miller is back on the working board.
    expect(screen.getByText(/D\. Miller/)).toBeInTheDocument();
  });

  it("switching to Past opens at the top, not at the old scroll offset (Pass 25, §40)", () => {
    // One window scroll shared by both tabs: the switch used to keep the
    // old offset, so tapping Past after scrolling Orders landed at the
    // OLDEST done orders. Past opens at its top (most recent first); the
    // Orders offset is remembered for the return trip (covered by e2e,
    // where layout scroll is real — jsdom has no layout to restore).
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", { value: 1500, configurable: true });
    try {
      render(
        <StoreProvider>
          <PhoneRemote />
        </StoreProvider>
      );
      // Mount also opens at the remembered top; clear it so the assertion
      // proves the switch, not the mount.
      scrollTo.mockClear();
      fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    } finally {
      scrollTo.mockRestore();
      Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    }
  });
});

describe("Phone lists follow work order (DESIGN.md §31)", () => {
  it("Past shows most recent first, even when the store holds done orders oldest first", () => {
    // Pass 16 (§31): Past mapped store order, and the store holds
    // done orders oldest first (setStatus prepends? No — it keeps
    // array order, and a restored session can hold any order). The
    // seeded shot showed P. Quinn (done 48 min ago) on top and
    // L. Grant (done 1 min ago) at the bottom, below the fold — the
    // record read backwards. Most recent first, like the TV column.
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ orders: DONE_9_ORDERS, scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] })
    );
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    const past = screen.getByText("Past orders", { selector: "h2" }).closest("section")!;
    const text = past.textContent!;
    const order = ["L. Grant #37", "A. Ruiz #36", "M. Cole #35", "S. Vance #34", "D. Miller #14", "W. Diaz #33", "K. Brooks #15", "G. Hale #32", "P. Quinn #31"];
    let prev = -1;
    for (const name of order) {
      const at = text.indexOf(name);
      expect(at).toBeGreaterThan(prev);
      prev = at;
    }
  });

  it("Orders shows oldest first — the longest-waiting job is the next job", () => {
    // Pass 16 (§31): Orders mapped store order, so Customer 16
    // (6 min, on the scale) sat above Garcia (22 min) on the phone
    // while the TV had Garcia second and Patel first. Same work
    // order as the TV: oldest first.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const ordersSection = screen.getByText("Orders", { selector: "h2" }).closest("section")!;
    const text = ordersSection.textContent!;
    const order = ["A. Garcia #17", "L. Chen #21", "Customer 16", "R. Thompson #18"];
    let prev = -1;
    for (const name of order) {
      const at = text.indexOf(name);
      expect(at).toBeGreaterThan(prev);
      prev = at;
    }
  });
});

describe("Phone missed tag is status only (Pass 19, §34)", () => {
  it("says Missed once, with no minutes — the age lives on the waiting line", () => {
    // The card printed "waiting 22 min" and a tag "Missed — 22 min":
    // the same number twice, and 22 min is the order's age, not how
    // long it has been missed. Every other phone tag is status-only
    // (Delivery, On the scale); the tag follows them.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const card = screen.getByText("A. Garcia #17").closest("article")!;
    expect(within(card).getByText("Missed")).toBeInTheDocument();
    expect(within(card).queryByText(/Missed.*min/)).toBeNull();
    expect(within(card).getAllByText(/22 min/)).toHaveLength(1);
  });
});

describe("Phone summary card (DESIGN.md §24)", () => {
  it("has no vertical divider between ORDERS and DONE — spacing separates them", () => {
    // Pass 11 (§24, defect 3): the 3px bg-line divider was a rule on a
    // card, the tell Westin killed twice, rotated 90 degrees. It is
    // deleted, not hidden; justify-between does the separation.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(document.querySelector(".bg-line")).toBeNull();
    expect(screen.getByText("orders")).toBeInTheDocument();
    expect(screen.getByText("done")).toBeInTheDocument();
  });
});

describe("No assignment on the phone (DESIGN.md §25)", () => {
  it("Mark done is the only action — no Start pulling, no Release, no Pulling tag", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    // Claim model killed (Westin 00:19 MST): workers will not tap to
    // say they started a job. The ticket is the lock; first done wins.
    expect(screen.queryByRole("button", { name: "Start pulling" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.queryByText("Pulling")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Mark done" }).length).toBeGreaterThan(0);
  });
});

describe("Per-feed ring-up on the phone (DESIGN.md §26)", () => {
  it("Orders card shows every feed with its own pounds and dollars, never a summed poundage", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    // Customer 16: 130 lbs Cracked Corn $41.60, 145 lbs Barley $40.60,
    // 125 lbs Layer Pellets $51.25 — total $133.45, never "400 lbs".
    expect(screen.getByText(/130 lbs Cracked Corn · \$41\.60/)).toBeInTheDocument();
    expect(screen.getByText(/145 lbs Barley · \$40\.60/)).toBeInTheDocument();
    expect(screen.getByText(/125 lbs Layer Pellets · \$51\.25/)).toBeInTheDocument();
    expect(screen.queryByText(/400 lbs/)).toBeNull();
    expect(screen.getByText("$133.45")).toBeInTheDocument();
    // Pass 14 (§29): the per-feed separator was ", " — at the end of a
    // wrapped line it read as stray punctuation ("$41.60,"). Each feed
    // is its own nowrap span now, separated by a plain space.
    expect(document.body.textContent).not.toContain("$41.60,");
    expect(document.body.textContent).not.toContain("$40.60,");
  });

  it("tags the weighing order On the scale, not just waiting", () => {
    // Pass 14 (§29): Customer 16 is weighing — a worker has the barrel
    // on the scale. The card used to say only "waiting 6 min", the
    // same as an untouched order.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.getByText("On the scale")).toBeInTheDocument();
  });

  it("an aged weighing order reads Missed, not On the scale (Pass 29, §44)", () => {
    // Pass 14 (§29) precedence is READY, then MISSED, then ON THE
    // SCALE: a weighing order past 15 min has waited too long even at
    // the scale, so MISSED wins and the scale tag must not appear.
    // The Pass 29 browser probe (Old Scale, weighing, 55 min) showed
    // Missed only; this locks it so a future reorder of the
    // boardStatus branches cannot silently resurrect the tag.
    const aged = INITIAL_ORDERS.map((o) =>
      o.id === "ord-16" ? { ...o, ageMin: 55 } : o
    );
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ orders: aged, scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] })
    );
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const card = screen.getByText("Customer 16").closest("article")!;
    expect(within(card).getByText("Missed")).toBeInTheDocument();
    expect(within(card).queryByText("On the scale")).toBeNull();
    expect(screen.queryByText("On the scale")).toBeNull();
  });

  it("single-feed card prints its amount once — the per-feed line is the total", () => {
    // §26 re-review: A. Garcia has one feed, 200 lbs Cracked Corn at
    // $0.32 = $64.00. Printing it again as a total line repeats the
    // same number twice on one card.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.getAllByText(/\$64\.00/)).toHaveLength(1);
  });
});

describe("Phone Past tab: Today so far summary (Pass 18, §33)", () => {
  const openPast = () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    return screen.getByTestId("past-summary");
  };

  it("leads with dollars rung up and a per-feed ledger, same words as the TV Done column", () => {
    // Default state: D. Miller (180 lbs Barley $50.40) + K. Brooks
    // (90 lbs Layer Pellets $36.90) = 2 done · $87.30 rung up — the
    // same line the TV Done column prints. The ledger sums pounds
    // per feed only; the day total is dollars, never a summed
    // poundage (§26).
    const summary = openPast();
    expect(within(summary).getByText(/2 done · \$87\.30 rung up/)).toBeInTheDocument();
    expect(within(summary).getByText("Today so far")).toBeInTheDocument();
    expect(within(summary).getByText("Today by feed")).toBeInTheDocument();
    expect(within(summary).getByText("Barley")).toBeInTheDocument();
    expect(within(summary).getByText(/180 lbs · \$50\.40/)).toBeInTheDocument();
    expect(within(summary).getByText(/90 lbs · \$36\.90/)).toBeInTheDocument();
    // No summed poundage: 270 lbs (180 + 90 across feeds) must not
    // appear anywhere in the summary.
    expect(within(summary).queryByText(/270 lbs/)).toBeNull();
  });

  it("at 9 done it totals the full record — 9 done · $460.45, five feeds", () => {
    // Same 9-done seed as the §31 order test and the TvBoard budget
    // tests: the TV prints "9 done · $460.45 rung up" and the phone
    // must agree, feed by feed.
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ orders: DONE_9_ORDERS, scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] })
    );
    const summary = openPast();
    expect(within(summary).getByText(/9 done · \$460\.45 rung up/)).toBeInTheDocument();
    expect(within(summary).getByText(/480 lbs · \$134\.40/)).toBeInTheDocument(); // Barley 200+100+180
    expect(within(summary).getByText(/290 lbs · \$92\.80/)).toBeInTheDocument(); // Cracked Corn 150+140
    expect(within(summary).getByText(/285 lbs · \$102\.60/)).toBeInTheDocument(); // Sweet Feed 120+165
    expect(within(summary).getByText(/165 lbs · \$67\.65/)).toBeInTheDocument(); // Layer Pellets 90+75
    expect(within(summary).getByText(/210 lbs · \$63\.00/)).toBeInTheDocument(); // Alfalfa Pellets
  });
});

describe("Phone shows the capture once weighed (Pass 51, §66 — Westin's decision, supersedes §47)", () => {
  it("a weighed order's card shows the captured lines — 180 lbs · $57.60, not the ordered $64.00", () => {
    // Pass 51: Westin decided the open §47 question — show what was
    // ORDERED until the final weight comes in, then switch to what
    // was actually WEIGHED, and the rung-up amount follows the
    // captured amount. Garcia ordered 200 lbs Cracked Corn ($64.00)
    // and the back weighed 180 lbs ($57.60): the phone card is no
    // longer the ordered pick ticket once the capture lands. The old
    // §47 test locked the opposite behavior; it is replaced here,
    // not deleted silently — the decision changed, the test follows
    // the decision. The card still carries no weigh banner: banners
    // are front-only by design (§21.3).
    const weighed = INITIAL_ORDERS.map((o) =>
      o.id === "ord-17"
        ? {
            ...o,
            status: "weighing" as const,
            netLb: 180,
            tareLb: 210,
            fullWeightLb: 390,
            capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 }],
          }
        : o
    );
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: weighed,
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [{ id: "test-garcia", customerNumber: 17, lines: [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }], receivedAt: Date.now() }],
      })
    );
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const card = screen.getByText("A. Garcia #17").closest("article")!;
    expect(within(card).getByText(/180 lbs Cracked Corn · \$57\.60/)).toBeInTheDocument();
    expect(within(card).queryByText(/200 lbs Cracked Corn/)).toBeNull();
    expect(screen.queryByText(/\$64\.00/)).toBeNull();
    // Still no banner on the phone: no WEIGH-IN text anywhere.
    expect(screen.queryByText("WEIGH-IN READY")).toBeNull();
    expect(screen.queryByText(/Weigh-in/)).toBeNull();
  });

  it("an order with only a capture total (no captured lines) still shows the ordered lines", () => {
    // Legacy shape: netLb without per-feed captured lines (old
    // persisted state, or a totals-only seed). A total is not a
    // per-feed split, so the card keeps the ordered lines — see the
    // displayLines rule in lib/data.ts.
    const legacy = INITIAL_ORDERS.map((o) =>
      o.id === "ord-17" ? { ...o, status: "weighing" as const, netLb: 180, tareLb: 210, fullWeightLb: 390 } : o
    );
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        orders: legacy,
        scheduled: [],
        settings: DEFAULT_SETTINGS,
        feeds: PLACEHOLDER_FEEDS,
        lastDone: null,
        lastDoneStatus: null,
        notifications: [{ id: "test-garcia", customerNumber: 17, lines: [{ feedNumber: 7, fullWeightLb: 390, netLb: 180 }], receivedAt: Date.now() }],
      })
    );
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const card = screen.getByText("A. Garcia #17").closest("article")!;
    expect(within(card).getByText(/200 lbs Cracked Corn · \$64\.00/)).toBeInTheDocument();
  });
});

describe("Phone Ready cards at higher counts (Pass 21, §36)", () => {
  // Ready cards used to print per-feed dollars with no total, and no
  // delivery signal at all — while Orders and Past both show the
  // multi-feed total (§26.4) and the Delivery tag. Seed: 3 ready
  // orders, oldest first — Alvarez (multi-feed pickup), Garcia
  // (multi-feed delivery), Patel (single-feed pickup).
  const READY_3_ORDERS = [
    { id: "ord-22", customerNumber: 22, customerName: "J. Alvarez", lines: [doneLine(7, "Cracked Corn", 180, 0.32), doneLine(9, "Layer Pellets", 90, 0.41)], status: "ready" as const, delivery: false, scheduled: false, ageMin: 41, acknowledged: true },
    { id: "ord-17", customerNumber: 17, customerName: "A. Garcia", lines: [doneLine(7, "Cracked Corn", 200, 0.32), doneLine(9, "Layer Pellets", 90, 0.41)], status: "ready" as const, delivery: true, scheduled: false, ageMin: 22, acknowledged: true },
    { id: "ord-19", customerNumber: 19, customerName: "S. Patel", lines: [doneLine(11, "Alfalfa Pellets", 260, 0.3)], status: "ready" as const, delivery: false, scheduled: false, ageMin: 31, acknowledged: true },
  ];
  const renderReady3 = () => {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ orders: READY_3_ORDERS, scheduled: [], settings: DEFAULT_SETTINGS, feeds: PLACEHOLDER_FEEDS, lastDone: null, lastDoneStatus: null, notifications: [] })
    );
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
  };

  it("multi-feed Ready card shows its total dollars once, like Orders and Past", () => {
    // Alvarez: 180 lbs Cracked Corn $57.60 + 90 lbs Layer Pellets
    // $36.90 = $94.50. Garcia: $64.00 + $36.90 = $100.90. Before
    // the fix neither total appeared anywhere on the Ready card —
    // the worker had to add the per-feed dollars by eye.
    renderReady3();
    expect(screen.getAllByText("$94.50")).toHaveLength(1);
    expect(screen.getAllByText("$100.90")).toHaveLength(1);
    expect(screen.queryByText(/400 lbs|290 lbs|270 lbs/)).toBeNull();
  });

  it("single-feed Ready card still prints its amount once — no duplicate total", () => {
    // Patel: 260 lbs Alfalfa Pellets $78.00. The total line renders
    // only when there is more than one feed to add up (§26.4); on a
    // single-feed card the per-feed line IS the total.
    renderReady3();
    expect(screen.getAllByText(/\$78\.00/)).toHaveLength(1);
  });

  it("ready delivery order carries the Delivery tag and reads Ready for delivery", () => {
    // Garcia is a delivery order. Before the fix the Ready card said
    // "Ready to pick up" with no tag — the same order reads as a
    // pickup, while its TV ticket and Orders card both carry
    // DELIVERY. The pickup cards keep "Ready to pick up" and no tag.
    renderReady3();
    expect(screen.getByText("Ready for delivery · waiting 22 min")).toBeInTheDocument();
    expect(screen.getByText("Ready to pick up · waiting 41 min")).toBeInTheDocument();
    expect(screen.getAllByText("Delivery")).toHaveLength(1);
  });
});

describe("PhoneRemote header + summary (Pass 71, §86)", () => {
  it("names the app West Slope Scale Bot — PHONE REMOTE is gone", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.getByText("West Slope Scale Bot", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("PHONE REMOTE", { exact: true })).toBeNull();
  });

  it("summary and order cards wear the TV ticket class, not the white .card", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    // Summary card + every order card carry phone-ticket; no order or
    // summary surface keeps .card (the transient "Marked done — Undo?"
    // inset is the one deliberate exception, and it is not rendered
    // until an order is marked done).
    expect(document.querySelectorAll("section .phone-ticket").length).toBeGreaterThan(0);
    expect(document.querySelector("section article.phone-ticket")).not.toBeNull();
    expect(document.querySelector("section article.card")).toBeNull();
    // Both summary numerals are maroon now — the DONE count was green,
    // a third numeral color on a two-numeral card. Scoped to the first
    // phone-ticket (the summary): the order cards' per-feed totals are
    // .tnum too, and they are ink by design.
    const summary = document.querySelector("section .phone-ticket")!;
    const nums = [...summary.querySelectorAll(".tnum")];
    expect(nums.map((n) => (n as HTMLElement).style.color)).toEqual([
      "var(--color-maroon)",
      "var(--color-maroon)",
    ]);
  });
});

describe("Live app starts empty (§111): fresh load with no saved state", () => {
  it("Orders tab says No orders, Past tab says Nothing done yet today", () => {
    localStorage.clear();
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.getByText("No orders.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    expect(screen.getByText("Nothing done yet today.")).toBeInTheDocument();
  });
});
