import { describe, it, expect } from "vitest";
import { newlyMissed, isMissed, boardStatus, perFeedAmounts, aggregateByFeed, orderCost, displayLines, saleRecordForOrder, salesByDay, salesByFeed, localDay, type Order, type SaleRecord } from "./data";
import { TEST_ORDERS as INITIAL_ORDERS } from "../tests/fixtures";

// Claim model killed (Westin 2026-11-25 00:19 MST, DESIGN.md §25):
// isClaimed / isClaimStale / CLAIM_STALE_MIN no longer exist. The
// ticket is the lock; Mark done is the only action.

const base = (over: Partial<Order>): Order => ({
  ...INITIAL_ORDERS[1],
  id: "ord-x",
  customerNumber: 99,
  customerName: "T. Test",
  status: "incoming",
  ageMin: 14,
  ...over,
});

describe("newlyMissed", () => {
  it("flags an order the moment it crosses 15 min", () => {
    expect(newlyMissed([base({ ageMin: 14 })], [base({ ageMin: 15 })])).toEqual(["ord-x"]);
  });

  it("does not flag an order that was already missed", () => {
    expect(newlyMissed([base({ ageMin: 22 })], [base({ ageMin: 23 })])).toEqual([]);
  });

  it("does not flag ready or done orders, however old", () => {
    const ready = base({ status: "ready", ageMin: 31 });
    const done = base({ status: "done", ageMin: 74 });
    expect(newlyMissed([ready, done], [ready, done])).toEqual([]);
    expect(isMissed(ready)).toBe(false);
    expect(isMissed(done)).toBe(false);
  });
});

describe("boardStatus (DESIGN.md §29)", () => {
  it("says ON THE SCALE for a weighing order, not WAITING", () => {
    expect(boardStatus(base({ status: "weighing", ageMin: 6 }))).toBe("weighing");
    expect(boardStatus(base({ status: "incoming", ageMin: 6 }))).toBe("waiting");
  });

  it("keeps READY first, and MISSED beats ON THE SCALE past 15 min", () => {
    expect(boardStatus(base({ status: "ready", ageMin: 31 }))).toBe("ready");
    expect(boardStatus(base({ status: "incoming", ageMin: 22 }))).toBe("missed");
    expect(boardStatus(base({ status: "weighing", ageMin: 20 }))).toBe("missed");
  });
});

describe("Per-feed ring-up (DESIGN.md §26)", () => {
  it("perFeedAmounts prices each feed on its own, dollars sum to orderCost", () => {
    const order = INITIAL_ORDERS[0]; // Customer 16: 3 feeds.
    const lines = perFeedAmounts(order);
    expect(lines).toEqual([
      { feedName: "Cracked Corn", qtyLb: 130, amount: 41.6 },
      { feedName: "Barley", qtyLb: 145, amount: 40.6 },
      { feedName: "Layer Pellets", qtyLb: 125, amount: 51.25 },
    ]);
    // Only the dollars sum: 41.60 + 40.60 + 51.25 = $133.45.
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBeCloseTo(orderCost(order), 2);
    expect(orderCost(order)).toBeCloseTo(133.45, 2);
  });
});

describe("Day ledger (Pass 18, §33)", () => {
  it("aggregateByFeed sums pounds within one feed only, never across feeds", () => {
    // Two done orders sharing Barley, plus a third feed: Barley adds
    // (180 + 100), Layer Pellets stands alone, and there is no summed
    // poundage anywhere — the day total is dollars, summed by the
    // caller from orderCost.
    const done = [
      base({ status: "done", lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 180, pricePerLb: 0.28 }] }),
      base({ status: "done", lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 }, { feedNumber: 9, feedName: "Layer Pellets", qtyLb: 90, pricePerLb: 0.41 }] }),
    ];
    expect(aggregateByFeed(done)).toEqual([
      { feedName: "Barley", qtyLb: 280, amount: 78.4 },
      { feedName: "Layer Pellets", qtyLb: 90, amount: 36.9 },
    ]);
    expect(aggregateByFeed([])).toEqual([]);
  });
});

describe("Captured lines replace ordered lines on display (Pass 51, §66)", () => {
  // Westin's decision: show what was ORDERED until the final weight
  // comes in, then switch to what was actually WEIGHED; the rung-up
  // amount follows the captured amount. Garcia ordered 200 lbs
  // Cracked Corn ($64.00), the back weighed 180 lbs ($57.60).
  const garcia = () =>
    base({
      status: "weighing",
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
      capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 }],
      netLb: 180,
    });

  it("displayLines shows the captured lines once a capture is attached", () => {
    expect(displayLines(garcia())).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 },
    ]);
    expect(perFeedAmounts(garcia())).toEqual([{ feedName: "Cracked Corn", qtyLb: 180, amount: 57.6 }]);
    expect(orderCost(garcia())).toBeCloseTo(57.6, 2);
  });

  it("without a capture the ordered lines still show", () => {
    const ordered = base({
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
    });
    expect(displayLines(ordered)).toEqual(ordered.lines);
    expect(orderCost(ordered)).toBeCloseTo(64, 2);
  });

  it("a capture TOTAL alone (netLb, no capturedLines) does not flip the display", () => {
    // Legacy seeds and old persisted state carry netLb without
    // per-feed captured lines. A total is not a per-feed split, and
    // guessing the split would be a wrong ring-up — so the ordered
    // lines stay until real captured lines are attached.
    const legacy = base({
      status: "weighing",
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
      netLb: 180,
    });
    expect(displayLines(legacy)).toEqual(legacy.lines);
    expect(orderCost(legacy)).toBeCloseTo(64, 2);
  });

  it("Done totals and the per-feed ledger use the captured amount for a weighed done order", () => {
    const done = [
      base({ status: "done", lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }], capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 }] }),
      base({ status: "done", lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28 }] }),
    ];
    expect(done.reduce((s, o) => s + orderCost(o), 0)).toBeCloseTo(57.6 + 28, 2);
    const ledger = aggregateByFeed(done);
    expect(ledger).toHaveLength(2);
    expect(ledger[0].feedName).toBe("Cracked Corn");
    expect(ledger[0].qtyLb).toBe(180);
    expect(ledger[0].amount).toBeCloseTo(57.6, 2);
    expect(ledger[1].feedName).toBe("Barley");
    expect(ledger[1].qtyLb).toBe(100);
    expect(ledger[1].amount).toBeCloseTo(28, 2);
  });
});

describe("Captured amounts never re-derive from the feed list (Pass 54, §69)", () => {
  // displayLines / perFeedAmounts / orderCost / aggregateByFeed take
  // no price input at all: they read the line's own pricePerLb. A
  // captured order's display amount is therefore invariant under a
  // stored-price edit by construction — but only if nothing in the
  // chain consults the list. This test pins the chain: a captured
  // price that DIFFERS from the fixture list (Corn captured at
  // $0.50 while the list says $0.32) must price at the captured
  // $0.50 on every surface that reads through these functions.
  it("perFeedAmounts, orderCost, and the ledger read the captured line's own price", () => {
    const captured = base({
      status: "weighing",
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
      capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.5 }],
      netLb: 180,
    });
    expect(perFeedAmounts(captured)).toEqual([{ feedName: "Cracked Corn", qtyLb: 180, amount: 90 }]);
    expect(orderCost(captured)).toBeCloseTo(90, 2);
    const ledger = aggregateByFeed([captured]);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].amount).toBeCloseTo(90, 2);
    // And the ordered lines still price at their own $0.32 once the
    // capture is gone — the list is never consulted either way.
    const ordered = base({
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
    });
    expect(orderCost(ordered)).toBeCloseTo(64, 2);
  });
});

describe("Sales records (§112): saleRecordForOrder / salesByDay / salesByFeed", () => {
  // Local noon, so the day is the same in every timezone the suite runs in.
  const noonNov25 = new Date(2026, 10, 25, 12, 0, 0).getTime();
  const noonNov24 = new Date(2026, 10, 24, 12, 0, 0).getTime();

  const weighed = (): Order =>
    base({
      status: "done",
      delivery: false,
      customerPhone: "555-0100",
      customerAddress: "1 Main St",
      doneAtMs: noonNov25,
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
      capturedLines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32 }],
      netLb: 180,
    });

  it("localDay is the local YYYY-MM-DD", () => {
    expect(localDay(noonNov25)).toBe("2026-11-25");
  });

  it("saleRecordForOrder freezes the CAPTURED lines, the phone/address, and the done day", () => {
    const sale = saleRecordForOrder(weighed());
    expect(sale.orderId).toBe("ord-x");
    expect(sale.customerNumber).toBe(99);
    expect(sale.phone).toBe("555-0100");
    expect(sale.address).toBe("1 Main St");
    expect(sale.delivery).toBe(false);
    expect(sale.lines).toEqual([
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32, amount: 57.6 },
    ]);
    // The rung-up amount follows the captured amount, not the ordered one.
    expect(sale.totalAmount).toBeCloseTo(57.6, 2);
    expect(sale.rungUpAtMs).toBe(noonNov25);
    expect(sale.day).toBe("2026-11-25");
  });

  it("without a capture the ordered lines are the sale, and a missing doneAtMs falls back to the given time", () => {
    const ordered = base({
      status: "done",
      lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
    });
    const sale = saleRecordForOrder(ordered, noonNov24);
    expect(sale.totalAmount).toBeCloseTo(64, 2);
    expect(sale.day).toBe("2026-11-24");
    expect(sale.phone).toBe("");
    expect(sale.address).toBe("");
  });

  const sale = (over: Partial<SaleRecord>): SaleRecord => ({
    id: `sale-${over.orderId ?? "x"}`,
    orderId: over.orderId ?? "ord-x",
    customerNumber: 99,
    customerName: "T. Test",
    phone: "",
    address: "",
    delivery: false,
    lines: [],
    totalAmount: 0,
    rungUpAtMs: noonNov25,
    day: "2026-11-25",
    ...over,
  });

  it("salesByFeed aggregates pounds within one feed only, never across feeds", () => {
    const sales = [
      sale({
        orderId: "a",
        lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 180, pricePerLb: 0.28, amount: 50.4 }],
        totalAmount: 50.4,
      }),
      sale({
        orderId: "b",
        lines: [
          { feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28, amount: 28 },
          { feedNumber: 9, feedName: "Layer Pellets", qtyLb: 90, pricePerLb: 0.41, amount: 36.9 },
        ],
        totalAmount: 64.9,
      }),
    ];
    expect(salesByFeed(sales)).toEqual([
      { feedName: "Barley", qtyLb: 280, amount: 78.4 },
      { feedName: "Layer Pellets", qtyLb: 90, amount: 36.9 },
    ]);
    expect(salesByFeed([])).toEqual([]);
  });

  it("salesByDay groups newest day first with count, total dollars, and the day ledger", () => {
    const sales = [
      sale({ orderId: "a", day: "2026-11-24", rungUpAtMs: noonNov24, totalAmount: 28, lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 100, pricePerLb: 0.28, amount: 28 }] }),
      sale({ orderId: "b", totalAmount: 57.6, lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 180, pricePerLb: 0.32, amount: 57.6 }] }),
      sale({ orderId: "c", totalAmount: 32, lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 100, pricePerLb: 0.32, amount: 32 }] }),
    ];
    const days = salesByDay(sales);
    expect(days).toHaveLength(2);
    expect(days[0].day).toBe("2026-11-25");
    expect(days[0].count).toBe(2);
    expect(days[0].totalAmount).toBeCloseTo(89.6, 2);
    expect(days[0].lines).toEqual([{ feedName: "Cracked Corn", qtyLb: 280, amount: 89.6 }]);
    expect(days[1].day).toBe("2026-11-24");
    expect(days[1].count).toBe(1);
    expect(days[1].totalAmount).toBeCloseTo(28, 2);
    expect(salesByDay([])).toEqual([]);
  });
});
