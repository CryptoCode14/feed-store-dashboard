"""handle_voice failure-path tests for the Telegram bot (Pass 62, §77.1).

Stdlib only — no token, no Telegram network, no services started, no
filesystem writes outside the temp dir. The voice path is driven with
minimal fakes: a _FakeBot (send_chat_action), a _FakeVoice whose get_file
returns a _FakeTgFile, and a fake faster_whisper module in sys.modules
so no model is ever loaded. ffmpeg is faked too (bot.subprocess.run
patched to touch the wav), so the tests do not depend on a real ffmpeg.

The Pass 42 contract under test: a failed voice step never raises out of
the handler with no reply. Every failure below must answer in plain
words (the shared voice-service sentence, or the empty-transcript
sentence), raise nothing, and save nothing — no captures row, no
last_weight row.
"""

import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "telegram"))

import bot as bot_module  # noqa: E402

VOICE_DOWN = (
    "Voice notes need the Pi voice service, which is not set up yet. "
    "Type the order instead — it works the same way."
)
EMPTY_TRANSCRIPT = (
    "I didn't catch anything in that voice note. "
    "Type the order instead — it works the same way."
)
SAVE_FAILED = (
    "Something went wrong saving that order. "
    "Type it instead — it works the same way."
)

_ABSENT = object()


class _FakeBot:
    def __init__(self, fail_action=False):
        self.fail_action = fail_action
        self.actions = []

    async def send_chat_action(self, chat_id, action):
        if self.fail_action:
            raise RuntimeError("network down")
        self.actions.append(action)


class _FakeTgFile:
    def __init__(self, fail_download=False):
        self.fail_download = fail_download
        self.downloaded_to = None

    async def download_to_drive(self, path):
        if self.fail_download:
            raise RuntimeError("download boom")
        self.downloaded_to = Path(path)
        self.downloaded_to.write_bytes(b"fake ogg bytes")


class _FakeVoice:
    def __init__(self, tg_file=None, fail_get=False):
        self._tg_file = tg_file
        self.fail_get = fail_get

    async def get_file(self):
        if self.fail_get:
            raise RuntimeError("get_file boom")
        return self._tg_file


class _FakeMessage:
    def __init__(self, voice=None):
        self.voice = voice
        self.text = ""
        self.replies = []

    async def reply_text(self, text):
        self.replies.append(text)


class _FakeUpdate:
    def __init__(self, message):
        self.message = message
        self.effective_chat = type("C", (), {"id": 1})()


class _FakeContext:
    def __init__(self, bot):
        self.user_data = {}
        self.bot_data = {"allowed_ids": None}
        self.bot = bot
        self.args = []


class _FakeSegment:
    def __init__(self, text):
        self.text = text


def _whisper_module(mode, transcript=""):
    """A fake faster_whisper module. mode: ok | raise | empty."""
    class _FakeModel:
        def __init__(self, *a, **k):
            pass

        def transcribe(self, path):
            if mode == "raise":
                raise RuntimeError("whisper boom")
            if mode == "empty":
                return ([], None)
            return ([_FakeSegment(transcript)], None)

    return type("M", (), {"WhisperModel": _FakeModel})()


def _fake_ffmpeg_run(cmd, **kw):
    Path(cmd[-1]).write_bytes(b"fake wav")

    class _R:
        returncode = 0

    return _R()


class TestHandleVoiceFailures(unittest.IsolatedAsyncioTestCase):
    """Every handle_voice failure path answers in plain words."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "voice.db")
        os.environ["FEEDSTORE_DB"] = self.db_path
        os.environ["SIMULATED_WEIGHT"] = "340"
        bot_module.init_db(self.db_path)
        self._orig_fw = sys.modules.get("faster_whisper", _ABSENT)
        # ffmpeg is faked for every test: the wav just needs to exist so
        # the flow reaches the whisper step.
        self._run_patch = mock.patch.object(
            bot_module.subprocess, "run", side_effect=_fake_ffmpeg_run
        )
        self._run_patch.start()

    def tearDown(self):
        self._run_patch.stop()
        if self._orig_fw is _ABSENT:
            sys.modules.pop("faster_whisper", None)
        else:
            sys.modules["faster_whisper"] = self._orig_fw
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)
        os.environ.pop("SIMULATED_WEIGHT", None)

    def _set_whisper(self, mode, transcript=""):
        if mode == "missing":
            sys.modules["faster_whisper"] = None
        else:
            sys.modules["faster_whisper"] = _whisper_module(mode, transcript)

    def _db_counts(self):
        with sqlite3.connect(self.db_path) as conn:
            caps = conn.execute("SELECT COUNT(*) FROM captures").fetchone()[0]
            lasts = conn.execute("SELECT COUNT(*) FROM last_weight").fetchone()[0]
        return caps, lasts

    async def _voice(self, *, voice=None, fail_action=False, ctx=None):
        bot = _FakeBot(fail_action=fail_action)
        ctx = ctx or _FakeContext(bot)
        msg = _FakeMessage(voice=voice)
        # Must not raise: the Pass 42 contract is that the handler
        # always answers (or, for a disallowed chat, returns silently).
        await bot_module.handle_voice(_FakeUpdate(msg), ctx)
        return msg.replies, ctx

    async def _voice_transcript(self, transcript, **kw):
        self._set_whisper("ok", transcript)
        return await self._voice(
            voice=_FakeVoice(_FakeTgFile()), **kw
        )

    # --- Download / transcode / transcribe steps ---

    async def test_get_file_failure_answers_plain_words_and_saves_nothing(self):
        self._set_whisper("ok", "16 7 tare")
        replies, _ = await self._voice(voice=_FakeVoice(fail_get=True))
        self.assertEqual(replies, [VOICE_DOWN])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_download_failure_answers_plain_words_and_saves_nothing(self):
        # The Pass 42 fix: download_to_drive raising must be caught and
        # answered, not raised out of the handler with no reply.
        self._set_whisper("ok", "16 7 tare")
        replies, _ = await self._voice(
            voice=_FakeVoice(_FakeTgFile(fail_download=True))
        )
        self.assertEqual(replies, [VOICE_DOWN])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_ffmpeg_failure_answers_plain_words_and_saves_nothing(self):
        self._set_whisper("ok", "16 7 tare")
        with mock.patch.object(
            bot_module.subprocess, "run",
            side_effect=RuntimeError("ffmpeg boom"),
        ):
            replies, _ = await self._voice(voice=_FakeVoice(_FakeTgFile()))
        self.assertEqual(replies, [VOICE_DOWN])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_whisper_missing_answers_plain_words_and_saves_nothing(self):
        # The real Pi failure: faster-whisper not installed. sys.modules
        # set to None makes the lazy import raise ImportError.
        self._set_whisper("missing")
        replies, _ = await self._voice(voice=_FakeVoice(_FakeTgFile()))
        self.assertEqual(replies, [VOICE_DOWN])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_transcription_failure_answers_plain_words_and_saves_nothing(self):
        self._set_whisper("raise")
        replies, _ = await self._voice(voice=_FakeVoice(_FakeTgFile()))
        self.assertEqual(replies, [VOICE_DOWN])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_empty_transcript_answers_and_saves_nothing(self):
        self._set_whisper("empty")
        replies, _ = await self._voice(voice=_FakeVoice(_FakeTgFile()))
        self.assertEqual(replies, [EMPTY_TRANSCRIPT])
        self.assertEqual(self._db_counts(), (0, 0))

    # --- Transcripts that reach the flow but cannot complete ---

    async def test_transcript_parsing_to_nothing_asks_and_saves_nothing(self):
        replies, ctx = await self._voice_transcript("banana")
        self.assertEqual(replies, ["Which customer?"])
        self.assertEqual(self._db_counts(), (0, 0))
        self.assertEqual(ctx.user_data.get("awaiting"), "customer")

    async def test_transcript_with_no_customer_and_no_pending_flow_asks(self):
        # "tare" parses to an action but names no customer, and there is
        # no pending flow to fill — the bot must ask, not crash.
        replies, ctx = await self._voice_transcript("tare")
        self.assertEqual(replies, ["Which customer?"])
        self.assertEqual(self._db_counts(), (0, 0))
        self.assertEqual(ctx.user_data.get("awaiting"), "customer")

    async def test_transcript_full_weight_with_no_customer_asks(self):
        replies, ctx = await self._voice_transcript("full weight")
        self.assertEqual(replies, ["Which customer?"])
        self.assertEqual(self._db_counts(), (0, 0))

    # --- Success control + the voice word-answer path (Pass 61 fix) ---

    async def test_complete_voice_order_saves(self):
        replies, ctx = await self._voice_transcript("16 7 tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertEqual(self._db_counts(), (0, 1))
        self.assertNotIn("pending", ctx.user_data)

    async def test_voice_ambiguous_word_answer_resolves(self):
        # The Pass 61 fix, through the voice path it matters most on: a
        # spoken answer arrives as the word "sixty", never digits.
        ctx = _FakeContext(_FakeBot())
        replies, ctx = await self._voice_transcript("customer sixteen", ctx=ctx)
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        replies, ctx = await self._voice_transcript("sixty", ctx=ctx)
        self.assertFalse(any("sixteen or sixty" in r for r in replies))
        # Pass 93 (§107): resolving the customer asks "Which feed?"
        # first (feed before action); the action question follows once
        # the feed is named.
        self.assertTrue(any("Which feed?" in r for r in replies))
        replies, ctx = await self._voice_transcript("feed 7", ctx=ctx)
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        self.assertEqual(self._db_counts(), (0, 0))

    # --- Two defects found by this pass (§77.1.1, §77.1.2) ---

    async def test_send_chat_action_failure_does_not_kill_the_flow(self):
        # The typing indicator is cosmetic: if that Telegram call fails
        # the voice flow must still run to completion, not raise before
        # any reply. Regression test for §77.1.1.
        replies, _ = await self._voice_transcript("16 7 tare", fail_action=True)
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertEqual(self._db_counts(), (0, 1))

    async def test_flow_failure_after_transcription_answers_plain_words(self):
        # A dead DB path: the transcript is good and the scale answers,
        # but run_parse_flow raises before any reply. The handler must
        # answer in plain words instead of raising (§77.1.2).
        os.environ["FEEDSTORE_DB"] = str(
            Path(self.tmp.name) / "no-such-dir" / "voice.db"
        )
        replies, _ = await self._voice_transcript("16 7 tare")
        self.assertEqual(replies, [SAVE_FAILED])

    async def test_disallowed_chat_gets_no_reply_and_no_action(self):
        # Locked existing behavior: fail-closed allowlist, same as the
        # text handlers — the handler returns before send_chat_action.
        bot = _FakeBot()
        ctx = _FakeContext(bot)
        ctx.bot_data = {"allowed_ids": {999}}
        self._set_whisper("ok", "16 7 tare")
        msg = _FakeMessage(voice=_FakeVoice(_FakeTgFile()))
        await bot_module.handle_voice(_FakeUpdate(msg), ctx)
        self.assertEqual(msg.replies, [])
        self.assertEqual(bot.actions, [])
        self.assertEqual(self._db_counts(), (0, 0))


if __name__ == "__main__":
    unittest.main()
