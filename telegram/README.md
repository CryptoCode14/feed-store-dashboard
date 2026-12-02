# Telegram capture bot — Pi-direct, long polling, no Muse in the loop

Runs on the Pi as `feedstore-bot.service`. One poller, one token.

## What it does

- Text commands: `16 7 capture`, `16 7 tare`, `Customer 16, feed 7, full weight`
- Voice notes: downloads the note, transcribes on the Pi with faster-whisper
  (lazy import — the bot starts fine without it), then runs the same parser.
- Board summary: `/board` lists today's captures from the local SQLite DB.
- `/done <customer>` logs a done mark (the board update needs the Supabase
  sync, which is not connected yet — the bot says so honestly).
- If it does not understand, it asks one short question: "Which customer?",
  "Which feed?", "Tare or full weight?" It never guesses and never captures
  a wrong weight.

## Test mode

Practice the Pi scale flow without the scale:

- `/test` adds fixed test captures for customers 901, 902, and 903, then
  `/board` shows them marked TEST. `/testclear` removes only those test
  rows. Both commands answer only in staff chats (same allowed-chat gate
  as `/board`). Running `/test` twice does not duplicate anything, it
  refreshes the same three test captures.
- Fixed test weights (tare 100 lb for each, nets are full minus tare):
  901 Feed 7, full 230 lb, net 130 lb. 902 Feed 7, full 180 lb, net 80 lb,
  marked delivery. 903 Feed 8, full 250 lb, net 150 lb. These are fixed
  values written in the code, not scale readings. `/test` never reads the
  scale.
- Honest limit: Telegram test captures live in the Pi SQLite DB only.
  They show in `/board`, NOT on the TV board, until the Supabase sync is
  connected (it is not yet; the Supabase project is still blocked on
  the store owner's scoped PAT). The web Test mode (Settings, Load test orders) is
  what puts test orders on the TV. Do not expect Telegram test orders to
  appear on TV.

## Setup (on the Pi — done by pi/setup.sh)

```bash
sudo /opt/feedstore/venv/bin/pip install -r telegram/requirements.txt
```

Fill in `/etc/feedstore.env` (never commit it):

```bash
TELEGRAM_BOT_TOKEN=123456:ABC...        # from BotFather — does not exist yet
ALLOWED_CHAT_IDS=<your-telegram-chat-id>  # staff chat/user ids, comma-separated
                                       # unset or empty = the bot answers nobody
FEEDSTORE_DB=/opt/feedstore/feedstore.db
```

Then `sudo systemctl start feedstore-bot` (setup.sh enables it but does not
start it until the token is set).

## Rules that matter

- **Long polling only** (`run_polling`). The Pi is behind NAT with no public
  IP, domain, or cert — a webhook cannot work here. The bot deletes any stale
  webhook on startup so a leftover webhook cannot cause 409 conflicts.
- **One instance.** Two pollers on one token return 409. The systemd unit
  has `Restart=always`; do not start a second copy by hand.
- **Token from env only.** Never in code, never in chat.
- **Scale weight is never invented.** `read_scale()` reads the
  `SIMULATED_WEIGHT` env var for bench testing, otherwise it raises and the
  bot replies "Scale didn't answer. Check the cable, then try again." The
  Pi serial reader replaces this function (see pi/local_api.py).
- **Parser parity.** `telegram/parser.py` mirrors `lib/voice.ts` exactly —
  same words, same questions, same net math (Net = Full Weight − Last Weight).
  Change one, change both, and re-run the parser tests in the repo README.

## Test on this machine (no token, no scale)

```bash
python3 -m py_compile bot.py parser.py
python3 -c "from parser import parse_command; print(parse_command('16 7 capture'))"
```

## Not done yet

- The store's own bot token does not exist yet — the store owner creates it in
  BotFather and puts it in `/etc/feedstore.env`.
- faster-whisper model download happens on first voice note (needs internet
  once, ~75 MB for the tiny model).
- The `/done` board update waits on the Supabase sync.
