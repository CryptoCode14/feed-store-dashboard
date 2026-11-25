import { describe, it, expect } from "vitest";
import { newlyMissed, isMissed, boardStatus, perFeedAmounts, aggregateByFeed, orderCost, INITIAL_ORDERS, type Order } from "./data";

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
