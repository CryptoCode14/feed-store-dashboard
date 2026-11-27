// §111: shared e2e seed helpers — the live app starts EMPTY, so specs
// that exercise a populated board must seed test state explicitly.
// Test data lives in tests/fixtures.ts (labelled test-only, never
// shipped); these helpers only write it into localStorage, the way the
// Pass 67/68/87 specs always did (poll until the store's first persist
// flush exists, overwrite, reload — NOT addInitScript, which
// re-applies on every navigation and would wipe the seed).
import { expect, type Page } from "@playwright/test";

export const LS_KEY = "feedstore-v2-state-v1";

/** Write a persisted-state payload (see tests/fixtures.ts fixtureState())
 *  into localStorage and reload so the store hydrates from it. */
export async function seedState(page: Page, state: unknown) {
  // Relative URL on purpose: localStorage is origin-scoped, and the
  // specs that use this helper navigate with relative URLs to the
  // suite baseURL (http://localhost:4173, §114.7) — the same origin
  // the hardcoded http://localhost:4173 navigations use, so the seed
  // is visible to every spec.
  await page.goto("/?role=front");
  await expect
    .poll(() => page.evaluate((key: string) => localStorage.getItem(key), LS_KEY))
    .not.toBeNull();
  await page.evaluate(
    ([key, s]: [string, string]) => localStorage.setItem(key, s),
    [LS_KEY, JSON.stringify(state)] as [string, string]
  );
  await page.reload();
}

// Real weigh capture through the live store (§50.5 fiber finder): walk
// the React fiber tree to the StoreProvider's context value. The useMemo
// hook holds [value, deps] — check v[0]. A real function, never a string.
// (Copied from e2e/voice70.spec.ts, which defined it first.)
export function driveWeigh([customerNumber, lines]: [
  number,
  { feedNumber: number; fullWeightLb: number; netLb: number }[]
]) {
  const fiberKey = (el: Element) => Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  const startEl = document.getElementById("__next") || document.body;
  const key = fiberKey(startEl);
  const root = (key ? (startEl as unknown as Record<string, unknown>)[key] : null) as Record<string, unknown> | null;
  if (!root) return "no-fiber";
  const stack: Record<string, unknown>[] = [root];
  const seen = new Set<Record<string, unknown>>();
  while (stack.length) {
    const f = stack.pop()!;
    if (!f || seen.has(f)) continue;
    seen.add(f);
    let h = f.memoizedState as { memoizedState: unknown; next: unknown } | null;
    let guard = 0;
    while (h && guard++ < 40) {
      const v = h.memoizedState;
      const val = Array.isArray(v) ? v[0] : v;
      if (val && typeof val === "object" && "addOrder" in val && "receiveWeighResult" in val) {
        (val as { receiveWeighResult: (n: number, l: unknown[]) => void }).receiveWeighResult(customerNumber, lines);
        return "ok";
      }
      h = h.next as { memoizedState: unknown; next: unknown } | null;
    }
    if (f.child) stack.push(f.child as Record<string, unknown>);
    if (f.sibling) stack.push(f.sibling as Record<string, unknown>);
  }
  return "store-not-found";
}

/** True once the StoreProvider has hydrated from localStorage. Must be
 *  self-contained (page.evaluate serializes this function alone). */
function hydratedNow() {
  const fiberKey = (el: Element) => Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  const startEl = document.getElementById("__next") || document.body;
  const key = fiberKey(startEl);
  const root = (key ? (startEl as unknown as Record<string, unknown>)[key] : null) as Record<string, unknown> | null;
  if (!root) return false;
  const stack: Record<string, unknown>[] = [root];
  const seen = new Set<Record<string, unknown>>();
  while (stack.length) {
    const f = stack.pop()!;
    if (!f || seen.has(f)) continue;
    seen.add(f);
    let h = f.memoizedState as { memoizedState: unknown; next: unknown } | null;
    let guard = 0;
    while (h && guard++ < 40) {
      const v = h.memoizedState;
      const val = Array.isArray(v) ? v[0] : v;
      if (val && typeof val === "object" && "addOrder" in val && "receiveWeighResult" in val) {
        return (val as { hydrated: boolean }).hydrated === true;
      }
      h = h.next as { memoizedState: unknown; next: unknown } | null;
    }
    if (f.child) stack.push(f.child as Record<string, unknown>);
    if (f.sibling) stack.push(f.sibling as Record<string, unknown>);
  }
  return false;
}

/** Wait for the store to hydrate before driving anything through it:
 *  a weigh driven before hydration is wiped when the hydration effect
 *  loads the persisted (pre-weigh) notifications over it. */
export async function waitHydrated(page: Page) {
  await expect.poll(() => page.evaluate(hydratedNow)).toBe(true);
}

/** Drive a weigh capture into the live store on the current page. */
export async function weighIn(
  page: Page,
  customerNumber: number,
  captures: { feedNumber: number; fullWeightLb: number; netLb: number }[]
) {
  await waitHydrated(page);
  const drove = await page.evaluate(driveWeigh, [customerNumber, captures] as never);
  expect(drove).toBe("ok");
}
