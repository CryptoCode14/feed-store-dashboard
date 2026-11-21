# West Slope Farm & Ranch Delta — Order Board + Scale Capture (v2)

KDS-style order board + barrel-scale weight capture for the family feed
store in Delta, CO. **v2 is a full redo of v1 as a Next.js app** — no
single-file build, no top tabs. Three device roles, one codebase.

## The stack

- **Next.js 15 App Router + React 19**, TypeScript, Tailwind v4
- **Hosted on Vercel eventually — NOT deployed.** No Vercel account is
  connected; do not expect a live URL yet.
- **Supabase as sync/backend — NO project exists yet.** `lib/data.ts`
  serves mock data today and is the seam: swap it for Supabase queries
  when the project exists. Schema in `supabase/migrations/001_init.sql`.
- **Pi stays the local brain** (scale serial, button, keypad, Telegram bot,
  local SQLite, local API) and pushes out to Supabase. TV kiosk loads the
  Vercel URL; if the internet dies it falls back to the Pi-served static
  export (`out/` → `/opt/feedstore/board`).
- **PWA via Serwist** (`app/sw.ts`): manifest, icons, service worker,
  offline fallback page. A real install needs the app served over HTTPS
  (Vercel) or TLS on the LAN — plain `http://` LAN will not install as a
  PWA or access the mic.

## Three device roles

Set in Settings, persisted, or via `?role=` in the URL (kiosk links and
screenshots use this). TV and Front are completely different interfaces.

| Role | URL | What it is |
|---|---|---|
| TV board | `?role=tv` | Dark board, 1920×1080. TO PULL / FILLING NOW / READY columns + Completed strip (last ~10 DONE, for recall). DELIVERY = full-width gold band + stripe. Missed flags on 15+ min tickets. New-order flash (2 pulses) until acknowledged from the front tablet or phone. Nothing to tap. |
| Front tablet | `?role=front` | The whole operation, ~1180×820. Order entry, scale capture lane, scheduled deliveries, settings. Big buttons (56–72 px), plain words, one primary action per screen, every action undoable, errors ask one short question and never wipe input. |
| Phone remote | `?role=phone` | ~390×844 remote control for the board: incoming at a glance, mark done, un-complete, completed list. |

## Voice entry (Front mode)

Tap, talk, check the filled-in order, send. Per the research verdict,
**Web Speech API is NOT the primary path on iOS** (fails silently in an
installed PWA). The real path is MediaRecorder → POST the clip to the Pi
Whisper endpoint (`lib/voice.ts`, `NEXT_PUBLIC_VOICE_ENDPOINT`) → the
deterministic parser. **That endpoint does not exist in this round**, so
the voice path is an honest stub ("voice service not connected yet") and
the **typed fallback works end to end** with the same parser — try
`customer 16 feed 7`, `16 7 capture`, or `it's a delivery`. The Telegram
bot uses the same parser (`telegram/parser.py`).

## Capture math (terminology sheet — locked)

Net = Full Weight − Last Weight. Last Weight is the tare for the first
barrel, then the last Full Weight. Customer 16 example: tare 210 → Feed 7
Full 340, Net 130 → Feed 8 Full 485, Net 145 → Feed 9 Full 610, Net 125.
Total feed 400 lb.

## Mock data (placeholders — flag as such)

Customer 16 exactly per the terminology sheet; Customers 17 (A. Garcia,
DELIVERY, 22 min, Missed), 18 (R. Thompson), 19 (S. Patel, Ready, 260 lb),
completed 14/15, scheduled Customer 20 (M. Johnson, Tuesday delivery).
Feed names are placeholders (7 Cracked Corn, 8 Barley, 9 Layer Pellets,
10 Sweet Feed, 11 Alfalfa Pellets). **No real price list exists yet** —
prices are placeholders, editable in Settings.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000 — add ?role=tv|front|phone
npm run build   # static export in out/ — this is the Pi fallback copy
npm start       # serves the production build
```

## Test it (no live hardware)

```bash
npm run build                                  # must pass
npx tsc --noEmit                               # type check
python3 -m py_compile telegram/*.py pi/*.py    # telegram + pi scripts
bash -n pi/setup.sh pi/kiosk.sh               # shell scripts
python3 pi/local_api.py                        # smoke-test the local API
```

Parser tests (web + Telegram share the rules):

```bash
python3 -c "import sys; sys.path.insert(0, 'telegram'); from parser import parse_command; print(parse_command('16 7 capture'))"
```

## Repo layout

```
app/                  Next.js App Router (layout, page, sw.ts, globals.css)
components/           TvBoard, FrontApp, VoiceEntry, PhoneRemote, SettingsPanel
lib/                  data.ts (mock store + Supabase seam), voice.ts (parser + voice stub), store.tsx
public/               manifest.webmanifest, icons, offline.html
supabase/migrations/  001_init.sql (backend-ready, not backend-live)
telegram/             Pi-direct bot (long polling, PTB 22.8), parser.py, README
pi/                   setup.sh, systemd units, kiosk.sh, local_api.py
docs/                 brand-design-system.md, plug-and-play.md
```

## Design

`docs/brand-design-system.md` is the source of truth: real
westslopedeltaelevator.com brand — maroon #862835, cream paper #FAF7F2,
Roboto / Roboto Slab / Montserrat, shadcn/Tailwind tokens, §11 polish
layer. Installed from §11 and used: `lucide-react` (icons),
`@serwist/next` (PWA), `border-beam` (gold beam on the voice-listening
card only, per the restraint table), `thinking-orbs` (maroon orb while
listening). `boardui` is installed but is a CLI scaffolding tool, not an
importable component library — its board blocks are pulled in with
`npx boardui add` when a block is needed, not as a runtime dependency.
`metal-fx` is installed; its sheen is available for one CTA per screen
when a screen earns it (none uses it yet — restraint wins).

## Explicitly NOT done yet

- Vercel deploy (needs his Vercel account connected)
- Supabase project (schema ready, project does not exist)
- Real feed list / real prices (placeholders in Settings)
- Telegram bot token (Westin creates it in BotFather)
- Pi deployment + live scale (scripts syntax-checked, untested on hardware)
- HTTPS on the LAN for PWA install + mic on the Pi-served copy
- The v1 Space (slug `feed-store-dashboard`) is untouched — a Next.js app
  cannot be pasted into a Space as one file.
