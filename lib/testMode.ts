// Test mode (§114) — pure helpers for the practice flow Westin asked
// for 2026-11-27: load three test orders, try them on the TV, front,
// and phone, then clear them. Nothing here touches real orders, and
// nothing here seeds anything on app load: only the explicit Settings
// button calls loadTestOrders / clearTestOrders in lib/store.tsx.
//
// The test orders use customer numbers 901-903 and ids "test-901" etc,
// so every surface can tell a test order from a real one by id prefix
// alone. Names carry the "TEST - " prefix too, so the Sales section
// and Done strip (which show names, not badges) still read as test.
//
// Feed values below are the same invented test values as TEST_FEEDS in
// tests/fixtures.ts (Cracked Corn $0.32, Barley $0.28, Layer Pellets
// $0.41) — test data only, never the store's real feed list. They are
// spelled out here rather than imported from tests/fixtures.ts so the
// shipped lib never imports from the test tree. lib/testMode.test.ts
// locks the two lists to the same values.

import type { FeedItem, Order } from "./data";

/** The three test customers. Real customers never have these numbers
 *  in practice, but clear never relies on that: it removes by the
 *  "test-" id prefix, not by customer number (see clear rules in
 *  lib/store.tsx). */
export const TEST_CUSTOMER_NUMBERS = [901, 902, 903] as const;

export const TEST_CUSTOMER_NAMES: Record<number, string> = {
  901: "TEST - Patel",
  902: "TEST - Garcia",
  903: "TEST - Thompson",
};

/** Test order ids: "test-901", "test-902", "test-903". */
export function testOrderId(customerNumber: number): string {
  return `test-${customerNumber}`;
}

/** True for a test order id (and for a test scheduled id, same prefix). */
export function isTestOrderId(id: string): boolean {
  return id.startsWith("test-");
}

/** The weigh notification load creates for the already-weighed test
 *  order (customer 903), so the front weigh-in banner path is exercised. */
export const TEST_NOTIFICATION_ID = "test-notif-903";

/** True for a notification id created by test mode. Clear removes
 *  only these: a weigh notification that arrived live for a test
 *  customer during practice (a random uuid from receiveWeighResult)
 *  is real weigh data, not test data, and survives a clear — the
 *  order it weighed is gone, but the Weigh-ins tab keeps the record,
 *  the same as for a real order whose ticket was removed. */
export function isTestNotificationId(id: string): boolean {
  return id.startsWith("test-notif-");
}

/** The three feeds test mode can add, with the fixture test values.
 *  Only feeds 7, 8, 9: the three test orders only ever order those. */
export const TEST_FEED_VALUES: FeedItem[] = [
  { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
  { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
  { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
];

/** The feed numbers load adds when the Settings feed list is empty.
 *  Tracked in the persisted payload (testFeedNumbers) so clear knows
 *  exactly which list entries it added and can remove them again. */
export const TEST_FEED_NUMBERS = [7, 8, 9] as const;

/** Feeds load adds to the Settings list: the three test feeds, but
 *  only when the list is empty. A list that already has feeds is
 *  never touched — no duplicates, no re-pricing, no renames. */
export function testFeedsToAdd(feeds: FeedItem[]): FeedItem[] {
  if (feeds.length > 0) return [];
  return TEST_FEED_VALUES.map((f) => ({ ...f }));
}

/** Resolve one feed line's name and price: the store's Settings list
 *  first (the store's own record wins), the test values otherwise.
 *  An order line freezes its own name and price at order time, so a
 *  later Settings edit never re-prices a test order either. */
function testLine(
  feeds: FeedItem[],
  feedNumber: number,
  qtyLb: number
): { feedNumber: number; feedName: string; qtyLb: number; pricePerLb: number } {
  const stored = feeds.find((f) => f.feedNumber === feedNumber);
  const fallback = TEST_FEED_VALUES.find((f) => f.feedNumber === feedNumber)!;
  return {
    feedNumber,
    feedName: stored?.feedName ?? fallback.feedName,
    qtyLb,
    pricePerLb: stored?.pricePerLb ?? fallback.pricePerLb,
  };
}

/**
 * Build the three test orders. `existingOrderIds` are skipped, so a
 * second load adds nothing (idempotent). `now` is the created time
 * for every order: all three arrive at age 0, like orders just taken.
 *
 * (a) 901 TEST - Patel, multi-feed incoming, ordered only, no capture:
 *     Feed 7 Cracked Corn 130 lb, Feed 8 Barley 145 lb.
 * (b) 902 TEST - Garcia, DELIVERY, one line Feed 7 200 lb, incoming.
 * (c) 903 TEST - Thompson, arrives already weighed: ordered Feed 9
 *     Layer Pellets 125 lb, captured 110 lb, status weighing, tare 100,
 *     full 210, net 110. Per-feed ring-up follows the capture:
 *     110 lb x $0.41 = $45.10, not the ordered $51.25.
 */
export function buildTestOrders(
  now: number,
  feeds: FeedItem[],
  existingOrderIds: ReadonlySet<string> = new Set()
): Order[] {
  const base = {
    status: "incoming" as const,
    delivery: false,
    scheduled: false,
    ageMin: 0,
    acknowledged: true,
    createdAtMs: now,
  };
  const orders: Order[] = [];
  if (!existingOrderIds.has(testOrderId(901))) {
    orders.push({
      ...base,
      id: testOrderId(901),
      customerNumber: 901,
      customerName: TEST_CUSTOMER_NAMES[901],
      lines: [testLine(feeds, 7, 130), testLine(feeds, 8, 145)],
    });
  }
  if (!existingOrderIds.has(testOrderId(902))) {
    orders.push({
      ...base,
      id: testOrderId(902),
      customerNumber: 902,
      customerName: TEST_CUSTOMER_NAMES[902],
      lines: [testLine(feeds, 7, 200)],
      delivery: true,
    });
  }
  if (!existingOrderIds.has(testOrderId(903))) {
    orders.push({
      ...base,
      id: testOrderId(903),
      customerNumber: 903,
      customerName: TEST_CUSTOMER_NAMES[903],
      lines: [testLine(feeds, 9, 125)],
      status: "weighing",
      capturedLines: [testLine(feeds, 9, 110)],
      tareLb: 100,
      fullWeightLb: 210,
      netLb: 110,
    });
  }
  return orders;
}

/** The weigh notification for customer 903 that load creates alongside
 *  the already-weighed order: one line, Feed 9, full 210, net 110
 *  (tare 100, the same numbers as the order's capture). receivedAt is
 *  now, so it reads as a just-landed weigh-in on the front banner and
 *  counts toward the Weigh-ins badge until that tab opens. */
export function buildTestNotification(now: number): {
  id: string;
  customerNumber: number;
  lines: { feedNumber: number; fullWeightLb: number; netLb: number }[];
  receivedAt: number;
} {
  return {
    id: TEST_NOTIFICATION_ID,
    customerNumber: 903,
    lines: [{ feedNumber: 9, fullWeightLb: 210, netLb: 110 }],
    receivedAt: now,
  };
}
