// West Slope Farm & Ranch Delta — order board + scale capture
// Pure data layer + ring-up rules. This is the Supabase seam: every
// screen reads through the functions in this file. When the Supabase
// project exists, swap the in-memory store (lib/store.tsx) for
// Supabase queries — no screen code changes.
//
// The live app starts EMPTY: no orders, no scheduled deliveries, no
// feed list. Orders arrive from the front counter; the feed list and
// prices live in Settings (lib/store.tsx, persisted in localStorage)
// and are empty until the store fills them in. There is no built-in
// feed list and no built-in price — feedName() / feedPrice() below
// are last-resort fallbacks for a feed number with no list entry
// ("Feed 7", $0.00), never a real name or price. The old demo seed
// (Cracked Corn, Garcia, Customer 16, …) moved to tests/fixtures.ts
// and is test data only — it must never ship to the live app.

export type OrderStatus = "incoming" | "weighing" | "ready" | "done";

export interface FeedLine {
  feedNumber: number;
  feedName: string;
  qtyLb: number;
  /** price per lb, from the store's Settings feed list, frozen at
      order time (a later price edit never re-prices an existing
      order or capture) */
  pricePerLb: number;
}

export interface Order {
  id: string;
  customerNumber: number;
  customerName: string;
  lines: FeedLine[];
  status: OrderStatus;
  delivery: boolean;
  scheduled: boolean;
  /** minutes since the order came in */
  ageMin: number;
  /** minutes since marked done (done orders only) */
  doneMinAgo?: number;
  acknowledged: boolean;
  /** weight capture lines, per terminology sheet */
  tareLb?: number;
  fullWeightLb?: number;
  netLb?: number;
  /** Weighed lines, attached by receiveWeighResult (Pass 51, §66,
      Westin's decision): qtyLb is the NET weighed pounds per feed,
      pricePerLb frozen at the order's own line price for that feed
      (§37 — a price edit never re-prices an existing order or
      capture). Present only once a weigh capture has been attached
      to THIS order; absent (or empty) means no capture yet, and the
      order shows its ordered lines. The ordered lines in `lines`
      are never replaced — they stay the record of what was ordered,
      and the Weigh-ins tab still compares ordered vs captured. */
  capturedLines?: FeedLine[];
}

export interface ScheduledOrder {
  id: string;
  customerNumber: number;
  customerName: string;
  lines: FeedLine[];
  delivery: true;
  day: string;
  showTime: string;
}

export interface FeedItem {
  feedNumber: number;
  feedName: string;
  /** price per lb, set in Settings */
  pricePerLb: number;
}

export interface Settings {
  role: "tv" | "front" | "phone";
  tuesdayShowTime: string;
  soundOn: boolean;
  voiceEndpoint: string;
}

/** Fallback display name for a feed number with no entry in the
 *  store's Settings feed list. Callers that have the live list use
 *  it first; this only ever renders the honest generic name. */
export function feedName(n: number): string {
  return `Feed ${n}`;
}

/** Fallback price for a feed number with no entry in the store's
 *  Settings feed list: no price set means $0.00, never an invented
 *  price. An order for an unpriced feed cannot be sent (the front
 *  blocks it — see FrontApp handleSendOrder), so $0.00 never reaches
 *  a ring-up. */
export function feedPrice(_n: number): number {
  return 0;
}

export const DEFAULT_SETTINGS: Settings = {
  role: "front",
  tuesdayShowTime: "8:00 AM",
  soundOn: true,
  voiceEndpoint: "",
};

/** The lines an order DISPLAYS (Pass 51, §66 — Westin's decision):
    what was actually WEIGHED once a capture is attached to the
    order, what was ORDERED until then. Single source of truth for
    the switch: TV tickets, phone cards, Done totals, the per-feed
    ledger, and the front "On the board" rail all read through here
    (via perFeedAmounts / orderCost), so no surface re-derives the
    decision and they cannot disagree. An order with only a capture
    TOTAL (netLb, no capturedLines — a legacy seed, or old persisted
    state) still shows its ordered lines: a total is not per-feed
    lines, and guessing the split would be a wrong ring-up. */
export function displayLines(o: Order): FeedLine[] {
  return o.capturedLines && o.capturedLines.length > 0 ? o.capturedLines : o.lines;
}

/** Physical total weight of an order in pounds. This is a scale fact,
    NOT a ring-up number: never show it to the front as what to charge
    (Westin 00:21 MST, DESIGN.md §26). Every feed has its own price, so
    pounds across feeds must never be added up for ring-up. */
export function orderTotalLb(o: Order): number {
  return o.lines.reduce((s, l) => s + l.qtyLb, 0);
}

/** Ring-up amount for an order (Pass 51, §66): follows the CAPTURED
    lines when a capture is attached (displayLines), the ordered lines
    otherwise — the rung-up amount follows the captured amount, per
    Westin's decision. Every ring-up surface (TV Done totals, phone
    Past totals, per-feed ledger) reads through here. */
export function orderCost(o: Order): number {
  return displayLines(o).reduce((s, l) => s + l.qtyLb * l.pricePerLb, 0);
}

/** Per-feed ring-up (Westin 00:21 MST, DESIGN.md §26): the only correct
    way to show what a customer owes. Each feed is priced on its own —
    qty × that feed's price — and only the DOLLARS are summed. Every
    ring-up surface must show these lines first, then the total $.
    Pass 51 (§66): reads displayLines, so a weighed order prices its
    captured lines, not its ordered ones. */
export interface PerFeedAmount {
  feedName: string;
  qtyLb: number;
  amount: number;
}
export function perFeedAmounts(o: Order): PerFeedAmount[] {
  return displayLines(o).map((l) => ({ feedName: l.feedName, qtyLb: l.qtyLb, amount: l.qtyLb * l.pricePerLb }));
}

/** Day ledger, one source (Pass 18, §33): aggregate a set of orders'
    per-feed lines by feed name. Pounds add up only within one feed
    (same feed, same price — legal under §26); dollars are the only
    number that sums across feeds, so a caller that wants a day total
    sums orderCost, never these pounds. The TV Done column used to
    carry this reduce inline; the phone Past tab needs the same
    ledger, and two copies would drift. First-seen feed order. */
export function aggregateByFeed(orders: Order[]): PerFeedAmount[] {
  return orders
    .flatMap((o) => perFeedAmounts(o))
    .reduce<PerFeedAmount[]>((acc, l) => {
      const found = acc.find((a) => a.feedName === l.feedName);
      if (found) {
        found.qtyLb += l.qtyLb;
        found.amount += l.amount;
      } else {
        acc.push({ ...l });
      }
      return acc;
    }, []);
}

export function money(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** Missed flag: ticket waiting 15+ minutes and not ready/done. */
export function isMissed(o: Order): boolean {
  return o.status !== "ready" && o.status !== "done" && o.ageMin >= 15;
}

/** Board status word, one source for all three screens (Pass 14, §29):
    an order ON the scale is not WAITING — a worker already has the
    barrel on the scale in the back, and the board has to say so, or
    the crew cannot tell it from an untouched incoming order. The
    weigh flow is the implicit signal (§25.2); this is where it
    becomes visible. Precedence: READY, then MISSED, then ON THE
    SCALE, then WAITING. A weighing order that crosses 15 min is
    MISSED first — it has waited too long even at the scale. */
export type BoardStatus = "ready" | "missed" | "weighing" | "waiting";
export function boardStatus(o: Order): BoardStatus {
  if (o.status === "ready") return "ready";
  if (isMissed(o)) return "missed";
  if (o.status === "weighing") return "weighing";
  return "waiting";
}

/**
 * Orders that just crossed into MISSED since the previous snapshot:
 * missed now, not missed before, and not ready/done. Used by the TV
 * board to chime once on the transition — never on load, never twice
 * for the same order, never for an order that was already missed.
 */
export function newlyMissed(prev: Order[], current: Order[]): string[] {
  const wasMissed = new Set(prev.filter(isMissed).map((o) => o.id));
  return current.filter((o) => isMissed(o) && !wasMissed.has(o.id)).map((o) => o.id);
}

/** The claim model is dead (Westin 2026-11-25 00:19 MST, DESIGN.md §25):
    workers will not tap to say they started a job. No claiming, no
    assignment — the ticket itself is the lock, and Mark done is the
    only action. isClaimed / isClaimStale / CLAIM_STALE_MIN were deleted
    here, not left as dead exports. */
