"""Local brain on the Pi: scale serial reader + voice endpoint + capture API.

Runs on the Pi as feedstore-scale.service. Two jobs:
1. Read the scale over serial (FTDI adapter -> /dev/scale, M1 COM2) and
   hold the latest stable weight in memory. The serial protocol is
   UNVERIFIED — the M1's output format has not been confirmed on hardware,
   so the parser below accepts the common patterns (a bare number, or a
   number followed by "lb"/"kg") and logs anything it cannot read. Do not
   build on the exact byte format until the first weigh test passes.
2. Serve a tiny HTTP API on port 8001 (stdlib http.server only, no deps):
   - GET  /api/weight      -> {"weight_lb": <float|null>, "stable": <bool>}
   - POST /api/voice       -> multipart audio file, transcribed on the Pi
     with faster-whisper (lazy import), returns {"transcript": "..."}.
     If whisper/ffmpeg is missing, returns 503 with a plain-words message.
   - POST /api/capture     -> {"customer_number", "feed_number", "action"}
     runs the same parser + net math as the Telegram bot and writes the
     same SQLite tables (see telegram/parser.py). Used by the front tablet
     when the scale is wired to the Pi instead of the tablet.
   - DELETE /api/capture   -> {"customer_number", "feed_number"}
     deletes one capture for a customer and re-chains every remaining net
     from the tare upward (delete Feed 8 -> Feed 9 net becomes
     610-340=270, last_weight stays 610). Any re-capture after a delete
     still passes the #11 gate: full must be above the new last weight.

No Muse in this loop. No weights are invented: if the scale does not
answer, /api/weight reports weight_lb null and the tablet must say so.
"""

import json
import logging
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "telegram"))
try:
    from parser import net_weight, parse_command
except ImportError:  # running from a copy without telegram/ next door
    sys.path.insert(0, "/opt/feedstore/telegram")
    from parser import net_weight, parse_command

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("feedstore_local_api")

SCALE_PORT = os.environ.get("SCALE_PORT", "/dev/scale")
SCALE_BAUD = int(os.environ.get("SCALE_BAUD", "9600"))
DB_PATH = os.environ.get("FEEDSTORE_DB", "/opt/feedstore/feedstore.db")
PORT = int(os.environ.get("LOCAL_API_PORT", "8001"))
BIND_HOST = os.environ.get("FEEDSTORE_BIND_HOST", "0.0.0.0")
KNOWN_FEEDS = (7, 8, 9, 10, 11)

API_TOKEN = os.environ.get("FEEDSTORE_API_TOKEN")
if not API_TOKEN:
    log.warning("no API token set — captures are unauthenticated")

# Latest scale reading, shared between the serial thread and the HTTP API.
_latest = {"weight_lb": None, "stable": False, "updated_at": 0.0}


def parse_scale_line(line: str):
    """Best-effort parse of one scale line. Returns lb float or None.

    Accepts: "340", "340 lb", "340.0", "NET 340 lb", "340 kg" (converted).
    The M1's exact format is unverified — log unparsed lines, never guess.
    """
    text = line.strip().lower()
    if not text:
        return None
    import re

    m = re.search(r"(-?\d+(?:\.\d+)?)\s*(kg|lb|lbs)?", text)
    if not m:
        log.warning("scale line not understood: %r", line.strip())
        return None
    value = float(m.group(1))
    if m.group(2) == "kg":
        value = value * 2.20462
    return value


def scale_reader_loop():
    """Read the serial scale forever. Never crashes the process."""
    try:
        import serial  # pyserial, installed by pi/setup.sh
    except ImportError:
        log.error("pyserial not installed — scale reader disabled")
        return
    while True:
        try:
            with serial.Serial(SCALE_PORT, SCALE_BAUD, timeout=1) as ser:
                log.info("scale serial open on %s @ %d", SCALE_PORT, SCALE_BAUD)
                last_value = None
                stable_count = 0
                while True:
                    raw = ser.readline()
                    if not raw:
                        continue
                    value = parse_scale_line(raw.decode("ascii", errors="ignore"))
                    if value is None:
                        continue
                    if last_value is not None and abs(value - last_value) < 0.5:
                        stable_count += 1
                    else:
                        stable_count = 0
                    last_value = value
                    _latest["weight_lb"] = value
                    # Stable = same reading (±0.5 lb) for 3 reads in a row.
                    _latest["stable"] = stable_count >= 3
                    _latest["updated_at"] = time.time()
        except Exception as exc:  # serial unplugged, wrong port, permissions
            log.warning("scale serial error (%s) — retrying in 5s", exc)
            _latest["weight_lb"] = None
            _latest["stable"] = False
            time.sleep(5)


def transcribe_audio(path: str) -> str:
    """ffmpeg -> 16 kHz mono WAV -> faster-whisper (tiny). Lazy imports."""
    wav = path + ".wav"
    subprocess.run(
        ["ffmpeg", "-y", "-i", path, "-ar", "16000", "-ac", "1", wav],
        check=True, capture_output=True,
    )
    from faster_whisper import WhisperModel

    model = WhisperModel("tiny", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(wav, language="en")
    return " ".join(s.text for s in segments).strip()


def db():
    # The DB dir may not exist yet (fresh Pi, service started before
    # setup, custom FEEDSTORE_DB) — create it so a missing directory is
    # never an unhandled "unable to open database file". If the parent
    # cannot be created, sqlite3.connect raises OperationalError below
    # and the caller answers 500 instead of dropping the connection.
    try:
        Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS captures"
        "(customer_number INTEGER, feed_number INTEGER, full_weight REAL,"
        " net REAL, tare REAL, created_at TEXT,"
        " delivery INTEGER NOT NULL DEFAULT 0)"
    )
    # Same migration as telegram/bot.py init_db: a Pi DB created before
    # the delivery column keeps its old shape, and the named-column
    # INSERT below would fail on it with "no column named delivery".
    # Guarded against a same-instant second migrator (bot + API starting
    # together): a duplicate-column error is swallowed only when the
    # column is now really there.
    cols = [r[1] for r in conn.execute("PRAGMA table_info(captures)")]
    if "delivery" not in cols:
        try:
            conn.execute("ALTER TABLE captures ADD COLUMN delivery INTEGER NOT NULL DEFAULT 0")
        except sqlite3.OperationalError:
            cols = [r[1] for r in conn.execute("PRAGMA table_info(captures)")]
            if "delivery" not in cols:
                raise
    conn.execute(
        "CREATE TABLE IF NOT EXISTS last_weight"
        "(customer_number INTEGER PRIMARY KEY, last_weight REAL)"
    )
    return conn


def _rechain(conn, customer_number: int):
    """Re-chain every remaining capture for a customer from the tare up.

    Nets are recomputed with the same net_weight helper as captures:
    net = full - previous full (tare for the first row). last_weight is
    left as the most recent full weight so the #11 gate still applies to
    any re-capture after a delete.
    """
    rows = conn.execute(
        "SELECT rowid, full_weight, tare FROM captures WHERE customer_number = ? "
        "ORDER BY created_at ASC, rowid ASC",
        (customer_number,),
    ).fetchall()
    if not rows:
        # No captures left: drop the stale base weight. Otherwise the
        # next full for this customer fails the #11 gate on a dead number
        # (last full of a deleted chain) and nothing tells the worker to
        # re-tare — the honest answer is "Save the tare first".
        conn.execute(
            "DELETE FROM last_weight WHERE customer_number = ?",
            (customer_number,),
        )
        return
    # The tare is the "previous weight" recorded on the earliest remaining
    # capture (the true tare when the first capture is intact; the previous
    # full weight when it was deleted - either way the nets below are the
    # differences of consecutive full weights, which is what re-chaining is).
    # NOTE: last_weight holds the LAST full weight (610 after Customer 16),
    # not the tare - reading the tare from there gives negative nets.
    prev = rows[0][2]
    for rowid, full, _old_tare in rows:
        net = net_weight(full, prev)
        conn.execute(
            "UPDATE captures SET net = ?, tare = ? WHERE rowid = ?",
            (net, prev, rowid),
        )
        prev = full
    conn.execute(
        "INSERT OR REPLACE INTO last_weight VALUES (?, ?)",
        (customer_number, prev),
    )


def _check_write_auth(handler) -> bool:
    """Return True if the write request is authorised, else send 401."""
    if API_TOKEN is None:
        return True
    token = handler.headers.get("X-Feedstore-Token")
    if token != API_TOKEN:
        handler._json(401, {"error": "Missing or invalid X-Feedstore-Token header"})
        return False
    return True


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, payload):
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # keep the log readable
        log.info("%s %s", self.address_string(), args[0] % args[1:] if len(args) > 1 else args[0])

    def do_GET(self):
        if self.path == "/api/weight":
            stale = time.time() - _latest["updated_at"] > 10
            self._json(200, {
                "weight_lb": None if stale else _latest["weight_lb"],
                "stable": False if stale else _latest["stable"],
            })
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if self.path == "/api/voice":
            if not _check_write_auth(self):
                return
            raw = self.rfile.read(length)
            ctype = self.headers.get("Content-Type") or ""
            if "multipart/form-data" not in ctype:
                self._json(400, {"error": "send the clip as multipart audio"})
                return
            # Minimal multipart extraction: take the bytes after the blank
            # line following the part headers. Good enough for one audio part.
            tmp = None
            try:
                _, body = raw.split(b"\r\n\r\n", 1)
                audio = body.rsplit(b"\r\n--", 1)[0]
            except ValueError:
                self._json(400, {"error": "could not read the audio clip"})
                return
            try:
                with tempfile.NamedTemporaryFile(suffix=".ogg", delete=False) as f:
                    f.write(audio)
                    tmp = f.name
                transcript = transcribe_audio(tmp)
            except FileNotFoundError:
                self._json(503, {"error": "Voice service is not set up on this Pi yet (ffmpeg or faster-whisper missing). Type the order instead."})
                return
            except Exception as exc:
                log.warning("voice transcribe failed: %s", exc)
                self._json(503, {"error": "Voice service did not answer. Type the order instead."})
                return
            finally:
                # tmp is None when the temp file itself could not be made;
                # without the guard the finally raised NameError and the
                # tablet got a dropped connection instead of a 503.
                if tmp:
                    for p in (tmp, tmp + ".wav"):
                        try:
                            os.unlink(p)
                        except Exception:
                            pass
            self._json(200, {"transcript": transcript})
            return
        if self.path == "/api/capture":
            if not _check_write_auth(self):
                return
            try:
                payload = json.loads(self.rfile.read(length) or b"{}")
            except json.JSONDecodeError:
                self._json(400, {"error": "bad JSON"})
                return
            # A JSON list/string/number parses fine but has no .get — it
            # used to raise AttributeError out of the handler and drop the
            # tablet's connection with no answer at all.
            if not isinstance(payload, dict):
                self._json(400, {"error": "send a JSON object"})
                return
            raw_text = payload.get("text", "")
            if not isinstance(raw_text, str):
                self._json(400, {"error": "send text as a string"})
                return
            parsed = parse_command(raw_text)
            # Ambiguous FIRST, before the one-short-question path — the
            # Telegram bot (run_parse_flow step 2) and the front
            # (VoiceEntry handleTranscript) both ask "sixteen or sixty?"
            # before any missing-slot question. The question used to win
            # here, so "customer sixteen" (ambiguous + no action) came
            # back "Tare or full weight?" and the ambiguity could never
            # be resolved through this API: the next POST carries a fresh
            # one-shot command, the ambiguous word is gone, and answering
            # the slot question loops forever ("sixteen" -> "Tare or
            # full weight?" again). Ask the ambiguity first and the
            # worker's next POST resolves it like everywhere else.
            if parsed["ambiguous"]:
                self._json(200, {"question": parsed["ambiguous"]})
                return
            if parsed["question"]:
                self._json(200, {"question": parsed["question"]})
                return
            cust = parsed["customer_number"]
            feed = parsed["feed_number"]
            if feed is not None and feed not in KNOWN_FEEDS:
                self._json(200, {"error": f"Feed {feed} is not on the list. Check the number and try again?"})
                return
            weight = _latest["weight_lb"]
            if weight is None:
                self._json(200, {"error": "Scale didn't answer. Check the cable, then try again."})
                return
            if not _latest["stable"]:
                self._json(200, {"error": "The scale is not steady - wait for a steady reading and try again."})
                return
            try:
                conn = db()
            except sqlite3.Error as exc:
                # Never drop the connection on a DB failure — answer 500
                # in plain words so the tablet can say so.
                log.warning("capture db unavailable: %s", exc)
                self._json(500, {"error": "Could not save the capture — the Pi database is not available. Check the Pi, then try again."})
                return
            try:
                if parsed["action"] == "tare":
                    conn.execute(
                        "INSERT OR REPLACE INTO last_weight VALUES (?, ?)", (cust, weight)
                    )
                    conn.commit()
                    feed_text = f" Next feed {feed} ready." if feed is not None else ""
                    self._json(200, {"reply": f"Tare saved for Customer {cust} — {weight:g} lb.{feed_text}"})
                    return
                row = conn.execute(
                    "SELECT last_weight FROM last_weight WHERE customer_number = ?", (cust,)
                ).fetchone()
                if not row:
                    self._json(200, {"error": "Save the tare first — put the empty pallet on the scale."})
                    return
                last = row[0]
                if weight <= last:
                    self._json(200, {"error": "That weight is not above the last weight - check the scale and try again"})
                    return
                net = net_weight(weight, last)
                # Delivery is read from this one-shot command's own parse
                # (same rule as the bot: a delivery word on an earlier
                # tare POST does not carry over, each POST stands alone).
                delivery = 1 if parsed["delivery"] else 0
                conn.execute(
                    "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at, delivery) "
                    "VALUES (?, ?, ?, ?, ?, datetime('now'), ?)",
                    (cust, feed, weight, net, last, delivery),
                )
                conn.execute(
                    "INSERT OR REPLACE INTO last_weight VALUES (?, ?)", (cust, weight)
                )
                conn.commit()
                if delivery:
                    self._json(200, {
                        "reply": f"Customer {cust}, Feed {feed} — Full Weight {weight:g} lb, Tare {last:g} lb, Net {net:g} lb. For delivery — load it on the trailer.",
                        "net_lb": net,
                    })
                    return
                self._json(200, {
                    "reply": f"Customer {cust}, Feed {feed} — Full Weight {weight:g} lb, Tare {last:g} lb, Net {net:g} lb. You can move.",
                    "net_lb": net,
                })
            except sqlite3.Error as exc:
                log.warning("capture db write failed: %s", exc)
                self._json(500, {"error": "Could not save the capture — the Pi database is not available. Check the Pi, then try again."})
            finally:
                conn.close()
            return
        self._json(404, {"error": "not found"})

    def do_DELETE(self):
        if self.path != "/api/capture":
            self._json(404, {"error": "not found"})
            return
        if not _check_write_auth(self):
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            self._json(400, {"error": "bad JSON"})
            return
        if not isinstance(payload, dict):
            self._json(400, {"error": "send a JSON object"})
            return
        cust = payload.get("customer_number")
        feed = payload.get("feed_number")
        if cust is None or feed is None:
            self._json(400, {"error": "send customer_number and feed_number"})
            return
        try:
            conn = db()
        except sqlite3.Error as exc:
            log.warning("delete db unavailable: %s", exc)
            self._json(500, {"error": "Could not delete the capture — the Pi database is not available. Check the Pi, then try again."})
            return
        try:
            row = conn.execute(
                "SELECT rowid FROM captures WHERE customer_number = ? AND feed_number = ? "
                "ORDER BY created_at DESC, rowid DESC LIMIT 1",
                (cust, feed),
            ).fetchone()
            if not row:
                self._json(200, {"error": f"No capture for Customer {cust}, Feed {feed} to delete."})
                return
            conn.execute("DELETE FROM captures WHERE rowid = ?", (row[0],))
            _rechain(conn, cust)
            conn.commit()
            remaining = conn.execute(
                "SELECT COUNT(*) FROM captures WHERE customer_number = ?", (cust,)
            ).fetchone()[0]
            total = conn.execute(
                "SELECT COALESCE(SUM(net), 0) FROM captures WHERE customer_number = ?",
                (cust,),
            ).fetchone()[0]
            self._json(200, {
                "reply": f"Deleted Customer {cust}, Feed {feed}. Remaining nets re-chained from the tare.",
                "remaining": remaining,
                "total_net_lb": total,
            })
        except sqlite3.Error as exc:
            log.warning("delete db write failed: %s", exc)
            self._json(500, {"error": "Could not delete the capture — the Pi database is not available. Check the Pi, then try again."})
        finally:
            conn.close()
        return


def main():
    threading.Thread(target=scale_reader_loop, daemon=True).start()
    # FEEDSTORE_BIND_HOST defaults to 0.0.0.0 for LAN access; the shared
    # token (FEEDSTORE_API_TOKEN) is the real access control on writes.
    server = ThreadingHTTPServer((BIND_HOST, PORT), Handler)
    log.info("feedstore local API on %s:%d (scale %s)", BIND_HOST, PORT, SCALE_PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
