#!/usr/bin/env bash
# TV kiosk: Chromium to the order board.
# Loads the Vercel URL first; if the internet is down, falls back to the
# Pi-served local copy at http://localhost:8000 (feedstore-board.service).
# VERCEL_URL comes from /etc/feedstore.env (via the service unit).
set -u

URL="${VERCEL_URL:-}"
if [ -z "$URL" ]; then
  URL="http://localhost:8000/?role=tv"
else
  URL="${URL%/}/?role=tv"
fi

# NumLock ON for the iKey keypad (Enter = confirm, no # key).
command -v numlockx >/dev/null 2>&1 && numlockx on || true
# Hide the mouse cursor when idle.
command -v unclutter >/dev/null 2>&1 && (unclutter -idle 2 &) || true

# If the Vercel URL is set, check it answers before choosing it.
if [ "${URL}" != "http://localhost:8000/?role=tv" ]; then
  if ! curl -fsS -m 5 -o /dev/null "$URL" 2>/dev/null; then
    echo "[kiosk] Vercel URL did not answer, falling back to local board"
    URL="http://localhost:8000/?role=tv"
  fi
fi

exec chromium-browser --kiosk --noerrdialogs --disable-infobars \
  --disable-session-crashed-bubble --disable-features=Translate \
  --autoplay-policy=no-user-gesture-required "$URL" 2>/dev/null \
  || exec chromium --kiosk --noerrdialogs --disable-infobars \
  --disable-session-crashed-bubble --disable-features=Translate \
  --autoplay-policy=no-user-gesture-required "$URL"
