// Seen-remote sets (§117.2).
//
// A device needs to know which remote row ids it has CONFIRMED exist
// remotely, so a later pull can tell a deletion apart from a row that
// never landed:
//
//   - mapped remote id IS in the seen set, order absent remotely
//     => the row existed and is now gone: another device deleted it
//     (a clear, an undo). Drop the local copy, never heal it.
//   - mapped remote id NOT in the seen set, order absent remotely
//     => this device never confirmed the row landed (a lost outbox
//     entry, an offline spell). Heal it when recent (§117 rule).
//
// Populated from two places, both only on confirmed success:
//   (a) pullBoard, on every successful (complete) pull, from all
//       remote order / weigh-in ids in that pull;
//   (b) flushSync, when an orders / weigh_ins upsert returns 2xx
//       (never on failure, never on dead-letter).
//
// The sets are per-device localStorage, like the id map and the
// tombstones. A uuid is never reused, so a stale entry is harmless:
// it only ever matches the local order that minted that remote id.
// Capped at 5,000 ids each (a feed store's board holds tens of
// rows); the cap keeps the newest entries.

export const SYNC_SEEN_ORDER_IDS_KEY = "feedstore-v2-sync-seen-orders-v1";
export const SYNC_SEEN_WEIGHIN_IDS_KEY = "feedstore-v2-sync-seen-weighins-v1";
export const MAX_SEEN_REMOTE_IDS = 5000;

function loadSeen(key: string): Set<string> {
  if (typeof localStorage === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const out = new Set<string>();
    for (const value of parsed) {
      if (typeof value === "string" && value !== "") out.add(value);
    }
    return out;
  } catch (error) {
    console.warn("loadSeenRemote failed", key, error);
    return new Set();
  }
}

function saveSeen(key: string, ids: Set<string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    // Keep insertion order, newest last; the cap drops the oldest.
    const arr = [...ids];
    const kept = arr.length > MAX_SEEN_REMOTE_IDS ? arr.slice(arr.length - MAX_SEEN_REMOTE_IDS) : arr;
    localStorage.setItem(key, JSON.stringify(kept));
  } catch (error) {
    console.warn("saveSeenRemote failed", key, error);
  }
}

export function loadSeenRemoteOrderIds(): Set<string> {
  return loadSeen(SYNC_SEEN_ORDER_IDS_KEY);
}

export function loadSeenRemoteWeighInIds(): Set<string> {
  return loadSeen(SYNC_SEEN_WEIGHIN_IDS_KEY);
}

export function markSeenRemoteOrderIds(ids: Iterable<string>): void {
  const seen = loadSeenRemoteOrderIds();
  for (const id of ids) {
    if (typeof id === "string" && id !== "") seen.add(id);
  }
  saveSeen(SYNC_SEEN_ORDER_IDS_KEY, seen);
}

export function markSeenRemoteWeighInIds(ids: Iterable<string>): void {
  const seen = loadSeenRemoteWeighInIds();
  for (const id of ids) {
    if (typeof id === "string" && id !== "") seen.add(id);
  }
  saveSeen(SYNC_SEEN_WEIGHIN_IDS_KEY, seen);
}
