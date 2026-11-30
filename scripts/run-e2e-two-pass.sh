#!/usr/bin/env bash
# Two-pass Playwright runner (§116.14).
#
# Why two passes: the sign-in gate means a signed-in browser syncs.
# The 96 board specs were written local-only — they seed fixture state
# and mutate through the UI. Run them with a real session and their
# seeded orders and UI mutations would upload to the LIVE project and
# get adopted by other specs' fresh contexts (merge adopts remote
# rows), so specs would see each other's data and the live specs'
# project-empty guards would trip. There is no per-spec isolation in
# one shared project, so:
#   Pass 1 — board specs, backend-less build (no .env.local): the gate
#     is off, the board is local-only exactly as the specs were
#     written, nothing can reach the live project. The grep excludes
#     the live specs (§116 auth/cross-device AND the §117 empty-feeds
#     spec, which needs .env.local + STORE_TEST_PASSWORD and throws
#     in a backend-less run, AND the §117.1 test-clear + §117.2
#     test-clear-1172 specs, which need the live project too); the
#     §117 empty-feeds spec runs separately, live.
#   Pass 2 — the 5 live tests (auth.spec.ts + cross-device-sync.spec.ts
#     + test-clear-1172.spec.ts), normal build, store-user session via
#     STORE_TEST_PASSWORD. The three files run as SEPARATE invocations,
#     not in parallel: both fronts auto-assign customer #1 on a fresh
#     profile and customers has customer_number as its primary key, so
#     parallel runs would fight over the same customer row and each
#     other's cleanup-by-number. Order matters: test-clear-1172 runs
#     LAST because it needs the project empty at start and leaves it
#     empty (the cross-device spec's guard requires the same).
# Both passes must be green; the exit code is non-zero if either fails.
# .env.local is always restored, even on failure (trap).
set -u
cd "$(dirname "$0")/.."

restore_env() {
  if [ -f .env.local.keep ]; then mv .env.local.keep .env.local; fi
}
kill_server() {
  pkill -f "http.server 4173" 2>/dev/null || true
  sleep 1
}
trap restore_env EXIT

PASS1_RC=0
PASS2_RC=0

echo "=== pass 1: board specs, backend-less build ==="
mv .env.local .env.local.keep
rm -rf .next out
kill_server
npx playwright test --grep-invert "§116|§117" || PASS1_RC=$?

echo "=== pass 2: live specs, normal build ==="
restore_env
trap - EXIT
rm -rf .next out
kill_server
if [ -z "${STORE_TEST_PASSWORD:-}" ]; then
  echo "STORE_TEST_PASSWORD is not set — the live specs need the store user's password from the environment."
  exit 1
fi
npx playwright test e2e/auth.spec.ts || PASS2_RC=$?
npx playwright test e2e/cross-device-sync.spec.ts || PASS2_RC=$?
npx playwright test e2e/test-clear-1172.spec.ts || PASS2_RC=$?

echo "=== pass 1 (board, local-only) rc=$PASS1_RC | pass 2 (live) rc=$PASS2_RC ==="
if [ "$PASS1_RC" -ne 0 ] || [ "$PASS2_RC" -ne 0 ]; then exit 1; fi
exit 0
