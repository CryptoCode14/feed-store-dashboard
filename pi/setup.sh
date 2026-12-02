#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root: sudo ./setup.sh"
  exit 1
fi

say() {
  printf '[feedstore] %s\n' "$1"
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# setup.sh lives in pi/, the repo root is its parent.
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

say "Updating apt package index"
apt-get update -qq

say "Installing system packages"
apt-get install -y -qq python3 python3-venv python3-pip git ffmpeg sqlite3 chromium-browser unclutter xserver-xorg x11-xserver-utils || {
  say "chromium-browser not found, trying chromium"
  apt-get install -y -qq python3 python3-venv python3-pip git ffmpeg sqlite3 chromium unclutter xserver-xorg x11-xserver-utils || say "WARNING: failed to install browser package, continuing without it"
}

say "Preparing application directories"
mkdir -p /opt/feedstore

if [ ! -d /opt/feedstore/venv ]; then
  say "Creating Python virtual environment"
  python3 -m venv /opt/feedstore/venv
fi

say "Installing Python packages into venv"
/opt/feedstore/venv/bin/pip install --quiet --upgrade pip
/opt/feedstore/venv/bin/pip install --quiet 'python-telegram-bot==22.8' faster-whisper pyserial

if [ -d "${REPO_DIR}/telegram" ]; then
  say "Copying telegram/ files"
  # Copy the FILES, not the folder: `cp -r telegram /opt/feedstore/telegram`
  # nests a second copy at /opt/feedstore/telegram/telegram on every
  # re-run, and the stale inner copy shadows nothing but confuses the
  # next reader. Explicit files also leave __pycache__ behind.
  mkdir -p /opt/feedstore/telegram
  cp "${REPO_DIR}/telegram/"*.py "${REPO_DIR}/telegram/"*.txt "${REPO_DIR}/telegram/"*.md /opt/feedstore/telegram/
  rm -rf /opt/feedstore/telegram/__pycache__
else
  say "WARNING: ${REPO_DIR}/telegram not found, skipping copy"
fi

say "Copying pi/ python files"
mkdir -p /opt/feedstore/pi
cp "${SCRIPT_DIR}"/*.py /opt/feedstore/pi/ 2>/dev/null || true
cp "${SCRIPT_DIR}/kiosk.sh" /opt/feedstore/pi/ 2>/dev/null || true

ENV_FILE=/etc/feedstore.env
if [ ! -f "$ENV_FILE" ]; then
  say "Creating environment placeholder file"
  cat > "$ENV_FILE" <<'EOF'
TELEGRAM_BOT_TOKEN=
ALLOWED_CHAT_IDS=
FEEDSTORE_DB=/opt/feedstore/feedstore.db
VOICE_ENDPOINT=
VERCEL_URL=
SUPABASE_URL=
SUPABASE_KEY=
EOF
  chmod 600 "$ENV_FILE"
  say "REMINDER: Fill in /etc/feedstore.env with real values before starting services"
else
  say "Environment file already exists, leaving it untouched"
fi

systemctl daemon-reload || true
for svc in feedstore-bot feedstore-scale feedstore-board feedstore-kiosk; do
  SRC="${SCRIPT_DIR}/${svc}.service"
  DST="/etc/systemd/system/${svc}.service"
  if [ -f "$SRC" ]; then
    say "Installing systemd unit ${svc}.service"
    cp "$SRC" "$DST"
    systemctl daemon-reload || true
    systemctl enable "$svc.service" || true
  else
    say "WARNING: ${SRC} not found, skipping"
  fi
done
say "Systemd units enabled but NOT started; fill /etc/feedstore.env first, then start them manually"

say "Configuring NumLock for iKey keypad"
if apt-cache policy numlockx 2>/dev/null | grep -q "Candidate:"; then
  apt-get install -y -qq numlockx || true
  say "numlockx installed — the kiosk script runs 'numlockx on' at login (see pi/kiosk.sh)"
else
  say "WARNING: numlockx not available in apt, turn NumLock on by hand"
fi

UDEV_RULE=/etc/udev/rules.d/99-feedstore-scale.rules
if [ ! -f "$UDEV_RULE" ]; then
  say "Writing FTDI udev rule"
  cat > "$UDEV_RULE" <<'EOF'
SUBSYSTEM=="tty", ATTRS{idVendor}=="0403", SYMLINK+="scale"
EOF
  udevadm control --reload-rules 2>/dev/null || true
else
  say "Udev rule already exists, leaving it untouched"
fi

say "Creating dashboard fallback directory"
mkdir -p /opt/feedstore/board
say "Copy the static dashboard export into /opt/feedstore/board (see docs/plug-and-play.md)"

say "Setup complete"
echo
echo "Still needs doing:"
echo "  1. Fill in real values in /etc/feedstore.env (never commit it)"
echo "  2. Copy the dashboard static export to /opt/feedstore/board"
echo "  3. Set VERCEL_URL if you use the remote dashboard"
echo "  4. Reboot the Pi"
echo
echo "Smoke test: sudo /opt/feedstore/venv/bin/python -c 'import telegram, faster_whisper, serial; print(\"imports ok\")'"