import asyncio
import logging
import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

from telegram import Update
from telegram.ext import (
    Application,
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


def read_scale() -> float:
    """Read live scale weight. Replace this function with the Pi serial reader.

    In this round there is no live scale. The SIMULATED_WEIGHT env var may be
    set for bench testing; otherwise this raises so the bot never invents a weight.
    """
    simulated = os.getenv("SIMULATED_WEIGHT")
    if simulated is not None:
        return float(simulated)
    raise RuntimeError("Scale not connected")


def get_db_path() -> str:
    return os.getenv("FEEDSTORE_DB", "feedstore.db")


def get_allowed_chat_ids() -> set[int] | None:
    raw = os.getenv("ALLOWED_CHAT_IDS")
    if raw is None:
        return None
    ids: set[int] = set()
    for piece in raw.split(","):
        piece = piece.strip()
        if piece:
            ids.add(int(piece))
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
                created_at TEXT
            )
            """
        )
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


def parse_db_date(text: str) -> str:
    return text[:10]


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
        "/capture - usage hint\n"
        "/done <customer> - mark an order done\n"
        "Or type: 16 7 capture / 16 7 tare / 16 7 full"
    )


async def board(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    db_path = get_db_path()
    today = parse_db_date(__import__("datetime").datetime.now().isoformat())
    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT customer_number, feed_number, net FROM captures "
            "WHERE date(created_at) = ? ORDER BY rowid",
            (today,),
        ).fetchall()
    if not rows:
        await update.message.reply_text(
            "No captures recorded today yet. Open the board on the TV for the live queue."
        )
        return
    parts: list[str] = []
    total = 0.0
    for row in rows:
        parts.append(
            f"Customer {row['customer_number']} — Feed {row['feed_number']} Net {row['net']} lb"
        )
        total += float(row["net"])
    summary = ", ".join(parts) + f". Total feed {total:g} lb."
    await update.message.reply_text(
        f"Today's captures: {summary} Open the board on the TV for the live queue."
    )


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


async def handle_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    text = update.message.text or ""
    await run_parse_flow(update, context, text)


async def handle_voice(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update.effective_chat.id, context.bot_data.get("allowed_ids")):
        log.info("Ignoring update from unauthorized chat %s", update.effective_chat.id)
        return
    await context.bot.send_chat_action(chat_id=update.effective_chat.id, action="typing")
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
        await tg_file.download_to_drive(ogg_path)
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
        await run_parse_flow(update, context, transcript)


async def run_parse_flow(update: Update, context: ContextTypes.DEFAULT_TYPE, text: str) -> None:
    from parser import parse_command

    parsed = parse_command(text)

    if parsed.get("question"):
        await update.message.reply_text(parsed["question"])
        return

    if parsed.get("ambiguous"):
        await update.message.reply_text(parsed["ambiguous"])
        return

    user_data = context.user_data or {}
    customer = parsed.get("customer_number")
    feed = parsed.get("feed_number")
    action = parsed.get("action")

    # Multi-turn collection: keep asking until we have what we need.
    if customer is None:
        user_data["awaiting"] = "customer"
        context.user_data = user_data
        await update.message.reply_text("Which customer?")
        return
    if user_data.get("awaiting") == "customer":
        try:
            customer = int(text.strip())
        except ValueError:
            await update.message.reply_text("Which customer?")
            return
        user_data["customer"] = customer
        user_data["awaiting"] = "feed"
        context.user_data = user_data
        await update.message.reply_text("Which feed?")
        return
    if user_data.get("awaiting") == "feed":
        try:
            feed = int(text.strip())
        except ValueError:
            await update.message.reply_text("Which feed?")
            return
        user_data["feed"] = feed
        user_data["awaiting"] = "action"
        context.user_data = user_data
        await update.message.reply_text("Tare or full weight?")
        return
    if user_data.get("awaiting") == "action":
        low = text.strip().lower()
        if low.startswith("tar"):
            action = "tare"
        elif low.startswith("full"):
            action = "full"
        else:
            await update.message.reply_text("Tare or full weight?")
            return
        user_data["action"] = action
        user_data.pop("awaiting", None)
        context.user_data = user_data

    if feed is not None and feed not in KNOWN_FEEDS:
        await update.message.reply_text(
            f"Feed {feed} is not on the list. Check the number and try again?"
        )
        return

    if action == "tare":
        if customer is None:
            await update.message.reply_text("Which customer?")
            return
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
        if customer is None or feed is None:
            await update.message.reply_text("Which customer?")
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
            net = full_weight - tare
            from datetime import datetime

            created_at = datetime.now().isoformat()
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (customer, feed, full_weight, net, tare, created_at),
            )
            conn.execute(
                "INSERT OR REPLACE INTO last_weight (customer_number, last_weight) VALUES (?, ?)",
                (customer, full_weight),
            )
            conn.commit()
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
    if allowed_ids is None:
        log.warning("ALLOWED_CHAT_IDS is not set; the bot is open to all chats.")

    app = Application.builder().token(token).build()
    app.bot_data["allowed_ids"] = allowed_ids

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("help", help_cmd))
    app.add_handler(CommandHandler("board", board))
    app.add_handler(CommandHandler("capture", capture_cmd))
    app.add_handler(CommandHandler("done", done_cmd))
    app.add_handler(MessageHandler(filters.VOICE, handle_voice))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handle_text))

    await app.bot.delete_webhook(drop_pending_updates=True)
    init_db(get_db_path())
    await app.run_polling(allowed_updates=Update.ALL_TYPES, drop_pending_updates=False)


if __name__ == "__main__":
    asyncio.run(main())