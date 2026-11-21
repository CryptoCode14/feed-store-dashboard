# Feed Store Dashboard

Order board + scale capture dashboard for West Slope Farm and Ranch Delta
(the feed store in Delta, CO). Built for Westin Kropf.

## What this is

A single-page web app with five views:

- **TV Board** — the back-room screen: TO PULL / FILLING NOW / READY columns
  plus a Completed strip. Delivery orders carry a big DELIVERY tag; a ticket
  sitting 15+ minutes gets a Missed flag.
- **Order Entry** — front-counter order entry: customer name and number, feed
  lines with feed numbers, Delivery toggle, ticket management.
- **Scale Capture** — the weigh lane: customer number + feed number, Tare /
  Full Weight / Net. Each Full Weight automatically becomes the next barrel's
  tare. Undo removes only the last capture.
- **Scheduled** — delivery orders held for Tuesday, with edit / cancel /
  move-to-board.
- **Settings** — Tuesday show time (default 8:00 AM) and the feed list.

Locked words everywhere: Customer number, Feed number, Tare, Full Weight,
Net (= Full Weight minus Last Weight), Capture, Delivery, Scheduled.

## Run the demo

No build step, no backend. Open `index.html` in a browser, or serve the
folder:

```sh
python3 -m http.server
```

then open http://localhost:8000 — the views are hash-linked: `#tv`, `#entry`,
`#capture`, `#scheduled`, `#settings`.

The live demo is the "Feed Store Dashboard" Space in Muse; this repo is the
codebase. Same code in both.

## Mock data

Everything runs on mock data in `index.html` — no Pi, no scale, no Telegram
bot yet. Example baked in from the terminology sheet: Customer 16, tare
210 lb, Feed 7 Full Weight 340 lb → Net 130 lb, Feed 8 Full 485 lb → Net
145 lb, Feed 9 Full 610 lb → Net 125 lb, total feed 400 lb. Feed names
(Cracked Corn, Barley, Layer Pellets, ...) are placeholders — confirm the
real feed list before going live.

## Architecture

- `index.html` — the whole app: inline CSS + JS, system fonts only, no
  external resources, no localStorage (state lives in memory only).
- `docs/design-system.md` — colours, type scale, components, states.

Design system: dark background `#0B0C0E`, amber To Pull, blue Filling,
green Ready, red Delivery, purple Missed. Big numbers, gloved-hand touch
targets (60px minimum), every status paired with a word, never colour-only.

## Not done yet

- No Pi integration, no live scale serial (DF1500), no Telegram bot wiring.
- No real feed list or pricing.
- The design is local-first: on the Pi the same page will be served over
  store WiFi.
