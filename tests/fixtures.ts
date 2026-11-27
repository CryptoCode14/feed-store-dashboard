// Test fixtures ONLY — the old demo seed, kept for the test suites.
// This data is NEVER shipped to the live app: the live board starts
// empty (no orders, no feeds) until the store enters real orders and
// fills the feed list in Settings. Tests that need a populated board
// seed localStorage with fixtureState() below, or import these lists
// directly. The names, numbers, and prices here are invented test
// values, not the store's real feed list — Westin has not supplied
// the real list yet.

import type { Customer, FeedItem, Order, SaleRecord, ScheduledOrder } from "../lib/data";

/** The old placeholder feed list, as test data: numbers 7-11 with
 *  invented names and prices. The live app has no such list. */
export const TEST_FEEDS: FeedItem[] = [
  { feedNumber: 7, feedName: "Cracked Corn", pricePerLb: 0.32 },
  { feedNumber: 8, feedName: "Barley", pricePerLb: 0.28 },
  { feedNumber: 9, feedName: "Layer Pellets", pricePerLb: 0.41 },
  { feedNumber: 10, feedName: "Sweet Feed", pricePerLb: 0.36 },
  { feedNumber: 11, feedName: "Alfalfa Pellets", pricePerLb: 0.3 },
];

/** The old demo weigh capture, as test data: customer 16, tare 210,
 *  Feed 7 Full 340 -> Net 130, Feed 8 Full 485 -> Net 145,
 *  Feed 9 Full 610 -> Net 125, total feed 400 lb. */
export const TEST_CUSTOMER_16_CAPTURE = {
  customerNumber: 16,
  tareLb: 210,
  captures: [
    { feedNumber: 7, fullWeightLb: 340, netLb: 130 },
    { feedNumber: 8, fullWeightLb: 485, netLb: 145 },
    { feedNumber: 9, fullWeightLb: 610, netLb: 125 },
  ],
  totalFeedLb: 400,
};

/** The old demo board, as test data: 7 orders (1 weighing, 3
 *  incoming, 1 ready, 2 done). */
export const TEST_ORDERS: Order[] = [
  {
    id: "ord-16",
    customerNumber: 16,
    customerName: "Customer 16",
    lines: [
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
      { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
      { feedNumber: 9, feedName: "Layer Pellets", qtyLb: 125, pricePerLb: 0.41 },
    ],
    status: "weighing",
    delivery: false,
    scheduled: false,
    ageMin: 6,
    acknowledged: true,
    tareLb: 210,
    fullWeightLb: 610,
    netLb: 400,
    capturedLines: [
      { feedNumber: 7, feedName: "Cracked Corn", qtyLb: 130, pricePerLb: 0.32 },
      { feedNumber: 8, feedName: "Barley", qtyLb: 145, pricePerLb: 0.28 },
      { feedNumber: 9, feedName: "Layer Pellets", qtyLb: 125, pricePerLb: 0.41 },
    ],
  },
  {
    id: "ord-17",
    customerNumber: 17,
    customerName: "A. Garcia",
    lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 200, pricePerLb: 0.32 }],
    status: "incoming",
    delivery: true,
    scheduled: false,
    ageMin: 22,
    acknowledged: false,
  },
  {
    id: "ord-18",
    customerNumber: 18,
    customerName: "R. Thompson",
    lines: [{ feedNumber: 10, feedName: "Sweet Feed", qtyLb: 150, pricePerLb: 0.36 }],
    status: "incoming",
    delivery: false,
    scheduled: false,
    ageMin: 3,
    acknowledged: false,
  },
  {
    id: "ord-19",
    customerNumber: 19,
    customerName: "S. Patel",
    lines: [{ feedNumber: 11, feedName: "Alfalfa Pellets", qtyLb: 260, pricePerLb: 0.3 }],
    status: "ready",
    delivery: false,
    scheduled: false,
    ageMin: 31,
    acknowledged: true,
    fullWeightLb: 260,
    netLb: 260,
  },
  {
    id: "ord-21",
    customerNumber: 21,
    customerName: "L. Chen",
    lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 110, pricePerLb: 0.28 }],
    status: "incoming",
    delivery: false,
    scheduled: false,
    ageMin: 14,
    acknowledged: false,
  },
  {
    id: "ord-14",
    customerNumber: 14,
    customerName: "D. Miller",
    lines: [{ feedNumber: 8, feedName: "Barley", qtyLb: 180, pricePerLb: 0.28 }],
    status: "done",
    delivery: false,
    scheduled: false,
    ageMin: 58,
    doneMinAgo: 12,
    acknowledged: true,
    netLb: 180,
  },
  {
    id: "ord-15",
    customerNumber: 15,
    customerName: "K. Brooks",
    lines: [{ feedNumber: 9, feedName: "Layer Pellets", qtyLb: 90, pricePerLb: 0.41 }],
    status: "done",
    delivery: true,
    scheduled: false,
    ageMin: 74,
    doneMinAgo: 25,
    acknowledged: true,
    netLb: 90,
  },
];

/** The old demo scheduled delivery, as test data. */
export const TEST_SCHEDULED: ScheduledOrder[] = [
  {
    id: "sch-20",
    customerNumber: 20,
    customerName: "M. Johnson",
    lines: [{ feedNumber: 7, feedName: "Cracked Corn", qtyLb: 300, pricePerLb: 0.32 }],
    delivery: true,
    day: "Tuesday",
    showTime: "8:00 AM",
  },
];

/** A full persisted-state payload with the fixture board, for seeding
 *  localStorage in tests (the shape lib/store.tsx hydrates). Pass
 *  overrides to replace any part, e.g. fixtureState({ feeds: [] })
 *  for the empty-list state. Settings defaults to the live
 *  DEFAULT_SETTINGS; pass settings explicitly when a test needs
 *  another role. */
export function fixtureState(overrides: {
  orders?: Order[];
  scheduled?: ScheduledOrder[];
  feeds?: FeedItem[];
  customers?: Customer[];
  sales?: SaleRecord[];
  settings?: { role: "tv" | "front" | "phone"; tuesdayShowTime: string; soundOn: boolean; voiceEndpoint: string };
  notifications?: unknown[];
  lastWeighInsReadAt?: number;
  customerNumberSequence?: { date: string; last: number };
} = {}) {
  return {
    orders: overrides.orders ?? TEST_ORDERS,
    scheduled: overrides.scheduled ?? TEST_SCHEDULED,
    settings: overrides.settings ?? {
      role: "front" as const,
      tuesdayShowTime: "8:00 AM",
      soundOn: true,
      voiceEndpoint: "",
    },
    feeds: overrides.feeds ?? TEST_FEEDS,
    customers: overrides.customers ?? [],
    sales: overrides.sales ?? [],
    lastDone: null,
    lastDoneStatus: null,
    notifications: overrides.notifications ?? [],
    lastWeighInsReadAt: overrides.lastWeighInsReadAt ?? 0,
    customerNumberSequence: overrides.customerNumberSequence ?? null,
  };
}
