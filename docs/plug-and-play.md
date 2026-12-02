# Plug-and-play checklist — Pi arrival day

West Slope Farm & Ranch Delta. Goal: Pi arrives → plug in cables → run one
setup script → board on the TV, capture working at the post.

**Status: untested on real hardware.** Every script here is syntax-checked
(`bash -n`, `python -m py_compile`) and the local API was smoke-tested on a
VM with no scale attached, but no Pi, scale, keypad, button, or buzzer was
in hand. Treat the steps below as the plan to verify on site, not a proven
install.

## 1. What plugs where

| Thing | Plugs into | Notes |
|---|---|---|
| Raspberry Pi 5 (8 GB), in the Hammond box | Inside wall, directly behind the M1 | Power from the power strip |
| FTDI adapter + StarTech DB9 cable | Pi USB → M1 COM2 | Scale serial. udev rule gives it the stable name `/dev/scale` |
| iKey IK-18-USB keypad | Pi USB | Enter = confirm (no # key). **NumLock must be ON** — the kiosk script runs `numlockx on` at login |
| Syston sprinkler wire | Pi GPIO → out to the post | Comepi button + PUI buzzer (see below) |
| Comepi SB114-031-G button (green, no light) | Sprinkler wire, in its own little box at the post | The big capture button |
| PUI Audio LAI-3330 buzzer | Sprinkler wire, threaded barrel through a 28 mm hole in the wooden box | Orange = positive, yellow = sound wire. Light wires taped off — no lights |
| Vszerda 75 ft HDMI | Pi → TV in the back room | TV shows the board |
| Power strip | Wall | Pi supply + 12 V buzzer adapter |

## 2. Config — all from env/config, never hardcoded

`/etc/feedstore.env` (created by setup.sh with blanks, chmod 600):

```bash
TELEGRAM_BOT_TOKEN=     # BotFather token — does not exist yet, Westin creates it
ALLOWED_CHAT_IDS=       # staff chat/user ids, comma-separated
FEEDSTORE_DB=/opt/feedstore/feedstore.db
VOICE_ENDPOINT=         # Pi Whisper endpoint, http://<pi-ip>:8001 (local_api.py)
VERCEL_URL=             # Vercel deploy URL — empty until the deploy exists
SUPABASE_URL=           # empty until the Supabase project exists
SUPABASE_KEY=           # empty until the Supabase project exists
```

## 3. Install (one go, on the Pi)

```bash
# Copy this repo to the Pi first (USB stick or git clone), then:
cd feed-store-dashboard
sudo bash pi/setup.sh
# Fill in /etc/feedstore.env (token at minimum), then:
sudo systemctl start feedstore-bot feedstore-scale feedstore-board feedstore-kiosk
sudo reboot
```

setup.sh is idempotent — safe to run twice. It installs system packages,
the Python venv (python-telegram-bot 22.8, faster-whisper, pyserial),
copies telegram/ and pi/ to /opt/feedstore, writes the FTDI udev rule,
creates /opt/feedstore/board, and enables (but does not start) the four
systemd units.

## 4. Local fallback design (decided)

**The Pi serves the static export of this Next.js app** (`npm run build`
produces `out/`, copied to `/opt/feedstore/board`, served by
`feedstore-board.service` on port 8000). The TV kiosk loads the Vercel URL
first and falls back to `http://localhost:8000/?role=tv` if the internet
is down. The v1 single-file board is NOT the fallback — v2 is a full redo
and the v1 file stays untouched as the v1 demo.

Why the static export and not the v1 file: one codebase, one board, and the
export already contains all three roles (the `?role=` param picks the TV
view). The tradeoff: the fallback copy is only as fresh as the last export
copied to the Pi — re-copy it after every app update.

## 5. Smoke test (after plugging in, in order)

1. **Pi boots, services up:** `systemctl status feedstore-bot feedstore-scale feedstore-board feedstore-kiosk` — all active.
2. **Board on the TV:** the TV shows the dark board with one TO PULL
   list plus a Done strip. No Filling Now. If the internet is down it must still show the
   local copy — never a blank screen.
3. **Capture test — Customer 16 example** (the terminology-sheet example):
   - Empty pallet on the scale. Telegram to the bot: `16 7 tare` → reply
     "Tare saved for Customer 16 — 210 lb." (or the real tare weight).
   - Fill barrel 1 (Feed 7), `16 7 capture` → "Full Weight 340 lb, Net 130 lb"
     with the real weights (example numbers assume tare 210 / full 340).
   - Barrel 2 (Feed 8), `16 8 capture` → Net 145 (485 − 340).
   - Barrel 3 (Feed 9), `16 9 capture` → Net 125 (610 − 485).
   - Total feed 400 lb. **Do not move the pallet until the reply + the
     beep at the post.**
4. **Telegram reply + beep at the post:** every capture gets a bot reply
   AND a beep from the PUI buzzer. No reply + no beep = do not move the pallet.
5. **Keypad at the post:** punch 16, Enter, 7, Enter, big button → same
   capture as the Telegram text. NumLock must be on.
6. **Front tablet:** open the board URL with `?role=front`, take a test
   order, weigh it, mark it done from the phone remote (`?role=phone`),
   then un-complete it from the Completed list.
7. **Voice note:** send the bot a voice note, "Customer 16, feed 7, full
   weight" → same reply as text (needs faster-whisper model downloaded,
   first note takes a few seconds).

## 6. Known unverified items (verify on site)

- M1 serial output format (the parser accepts bare numbers / "lb" / "kg";
  the exact M1 bytes are unconfirmed until the first weigh test).
- FTDI adapter shows up as `/dev/scale` (udev rule targets FTDI vendor 0403).
- Vszerda 75 ft HDMI holds a signal at that length (unconfirmed claim).
- Voice on the real front tablet in installed-PWA mode (MediaRecorder →
  Pi Whisper is the path; Web Speech is NOT relied on).
- HTTPS on the LAN: service worker, PWA install, and mic access need a
  secure context. Vercel hosting solves this for the primary path; the
  Pi-served copy over plain `http://` LAN will not install as a PWA or
  access the mic until TLS on the LAN is solved (local CA / mkcert, or
  Tailscale-style HTTPS). Verify on the real devices before promising it.
- faster-whisper speed on the real Pi 5 (expect ~2–3 s for a 10 s clip
  with the tiny model; the base model is the fallback if accuracy needs it).
