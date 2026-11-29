# West Slope Farm & Ranch Delta — Order Board + Scale Capture (v2)

> **Current-state note (2026-11-29, §116 live-board sync):** the live-board sync layer landed on `dashboard-v2` (see `docs/DESIGN.md` §116): orders/statuses/weigh-ins now sync across devices through Supabase Realtime + a pull merge, against the real project "West Slope Delta Order Dashboard" (ref `scgeebcjrcjklzeipqix`, migrations 001+002+003 applied). Sync runs only when signed in; the auth UI is a separate job still to come, so until it lands the app stays local-only. The live app still starts EMPTY — no orders, no feed list, no prices, no customers, no sales — until the store fills the feed list in Settings (test seed data lives only in `tests/fixtures.ts`, never shipped); `RoleRouter` lives in `app/page.tsx`, not in `components/` (only its test file is colocated there — the Pass 57 component-list fix said otherwise). Everything else in the Pass 57 note still holds: the TV is a light board, not dark; Done is a column, not a strip; `npm start` serves `out/` on :4173 (Pass 48); the Pi voice endpoint exists in code but is untested on hardware; the sync story now includes cross-device sync (when signed in) on top of cross-tab storage sync, the per-tab role key, and the first-visit cache warm-up; the shipped palette is maroon `#7A1F2B` on paper `#FFFFFF`, cream dead. See `docs/DESIGN.md` §92, §111, §112, and §116.

KDS-style order board + barrel-scale weight capture for the family feed
store in Delta, CO. **v2 is a full redo of v1 as a Next.js app** — no
single-file build, no top tabs. Three device roles, one codebase.

## The stack

- **Next.js 15 App Router + React 19**, TypeScript, Tailwind v4
- **Hosted on Vercel — Westin approved a live deploy 2026-11-25 22:41 MST, NOT deployed yet.** No Vercel account is connected; the parent agent is asking him to connect it now. Do NOT deploy until the account is connected. Deploy steps are in "Deploy on Vercel" below; no `vercel.json` is needed (the Next.js preset auto-detects the static export).
- **Supabase as sync/backend — live project exists (created 2026-11-29, "West Slope Delta Order Dashboard", ref `scgeebcjrcjklzeipqix`, us-west-2; migrations 001+002+003 applied).** The board starts empty and is the seam: `lib/data.ts` holds the pure ring-up rules,
  `lib/store.tsx` the in-memory store, `lib/backend.ts` the sync path
  (plain `fetch` outbox for writes, no rewrite: customers
  and sales persist in localStorage with the board, and every sale,
  customer, and feed write is queued in a local outbox
  (`feedstore-v2-sync-outbox-v1`) and flushed best-effort whenever
  `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set),
  and `lib/sync.ts` the live-board layer (§116: orders/statuses/weigh-ins
  across devices via `@supabase/supabase-js` Realtime subscribe + pull
  merge, last-writer-wins by `updated_at`). Without the env vars, or
  without a signed-in session (the auth UI is still to come), the app
  stays local-only and says so in Settings. Schema
  in `supabase/migrations/001_init.sql` (initial),
  `002_sales_customers.sql` (customers, sales + sale_lines, weigh-in
  history, contact fields on orders; 002 also deletes 001's placeholder
  feed rows where they still match the placeholder values), and
  `003_realtime_sync.sql` (Realtime publication + `updated_at` on orders,
  order_lines, captures).
  On one device today, tabs stay in sync through localStorage +
  `storage` events (Pass 39, `lib/store.tsx`); when signed in, devices
  stay in sync through Supabase (§116, `lib/sync.ts`). The role is per-tab in
  sessionStorage (`TAB_ROLE_KEY`, Pass 55, `lib/store.tsx`), so a new tab
  never inherits another tab's role — the old shared `ROLE_KEY` survives
  only as a legacy fallback for a reload of a tab that pre-dates the
  per-tab key.
- **Pi stays the local brain** (scale serial, button, keypad, Telegram bot,
  local SQLite, local API) and pushes out to Supabase. TV kiosk loads the
  Vercel URL; if the internet dies it falls back to the Pi-served static
  export (`out/` → `/opt/feedstore/board`).
- **PWA via Serwist** (`app/sw.ts`): manifest, icons, service worker,
  offline fallback page. A real install needs the app served over HTTPS
  (Vercel) or TLS on the LAN — plain `http://` LAN will not install as a
  PWA or access the mic. First-visit warm-up (`app/layout.tsx`) puts the
  visited board URL and both `/privacy` spellings into the runtime cache,
  so a single online visit survives an offline reload (Pass 45/46).
  `reloadOnOnline` is deliberately `false` in `next.config.ts` (Pass 46):
  Serwist's default would reload every open tab when Wi-Fi returns,
  including the front tablet mid-order-entry.

## Three device roles

Set in Settings, persisted, or via `?role=` in the URL (kiosk links and
screenshots use this). TV and Front are completely different interfaces.

| Role | URL | What it is |
|---|---|---|
| TV board | `?role=tv` | Light board (White Marble and Oxblood, 1920×1080; cream is gone — see Design). One TO PULL list + a narrow Done column (most recent done + a per-feed ledger, for recall). No Filling Now. DELIVERY = gold tag on the card. Missed flags on 15+ min tickets. New-order flash (2 pulses) until acknowledged from the front tablet or phone. Nothing to tap. |
| Front tablet | `?role=front` | The whole operation, ~1180×820. Order entry, scale capture lane, scheduled deliveries, settings. Big buttons (56–72 px), plain words, one primary action per screen, every action undoable, errors ask one short question and never wipe input. |
| Phone remote | `?role=phone` | ~390×844 remote control for the board: incoming at a glance, mark done, un-complete, completed list. |

## Voice entry (Front mode)

Tap, talk, check the filled-in order, send. Per the research verdict,
**Web Speech API is NOT the primary path on iOS** (fails silently in an
installed PWA). Talk-to-text runs on the device itself through the
browser Web Speech API (`lib/voice.ts` startSpeechRecognition: Safari
tab on iOS 14.5+, Chrome desktop, and installed iOS PWAs on 18.7+;
needs network, a tap, and mic permission). The MediaRecorder → POST
the clip to the Pi Whisper endpoint (`NEXT_PUBLIC_VOICE_ENDPOINT`)
is the later Pi path, not the live one: **the Pi endpoint exists in
code** (`POST /api/voice` in `pi/local_api.py`, faster-whisper tiny,
lazy import, 503 without ffmpeg/whisper) but is untested on hardware
and the app is not pointed at it yet (`NEXT_PUBLIC_VOICE_ENDPOINT`
unset). The **typed fallback works end to end** with the same parser — try
`customer 16 feed 7`, `16 7 capture`, or `it's a delivery`. The Telegram
bot uses the same parser (`telegram/parser.py`).

## Capture math (terminology sheet — locked)

Net = Full Weight − Last Weight. Last Weight is the tare for the first
barrel, then the last Full Weight. Worked example from the terminology
sheet (test data, not a live order): tare 210 → Feed 7 Full 340, Net 130
→ Feed 8 Full 485, Net 145 → Feed 9 Full 610, Net 125. Total feed 400 lb.

## Starting empty (no placeholder content)

The live app starts EMPTY: no orders, no scheduled deliveries, no feed
list, no prices, no fake customers, no customers, no sales. Anything on
the board arrived from the front counter or from a previous session's saved state. **No real
feed list exists yet** — the list is empty until the store fills it in
Settings ("Add feed": number, name, price per lb — or bulk import, one
feed per line: `number,name,price`, comma or semicolon separated; a number
already on the list is skipped, never re-priced or renamed). A feed can be
renamed inline in Settings; removing one is two-tap and blocked while an
open order uses it. No feed names or
prices are invented anywhere in the app: a feed number with no list
entry reads "Feed 7" at $0.00, and an order for an unpriced feed cannot
be sent. Each order line carries its own pricePerLb; ring-up is per
feed, never summed pounds (`perFeedAmounts()` in `lib/data.ts` is the
single source). A price edit prices new orders only, never an existing
order or capture. Marking an order done records exactly one sale — the
frozen rung-up record, shown in the Weigh-ins tab's Sales section (Sales
today, total rung up today, today's per-feed ledger, per-day list) — and
undoing the done removes it again. The front form takes an optional phone
and address per order, stored on the order, the customer record, and the
sale. The old demo board (Customer 16, Garcia, Patel, …)
lives only in `tests/fixtures.ts` as test data — it never ships.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000 — add ?role=tv|front|phone
npm run build   # static export in out/ — this is the Pi fallback copy
npm start       # serves out/ on http://localhost:4173 (python3 http.server).
                # "next start" refuses output: export, so start IS the static
                # server now (Pass 48): same mechanism as the Pi fallback
                # service (python3 -m http.server, :8000 there, :4173 here),
                # zero new dependencies. Build first — start serves out/ as-is.
                # Or: npx serve@latest out (Next's verbatim suggestion; :3000).
```

## Deploy on Vercel (approved live by Westin 2026-11-25 22:41 MST — not deployed yet, waiting on the Vercel account being connected)

The app is a Next.js static export (`output: "export"` in
`next.config.ts`), so Vercel serves it as plain files — no Node server,
no env vars, no `vercel.json` (the Next.js preset auto-detects the
static export and serves `out/`).

1. Push `dashboard-v2` / `main` to GitHub (`CryptoCode14/feed-store-dashboard`).
2. Vercel → Add New Project → Import the repo.
3. Framework Preset: Next.js (auto-detected). Build Command: `npm run build`. Output Directory: auto-detected `out` (leave it — if Vercel ever mis-detects, set it to `out` explicitly). Install Command: `npm install`.
4. Environment variables: none required. Optional — set these two when
   the Supabase project exists (see "Supabase project steps" below) and
   the board syncs sales, customers, and feeds to it; unset means the
   honest local-only state and typed entry works:
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
   Optional, only when the Pi Whisper endpoint exists: `NEXT_PUBLIC_VOICE_ENDPOINT` (the Pi URL); unset means the Pi MediaRecorder path stays off and talk uses the device's Web Speech instead.
5. Deploy. First deploy lands on the empty board by design; Westin fills the feed list in Settings on the front tablet.
6. Kiosk links: TV `https://<project>.vercel.app/?role=tv`, front `?role=front`, phone `?role=phone`. HTTPS is included, so the PWA installs and the mic works (plain-`http://` LAN cannot install or record).

What is NOT in the deploy: `telegram/` and `pi/` (Pi services, separate), `supabase/` (migrations only; the live project already exists). The Pi fallback copy (`out/` → `/opt/feedstore/board`) still works unchanged if the internet dies.

## Supabase project steps (project exists since 2026-11-29 — "West Slope Delta Order Dashboard", ref `scgeebcjrcjklzeipqix`; migrations 001+002+003 already applied via the API)

The project is live; what is left is the auth UI (a separate job) and the Vercel env vars below. The original creation steps are kept for the record:

1. Supabase → New project (pick a name, a database password, the nearest
   region). Wait for it to provision. — DONE 2026-11-29.
2. SQL Editor → run `supabase/migrations/001_init.sql`, then
   `supabase/migrations/002_sales_customers.sql`, then
   `supabase/migrations/003_realtime_sync.sql`, in that order. (Or the
   Supabase CLI: `supabase link` + `supabase db push` from the repo root.)
   002 creates customers, sales + sale_lines, weigh-in history, adds the
   contact fields to orders, and deletes 001's placeholder feed rows
   where they still match the placeholder values. 003 adds the
   `supabase_realtime` publication entries and `updated_at` on orders,
   order_lines, captures. — DONE 2026-11-29 (applied via the Management API query endpoint).
3. Project Settings → API: copy the Project URL and the `anon` `public`
   key.
4. Vercel → the dashboard project → Settings → Environment Variables:
   add `NEXT_PUBLIC_SUPABASE_URL` (the Project URL) and
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the `anon` key), then redeploy.
   Settings → About in the app flips to "Supabase is connected".
5. Check it worked: take an order on the front tablet, mark it done, and
   look in Supabase → Table Editor → `sales` — the sale and its
   `sale_lines` should be there, and `customers` should hold the
   customer. If the rows are not there, the board still works
   local-only; the writes wait in the device's sync outbox and flush
   on the next attempt once the vars are right.

## Plug in the feed list (Westin must do — no real list exists yet)

The feed list is empty until the store supplies it. Two ways in, both in
Settings on the front tablet, under "Feed list and prices":

1. **Add feed** — one at a time: feed number, name, price per lb. The
   number is the feed's identity (the same number the scale and voice
   entry use).
2. **Bulk import** — paste the whole list, one feed per line:
   `number,name,price` (comma or semicolon separated). Each line is
   validated on its own; a bad line never blocks the good ones, and a
   number already on the list is skipped, never re-priced or renamed.
   The result line reports how many were added and how many were
   skipped, with reasons.

A mistyped name is fixed with Rename on that feed's row; removing a feed
is two-tap and blocked while an open order uses it. Prices can be edited
in place — a price edit prices new orders only, never an existing order,
capture, or sale.

## Test it (no live hardware)

```bash
npm run build                                  # must pass
npx tsc --noEmit                               # type check
npm test                                       # vitest unit suite (254 tests, 11 files)
npm run test:e2e                               # Playwright, incl. offline + privacy tests (89 tests, 23 files)
.venv/bin/python -m unittest discover -s tests  # Python gate: parser, local API, design audit (139 tests)
node --test tests/voice-parser.test.ts          # shared voice-parser rules (37 tests; node:test, not vitest)
python3 -m py_compile telegram/*.py pi/*.py    # telegram + pi scripts
bash -n pi/setup.sh pi/kiosk.sh               # shell scripts
python3 pi/local_api.py                        # smoke-test the local API (warns: no API token set, pyserial
                                               # not installed; serves on 0.0.0.0:8001)
```

Parser tests (web + Telegram share the rules):

```bash
python3 -c "import sys; sys.path.insert(0, 'telegram'); from parser import parse_command; print(parse_command('16 7 capture'))"
```

## Repo layout

```
app/                  Next.js App Router (layout, page, privacy/, sw.ts, globals.css)
components/           TvBoard, FrontApp, VoiceEntry, PhoneRemote, SettingsPanel, OnlineStatus (+ colocated .test.tsx; RoleRouter lives in app/page.tsx, only its test file is colocated in components/)
lib/                  data.ts (pure rules + Supabase seam), voice.ts (parser + voice stub), store.tsx, chime.ts, backend.ts (Supabase REST sync: config, outbox queue, row mappers)
public/               manifest.webmanifest, icons, offline.html, brand-logo.png, sw.js (generated by the build)
supabase/migrations/  001_init.sql (initial schema), 002_sales_customers.sql (customers, sales, weigh-ins; §112 — backend-ready, not backend-live)
telegram/             Pi-direct bot (long polling, PTB 22.8), parser.py, README
pi/                   setup.sh, systemd units, kiosk.sh, local_api.py
docs/                 DESIGN.md (the record — behavior, locks, per-pass log), brand-design-system.md, plug-and-play.md
tests/                Python gate (parser, local API, design audit) + voice-parser.test.ts + fixtures.ts (test-only demo board)
e2e/                  Playwright specs: weigh, weigh65, edge (offline/privacy), phone66, settings67, tv68, tv69, voice70, pass71, pass72, sales112 (§112: Sales section, record-on-done, phone/address, feed CRUD + import)
shot.mjs              screenshot helper (fresh timestamped shots into shots/)
```

## Design

`docs/brand-design-system.md` is the source of truth for the site-derived
brand — but the shipped dashboard tokens diverged from it (Pass 7 light
redirect, Pass 9/10 palette A2: maroon `#7A1F2B`, paper `#FFFFFF`, cream
dead). The brand doc keeps the site values intact and records the
divergences in a §3.0 table (Pass 43 audit); `docs/DESIGN.md` §20/§22 +
`app/globals.css` are the shipped spec. Roboto / Roboto Slab / Montserrat,
shadcn/Tailwind tokens, §11 polish layer. Installed from §11 and used: `lucide-react` (icons),
`@serwist/next` (PWA), `border-beam` (gold beam on the voice-listening
card only, per the restraint table), `thinking-orbs` (maroon orb while
listening). `boardui` is installed but is a CLI scaffolding tool, not an
importable component library — its board blocks are pulled in with
`npx boardui add` when a block is needed, not as a runtime dependency.
`metal-fx` is installed; its sheen is available for one CTA per screen
when a screen earns it (none uses it yet — restraint wins; verified zero
imports, Pass 47).

## Explicitly NOT done yet

- Vercel deploy (approved live by Westin 2026-11-25 22:41 MST; waiting on his Vercel account being connected, steps above)
- Supabase project (approved live by Westin 2026-11-25 22:41 MST; schema ready — 001 + 002 — project does not exist, create it via the browser dashboard once the account is connected; steps above. The app works local-only until `NEXT_PUBLIC_SUPABASE_URL`
  and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set in Vercel)
- Real feed list / real prices (feed list empty in Settings until Westin supplies it; Add-feed and bulk import are the ways in — see "Plug in the feed list")
- Telegram bot token (Westin creates it in BotFather)
- Pi deployment + live scale (scripts syntax-checked, untested on hardware)
- Voice endpoint on-hardware test (`POST /api/voice` exists in
  `pi/local_api.py`, untested on the Pi; the app is not pointed at it yet)
- HTTPS on the LAN for PWA install + mic on the Pi-served copy
- The v1 Space (slug `feed-store-dashboard`) is untouched — a Next.js app
  cannot be pasted into a Space as one file.
