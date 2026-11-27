import asyncio
import logging
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.ext import (
    Application,
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

# This bot reads a USB/can bus scale on the Raspberry Pi at West Slope Farm & Ranch Delta, Delta, CO.
# There is no Muse and no AI in the capture loop. Weights come strictly from read_scale().

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("feedstore_bot")

KNOWN_FEEDS = (7, 8, 9, 10, 11)

# Test mode (§114): fixed test customers and fixed test weights.
# These are explicit constants, not scale readings. /test never calls
# read_scale(). Test captures live in the Pi SQLite DB only. They show
# in /board, NOT on the TV board, until the Supabase sync is connected
# (it is not yet). The web Test mode (Settings, Load test orders) is
# what puts test orders on the TV.
TEST_CUSTOMERS = (901, 902, 903)
# (customer, feed, tare lb, full lb, delivery). Net is full minus tare.
TEST_CAPTURES = (
    (901, 7, 100, 230, 0),  # net 130
    (902, 7, 100, 180, 1),  # net 80, delivery
    (903, 8, 100, 250, 0),  # net 150
)


def read_scale() -> float:
    """Read live scale weight. Replace this function with the Pi serial reader.

    In this round there is no live scale. The SIMULATED_WEIGHT env var may be
    set for bench testing; otherwise this raises so the bot never invents a weight.
    """
    simulated = os.getenv("SIMULATED_WEIGHT")
    if simulated is not None:
        try:
            return float(simulated)
        except ValueError:
            raise RuntimeError("SIMULATED_WEIGHT is not a number")
    raise RuntimeError("Scale not connected")


def get_db_path() -> str:
    return os.getenv("FEEDSTORE_DB", "feedstore.db")


def get_allowed_chat_ids() -> set[int]:
    """Staff chat ids from ALLOWED_CHAT_IDS. Fail closed: unset or empty
    means the bot answers nobody, not everybody. An open-by-default bot
    that writes capture data is a hole; the setup.sh template already
    ships ALLOWED_CHAT_IDS= (empty), so this only changes the case where
    the key is missing entirely."""
    raw = os.getenv("ALLOWED_CHAT_IDS")
    if raw is None:
        log.warning(
            "ALLOWED_CHAT_IDS is not set; the bot answers nobody until "
            "staff chat ids are set."
        )
        return set()
    ids: set[int] = set()
    for piece in raw.split(","):
        piece = piece.strip()
        if not piece:
            continue
        try:
            ids.add(int(piece))
        except ValueError:
            log.warning("ALLOWED_CHAT_IDS: ignoring non-number %r", piece)
    return ids


def init_db(db_path: str) -> None:
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS captures (
                customer_number INTEGER,
                feed_number INTEGER,
                full_weight REAL,
                net REAL,
                tare REAL,
                created_at TEXT,
                delivery INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        # A Pi DB created before the delivery column existed keeps its
        # old shape (CREATE TABLE IF NOT EXISTS never alters it), so
        # migrate it: without this the named-column INSERT below fails
        # with "no column named delivery" on a live Pi, not in tests.
        # The ALTER is guarded against a same-instant second migrator
        # (bot + Pi API starting together on one Pi): if the column
        # appears between the PRAGMA check and the ALTER, the duplicate
        # error is swallowed only when the column is now really there.
        cols = [r[1] for r in conn.execute("PRAGMA table_info(captures)")]
        if "delivery" not in cols:
            try:
                conn.execute("ALTER TABLE captures ADD COLUMN delivery INTEGER NOT NULL DEFAULT 0")
            except sqlite3.OperationalError:
                cols = [r[1] for r in conn.execute("PRAGMA table_info(captures)")]
                if "delivery" not in cols:
                    raise
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS last_weight (
                customer_number INTEGER PRIMARY KEY,
                last_weight REAL
            )
            """
        )
        conn.commit()


def allowed(chat_id: int, allowed_ids: set[int] | None) -> bool:
    if allowed_ids is None:
        return True
    return chat_id in allowed_ids


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    await update.message.reply_text(
        "Welcome to West Slope Farm & Ranch Delta scale bot. "
        "Use /help for commands."
    )


async def help_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    await update.message.reply_text(
        "Commands:\n"
        "/start - welcome\n"
        "/help - this list\n"
        "/board - today's captures\n"
        "/test - add test captures for customers 901-903\n"
        "/testclear - clear test captures for customers 901-903\n"
        "/capture - usage hint\n"
        "/cancel - drop the order in progress\n"
        "/done <customer> - mark an order done\n"
        "Or type: 16 7 capture / 16 7 tare / 16 7 full"
    )


async def board(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    db_path = get_db_path()
    today = datetime.now().date().isoformat()
    # The DB read happens before any reply: a dead DB path used to raise
    # out of the handler with no reply at all, the same class as the
    # Pass 62 handle_voice defect (§77.1.2) and the handle_text one
    # below (§78.1.1). Answer in plain words instead.
    try:
        with sqlite3.connect(db_path) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                "SELECT customer_number, feed_number, net, delivery FROM captures "
                "WHERE date(created_at) = ? ORDER BY rowid",
                (today,),
            ).fetchall()
    except Exception:
        log.exception("Failed to read today's captures for /board")
        await update.message.reply_text(
            "Something went wrong reading today's captures. Try again in a bit."
        )
        return
    if not rows:
        await update.message.reply_text(
            "No captures recorded today yet. Open the board on the TV for the live queue."
        )
        return
    parts: list[str] = []
    total = 0.0
    for row in rows:
        line = (
            f"Customer {row['customer_number']} — Feed {row['feed_number']} Net {row['net']} lb"
        )
        if row["customer_number"] in TEST_CUSTOMERS:
            line = "TEST " + line
        if row["delivery"]:
            line += " — DELIVERY"
        parts.append(line)
        total += float(row["net"])
    summary = ", ".join(parts) + f". Total feed {total:g} lb."
    await update.message.reply_text(
        f"Today's captures: {summary} Open the board on the TV for the live queue."
    )


async def test_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    # Fixed test values from TEST_CAPTURES only. No scale read happens
    # here: read_scale() is never called, so no live weight is invented.
    # Delete-then-insert for 901-903 makes a second /test a refresh,
    # not a duplicate.
    try:
        with sqlite3.connect(get_db_path()) as conn:
            created_at = datetime.now().isoformat()
            for customer, feed, tare, full_weight, delivery in TEST_CAPTURES:
                conn.execute(
                    "DELETE FROM captures WHERE customer_number = ? AND feed_number = ?",
                    (customer, feed),
                )
                conn.execute(
                    "DELETE FROM last_weight WHERE customer_number = ?",
                    (customer,),
                )
                conn.execute(
                    "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at, delivery) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (customer, feed, full_weight, full_weight - tare, tare, created_at, delivery),
                )
                conn.execute(
                    "INSERT OR REPLACE INTO last_weight (customer_number, last_weight) VALUES (?, ?)",
                    (customer, full_weight),
                )
            conn.commit()
    except Exception:
        log.exception("Failed to save test captures")
        await update.message.reply_text(
            "Something went wrong saving the test captures. Try again in a bit."
        )
        return
    parts: list[str] = []
    for customer, feed, tare, full_weight, delivery in TEST_CAPTURES:
        piece = f"{customer} Feed {feed}"
        if delivery:
            piece += " (delivery)"
        piece += f" net {full_weight - tare:g} lb"
        parts.append(piece)
    await update.message.reply_text(
        "TEST captures added: " + ", ".join(parts) + ". "
        "These are test values, not scale readings."
    )


async def testclear_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    # Only test customers 901-903. Real captures are never touched.
    try:
        with sqlite3.connect(get_db_path()) as conn:
            placeholders = ",".join("?" for _ in TEST_CUSTOMERS)
            cur = conn.execute(
                f"DELETE FROM captures WHERE customer_number IN ({placeholders})",
                TEST_CUSTOMERS,
            )
            cleared = cur.rowcount
            conn.execute(
                f"DELETE FROM last_weight WHERE customer_number IN ({placeholders})",
                TEST_CUSTOMERS,
            )
            conn.commit()
    except Exception:
        log.exception("Failed to clear test captures")
        await update.message.reply_text(
            "Something went wrong clearing the test captures. Try again in a bit."
        )
        return
    if cleared:
        await update.message.reply_text(f"Cleared {cleared} test captures.")
    else:
        await update.message.reply_text("No test captures to clear.")


async def capture_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    await update.message.reply_text(
        "Send it like this: 16 7 capture — or 16 7 tare for the empty pallet."
    )


async def done_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    args = context.args or []
    if not args:
        await update.message.reply_text("Usage: /done <customer>")
        return
    try:
        customer = int(args[0])
    except ValueError:
        await update.message.reply_text("Usage: /done <customer>")
        return
    log.info("Marked Customer %d done on the Pi log.", customer)
    await update.message.reply_text(
        f"Marked Customer {customer} done on the Pi log. "
        "The board update needs the Supabase sync, which is not connected yet."
    )


async def cancel_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    had_pending = "pending" in context.user_data or "awaiting" in context.user_data
    context.user_data.pop("pending", None)
    context.user_data.pop("awaiting", None)
    await update.message.reply_text(
        "Cancelled — nothing saved. Send a new order when you're ready."
        if had_pending
        else "Nothing to cancel — no order in progress."
    )


async def handle_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    text = update.message.text or ""
    # A failure inside the flow (a dead DB path, a scale read that blows
    # up outside its own guard) must still answer in plain words instead
    # of raising out of the handler with no reply — the same class as
    # the Pass 62 handle_voice defect (§77.1.2, §78.1.1). The first
    # sentence reuses the voice failure voice; the remedy differs on
    # purpose: the clerk already typed this order, so "type it instead"
    # would be nonsense — the honest remedy is to send it again.
    try:
        await run_parse_flow(update, context, text)
    except Exception:
        log.exception("run_parse_flow failed for typed text")
        await update.message.reply_text(
            "Something went wrong saving that order. Try sending it again."
        )


async def handle_pellets_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """A tap on the pellets question's buttons (Pass 95, §109).

    The tap IS the typed answer "9" / "11": it is routed through the
    same run_parse_flow the typed path uses, so the choice logic
    (_pellets_choice), the action question, and the tare/capture
    completion are shared, not duplicated. The shim is a stand-in
    update: a callback update carries no update.message, only
    update.callback_query.message, and run_parse_flow replies via
    update.message.reply_text — the adapter points .message at the
    question message, so every reply lands as a new message in the
    same chat. The real update is never mutated (the GLM sketch's
    `update.message = query.message` assignment was not used: it
    mutates a library object and crashes when the message is gone).

    Stale taps — a tap arriving after the pending parse moved on,
    was cancelled, or already completed (double-tap), or a digit
    outside the candidates — never complete the wrong order and
    never crash: the tap is ignored, the state is untouched, and
    the clerk gets one plain-words line. In particular a stale tap
    must NOT start a fresh flow (feeding "9" to run_parse_flow with
    no pending order would ask "Which customer?" and hijack the
    clerk's next message), so the guard runs before any routing.
    The keyboard is removed from the question message best-effort
    once a valid tap is handled, and on a stale tap whose question
    is really gone, so dead buttons cannot be tapped again — but
    never on a wrong digit while the pellets question is still
    pending, or the clerk would be left at a step with no UI.
    Taps are serialized by PTB's default block=True handler, so the
    guard's check-then-act cannot interleave with a second tap.
    """
    query = update.callback_query
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring callback from unauthorized chat %s", update.effective_chat.id)
        return
    # Answer first, always: the spinner clears even if everything
    # after this fails. A tap that leaves Telegram spinning is a
    # defect. Best-effort, like the typing indicator in handle_voice:
    # a failed answer must not kill the flow.
    try:
        await query.answer()
    except Exception:
        log.exception("Failed to answer pellets callback query; continuing")
    if query.message is None or not hasattr(query.message, "reply_text"):
        # The question message is gone (deleted) or inaccessible (an
        # old message Telegram now reports as InaccessibleMessage,
        # which has no reply_text). There is nowhere to reply and no
        # flow to continue; the answered query is the reply.
        log.info("Pellets tap with no usable message; ignoring")
        return

    async def _drop_keyboard() -> None:
        # Best-effort: the message may have been deleted between the
        # guard above and this call.
        try:
            await query.edit_message_reply_markup(reply_markup=None)
        except Exception:
            log.exception("Failed to remove pellets keyboard; continuing")

    data = query.data or ""
    digit = data.split(":", 1)[1] if data.startswith("pellets:") else ""
    pending = context.user_data.get("pending") or {}
    candidates = pending.get("feed_candidates") or []
    stale = (
        context.user_data.get("awaiting") != "pellets"
        or not digit.isdigit()
        or int(digit) not in candidates
    )
    if stale:
        # A stale tap never completes the wrong order and never
        # crashes: the tap is ignored, the state is untouched, and
        # the clerk gets one plain-words line. In particular a stale
        # tap must NOT start a fresh flow (feeding "9" to
        # run_parse_flow with no pending order would ask "Which
        # customer?" and hijack the clerk's next message), so the
        # guard runs before any routing. The buttons come off only
        # when the question they belonged to is really gone: a wrong
        # digit while the pellets question is still pending leaves
        # them in place, or the clerk would be stuck at a step with
        # no UI and only typing to recover.
        if context.user_data.get("awaiting") != "pellets":
            await _drop_keyboard()
        await query.message.reply_text(
            "That choice is no longer needed. Send the order again if you still need it."
        )
        return
    # The tap IS the typed answer "9" / "11": route it through the same
    # run_parse_flow the typed path uses, so the choice logic
    # (_pellets_choice), the action question, and the tare/capture
    # completion are shared, not duplicated. The shim is a stand-in
    # update: a callback update carries no update.message, only
    # update.callback_query.message, and run_parse_flow replies via
    # update.message.reply_text — the adapter points .message at the
    # question message, so every reply lands as a new message in the
    # same chat. The real update is never mutated (the GLM sketch's
    # `update.message = query.message` assignment was not used: it
    # mutates a library object and crashes when the message is gone).
    # The buttons come off now that the choice is made, so they cannot
    # be tapped again.
    await _drop_keyboard()
    adapter = SimpleNamespace(message=query.message, effective_chat=update.effective_chat)
    try:
        await run_parse_flow(adapter, context, digit)
    except Exception:
        log.exception("run_parse_flow failed for pellets tap")
        await query.message.reply_text(
            "Something went wrong saving that order. Try sending it again."
        )


async def handle_voice(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    # The typing indicator is best-effort: if the Telegram call fails
    # (network down) the voice flow must still run — a failed indicator
    # used to raise out of the handler before any reply at all, the same
    # class as the Pass 42 download bug (§77.1.1).
    try:
        await context.bot.send_chat_action(chat_id=update.effective_chat.id, action="typing")
    except Exception:
        log.exception("send_chat_action failed; continuing with the voice flow")
    voice = update.message.voice
    if voice is None:
        return
    try:
        tg_file = await voice.get_file()
    except Exception:
        log.exception("Failed to get voice file")
        await update.message.reply_text(
            "Voice notes need the Pi voice service, which is not set up yet. "
            "Type the order instead — it works the same way."
        )
        return
    with tempfile.TemporaryDirectory() as td:
        ogg_path = Path(td) / "voice.ogg"
        wav_path = Path(td) / "voice.wav"
        try:
            await tg_file.download_to_drive(ogg_path)
        except Exception:
            # A failed download used to raise out of the handler with no
            # reply at all — the worker heard nothing. Same plain-words
            # answer as every other voice failure.
            log.exception("Voice file download failed")
            await update.message.reply_text(
                "Voice notes need the Pi voice service, which is not set up yet. "
                "Type the order instead — it works the same way."
            )
            return
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(ogg_path), "-ar", "16000", "-ac", "1", str(wav_path)],
                check=True,
                capture_output=True,
            )
        except Exception:
            log.exception("ffmpeg transcode failed")
            await update.message.reply_text(
                "Voice notes need the Pi voice service, which is not set up yet. "
                "Type the order instead — it works the same way."
            )
            return
        try:
            from faster_whisper import WhisperModel  # lazy import
        except Exception:
            log.exception("faster-whisper not installed")
            await update.message.reply_text(
                "Voice notes need the Pi voice service, which is not set up yet. "
                "Type the order instead — it works the same way."
            )
            return
        try:
            model = WhisperModel("tiny", device="cpu", compute_type="int8")
            segments, _ = model.transcribe(str(wav_path))
            transcript = " ".join(seg.text for seg in segments).strip()
        except Exception:
            log.exception("Transcription failed")
            await update.message.reply_text(
                "Voice notes need the Pi voice service, which is not set up yet. "
                "Type the order instead — it works the same way."
            )
            return
    if transcript:
        # A failure inside the flow (a dead DB path, a scale read that
        # blows up outside its own guard) must still answer in plain
        # words instead of raising out of the handler with no reply —
        # the same Pass 42 contract as every voice step above (§77.1.2).
        try:
            await run_parse_flow(update, context, transcript)
        except Exception:
            log.exception("run_parse_flow failed for voice transcript")
            await update.message.reply_text(
                "Something went wrong saving that order. "
                "Type it instead — it works the same way."
            )
    else:
        await update.message.reply_text(
            "I didn't catch anything in that voice note. Type the order instead — it works the same way."
        )


def _number_from_text(text: str) -> int | None:
    """A bare number answer: digits ("16") or a number word ("sixteen",
    "sixty seven"). None when the text is not just a number."""
    from parser import _words_to_number

    t = text.strip().lower()
    if re.fullmatch(r"\d+", t):
        return int(t)
    if re.fullmatch(r"[a-z]+(?:[ -][a-z]+)*", t):
        return _words_to_number(t)
    return None


def _pellets_choice(text: str, candidates) -> int | None:
    """A reply to "Which pellets: Layer or Alfalfa?" — the choice only.

    Digits / number words ("9", "eleven") or a name ("layer",
    "alfalfa pellets") that names one of the candidates. Anything else —
    a non-pellet feed ("7", "corn"), a word that names no feed
    ("banana") — is None and gets re-asked, never silently taken. The
    name leg reuses parse_command so it cannot drift from the parser's
    own shorthand table; the number leg is needed because a bare "9"
    parses to no feed on its own."""
    if not candidates:
        return None
    n = _number_from_text(text)
    if n is not None and n in candidates:
        return n
    from parser import parse_command

    feed = parse_command(text).get("feed_number")
    if feed is not None and feed in candidates:
        return feed
    return None


def _pellets_keyboard() -> InlineKeyboardMarkup:
    """The two tap buttons on the pellets question (Pass 95, §109):
    one row, Layer Pellets / Alfalfa Pellets, callback data pellets:9 /
    pellets:11. The tap routes through run_parse_flow with the digit as
    text, so it shares the typed-answer path exactly."""
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("Layer Pellets", callback_data="pellets:9"),
                InlineKeyboardButton("Alfalfa Pellets", callback_data="pellets:11"),
            ]
        ]
    )


async def run_parse_flow(update: Update, context: ContextTypes.DEFAULT_TYPE, text: str) -> None:
    """Single-shot parse + multi-turn collection.

    The partial order lives in context.user_data["pending"] (mutated in
    place — PTB persists that dict; never reassign context.user_data).
    Each message either completes the pending order, answers the pending
    question, or starts a new one. Ambiguous words are asked about before
    anything else, so a "sixteen or sixty?" reply is never swallowed by
    the one-short-question path. A "pellets" word carries its two
    candidates (9 Layer Pellets, 11 Alfalfa Pellets) on the pending
    order, so the bot asks "Which pellets: Layer or Alfalfa?" — the same
    question as the front — instead of the generic "Which feed?"
    (Pass 94, §108).
    """
    from parser import PELLETS_QUESTION, parse_command

    user_data = context.user_data
    pending: dict = user_data.get("pending") or {}
    awaiting = user_data.get("awaiting")
    just_resolved = False

    # 1. Waiting on an ambiguous choice ("sixteen or sixty?") — the reply
    #    IS the choice. Apply it to the field it came from. The numeric
    #    choice is checked FIRST: a spoken answer arrives as the word
    #    ("sixty"), and parse_command flags that bare word ambiguous
    #    again — checking the flag first looped forever on word answers
    #    (only digits resolved), and step 2 re-flagged the same word even
    #    after the choice was applied. A word that is not one of the two
    #    on offer ("seventeen", "sixty seven", "banana") is re-asked.
    if awaiting == "ambiguous" and pending.get("ambiguous_field"):
        choice = _number_from_text(text)
        options = pending.get("ambiguous_options")
        if choice is None or (options is not None and choice not in options):
            await update.message.reply_text(
                pending.get("ambiguous") or "Did you say sixteen or sixty?"
            )
            return
        pending[pending["ambiguous_field"] + "_number"] = choice
        pending.pop("ambiguous", None)
        pending.pop("ambiguous_field", None)
        pending.pop("ambiguous_options", None)
        user_data.pop("awaiting", None)
        awaiting = None
        just_resolved = True
        # Fall through with the resolved pending order.
        parsed = {
            "customer_number": pending.get("customer_number"),
            "feed_number": pending.get("feed_number"),
            "quantity_lb": pending.get("quantity_lb"),
            "action": pending.get("action"),
            "delivery": pending.get("delivery", False),
        }
    else:
        parsed = parse_command(text)
        # Merge: new values fill the pending order, never wipe it.
        for key in ("customer_number", "feed_number", "quantity_lb", "action"):
            if parsed.get(key) is not None:
                pending[key] = parsed[key]
        if parsed.get("delivery"):
            pending["delivery"] = True
        # Pass 94 (§108): the pellets candidates ride on the pending
        # order, so answering "Which customer?" first still surfaces
        # the pellets question next instead of dropping the word — the
        # same ride-along the front keeps in VoiceEntry. A resolved
        # feed clears them: a stated number or name already settled it.
        if parsed.get("feed_candidates") is not None:
            pending["feed_candidates"] = parsed["feed_candidates"]
        if pending.get("feed_number") is not None:
            pending.pop("feed_candidates", None)
        # Awaiting a slot? The reply may be a bare answer ("16", "tare").
        if awaiting in ("customer", "feed", "action", "pellets"):
            slot = (
                "customer_number"
                if awaiting == "customer"
                else "feed_number"
                if awaiting in ("feed", "pellets")
                else "action"
            )
            if pending.get(slot) is None:
                if awaiting == "action":
                    low = text.strip().lower()
                    if low.startswith("tar"):
                        pending["action"] = "tare"
                    elif low.startswith(("full", "cap", "weigh", "gross", "final", "total", "get")):
                        pending["action"] = "full"
                elif awaiting == "pellets":
                    # Pass 94 (§108): the reply IS the pellets choice.
                    # "layer" / "alfalfa" / "9" / "11" / "nine" /
                    # "eleven" / the full names resolve; anything else
                    # leaves the feed missing, so step 3 re-asks the
                    # pellets question instead of taking it silently.
                    choice = _pellets_choice(text, pending.get("feed_candidates"))
                    if choice is not None:
                        pending["feed_number"] = choice
                        pending.pop("feed_candidates", None)
                else:
                    n = _number_from_text(text)
                    if n is not None:
                        pending[slot] = n
            if pending.get(slot) is not None:
                user_data.pop("awaiting", None)
                awaiting = None
        parsed = {
            "customer_number": pending.get("customer_number"),
            "feed_number": pending.get("feed_number"),
            "quantity_lb": pending.get("quantity_lb"),
            "action": pending.get("action"),
            "delivery": pending.get("delivery", False),
        }

    # 2. Ambiguous first — before the one-short-question path. The fresh
    #    parse of this message is what can be ambiguous; a choice just
    #    resolved above has no "ambiguous" key, so it sails through.
    fresh = parse_command(text) if awaiting != "ambiguous" else parsed
    if awaiting is None and not just_resolved and fresh.get("ambiguous"):
        pending["ambiguous"] = fresh["ambiguous"]
        pending["ambiguous_field"] = fresh.get("ambiguous_field") or "customer"
        pending["ambiguous_options"] = fresh.get("ambiguous_options")
        user_data["pending"] = pending
        user_data["awaiting"] = "ambiguous"
        await update.message.reply_text(fresh["ambiguous"])
        return

    customer = parsed.get("customer_number")
    feed = parsed.get("feed_number")
    action = parsed.get("action")

    # 3. Still missing something? Ask the one short question and remember
    #    the partial order for the reply.
    #    Pass 93 (§107): feed is asked BEFORE action, same as the parsers
    #    — "customer 16 400 pounds" asks "Which feed?" instead of
    #    assuming weigh intent. The old "action == full" guard on the feed
    #    question is gone: a missing feed asks first whatever the action
    #    is (a tare with no feed used to sail through to completion with
    #    no feed line). The action question still follows once the feed
    #    is known. The "feed is None" check in the full-weight branch
    #    below is now unreachable defence, left in place.
    #    Pass 94 (§108): "pellets" with a known customer asks WHICH
    #    pellets, not the generic question — the same question as the
    #    front, from the parser's own PELLETS_QUESTION. A missing
    #    customer still asks first; the candidates ride on pending.
    if customer is None:
        user_data["pending"] = pending
        user_data["awaiting"] = "customer"
        await update.message.reply_text("Which customer?")
        return
    if feed is None:
        if pending.get("feed_candidates"):
            user_data["pending"] = pending
            user_data["awaiting"] = "pellets"
            await update.message.reply_text(
                PELLETS_QUESTION, reply_markup=_pellets_keyboard()
            )
            return
        user_data["pending"] = pending
        user_data["awaiting"] = "feed"
        await update.message.reply_text("Which feed?")
        return
    if action is None:
        user_data["pending"] = pending
        user_data["awaiting"] = "action"
        await update.message.reply_text("Tare or full weight?")
        return

    # Order is complete — clear the partial and run it.
    user_data.pop("pending", None)
    user_data.pop("awaiting", None)

    if feed is not None and feed not in KNOWN_FEEDS:
        await update.message.reply_text(
            f"Feed {feed} is not on the list. Check the number and try again?"
        )
        return

    if action == "tare":
        try:
            weight = read_scale()
        except RuntimeError:
            await update.message.reply_text(
                "Scale didn't answer. Check the cable, then try again."
            )
            return
        with sqlite3.connect(get_db_path()) as conn:
            conn.execute(
                "INSERT OR REPLACE INTO last_weight (customer_number, last_weight) VALUES (?, ?)",
                (customer, weight),
            )
            conn.commit()
        feed_text = f" Next feed {feed} ready." if feed is not None else ""
        await update.message.reply_text(
            f"Tare saved for Customer {customer} — {weight:g} lb.{feed_text}"
        )
        return

    if action == "full":
        if feed is None:
            await update.message.reply_text("Which feed?")
            return
        try:
            full_weight = read_scale()
        except RuntimeError:
            await update.message.reply_text(
                "Scale didn't answer. Check the cable, then try again."
            )
            return
        with sqlite3.connect(get_db_path()) as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(
                "SELECT last_weight FROM last_weight WHERE customer_number = ?",
                (customer,),
            ).fetchone()
            if row is None or row["last_weight"] is None:
                await update.message.reply_text(
                    "Save the tare first — put the empty pallet on the scale."
                )
                return
            tare = float(row["last_weight"])
            if full_weight <= tare:
                await update.message.reply_text(
                    "That weight is not above the last weight - check the scale and try again"
                )
                return
            net = full_weight - tare
            created_at = datetime.now().isoformat()
            # Delivery belongs to the capture message: pending["delivery"]
            # is set from the completing message's own parse ("16 8 capture
            # for delivery"). A delivery word on the TARE turn does not
            # carry over — the tare completes and pops pending, the same
            # way a feed number said at tare time does not carry to the
            # full turn; the worker repeats it on the capture message.
            delivery = 1 if pending.get("delivery") else 0
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at, delivery) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (customer, feed, full_weight, net, tare, created_at, delivery),
            )
            conn.execute(
                "INSERT OR REPLACE INTO last_weight (customer_number, last_weight) VALUES (?, ?)",
                (customer, full_weight),
            )
            conn.commit()
        if delivery:
            await update.message.reply_text(
                f"Customer {customer}, Feed {feed} — Full Weight {full_weight:g} lb, "
                f"Tare {tare:g} lb, Net {net:g} lb. For delivery — load it on the trailer."
            )
            return
        await update.message.reply_text(
            f"Customer {customer}, Feed {feed} — Full Weight {full_weight:g} lb, "
            f"Tare {tare:g} lb, Net {net:g} lb. You can move."
        )
        return

    await update.message.reply_text(
        "Send it like this: 16 7 capture — or 16 7 tare for the empty pallet."
    )


async def main() -> None:
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    if not token:
        print("Error: TELEGRAM_BOT_TOKEN environment variable is missing.", file=sys.stderr)
        sys.exit(1)

    allowed_ids = get_allowed_chat_ids()
    if not allowed_ids:
        log.warning(
            "ALLOWED_CHAT_IDS is empty; the bot answers nobody until "
            "staff chat ids are set."
        )

    app = Application.builder().token(token).build()
    app.bot_data["allowed_ids"] = allowed_ids

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("help", help_cmd))
    app.add_handler(CommandHandler("board", board))
    app.add_handler(CommandHandler("test", test_cmd))
    app.add_handler(CommandHandler("testclear", testclear_cmd))
    app.add_handler(CommandHandler("capture", capture_cmd))
    app.add_handler(CommandHandler("cancel", cancel_cmd))
    app.add_handler(CommandHandler("done", done_cmd))
    app.add_handler(MessageHandler(filters.VOICE, handle_voice))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handle_text))
    app.add_handler(
        CallbackQueryHandler(handle_pellets_callback, pattern=r"^pellets:\d+$")
    )

    await app.bot.delete_webhook(drop_pending_updates=True)
    init_db(get_db_path())
    await app.run_polling(allowed_updates=Update.ALL_TYPES, drop_pending_updates=False)


if __name__ == "__main__":
    asyncio.run(main())