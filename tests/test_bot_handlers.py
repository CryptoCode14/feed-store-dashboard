"""handle_text + /board failure-path tests and the handler audit lock
(Pass 63, §78.1).

Stdlib only — no token, no Telegram network, no services started, no
filesystem writes outside the temp dir. Handlers are driven directly
with minimal fakes (a _FakeMessage reply recorder, a _FakeContext
carrying user_data / bot_data / args), the same shape
tests/test_bot_voice.py uses.

The class under test: an await/call that can raise after the user has
spoken/typed, with no reply on failure. Pass 62 fixed it in
handle_voice (§77.1.1, §77.1.2); this pass closes the same gap in
handle_text (§78.1.1) and finds it in /board (§78.1.2), and locks the
rest of the handlers as reviewed (§78.1.3).
"""

import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "telegram"))

import bot as bot_module  # noqa: E402

TEXT_SAVE_FAILED = (
    "Something went wrong saving that order. Try sending it again."
)
BOARD_READ_FAILED = (
    "Something went wrong reading today's captures. Try again in a bit."
)


class _FakeMessage:
    def __init__(self, text=""):
        self.text = text
        self.replies = []

    async def reply_text(self, text):
        self.replies.append(text)


class _FakeUpdate:
    def __init__(self, text=""):
        self.message = _FakeMessage(text)
        self.effective_chat = type("C", (), {"id": 1})()


class _FakeContext:
    def __init__(self, allowed_ids=None):
        self.user_data = {}
        self.bot_data = {"allowed_ids": allowed_ids}
        self.args = []


class TestHandleTextFailures(unittest.IsolatedAsyncioTestCase):
    """handle_text: a run_parse_flow failure answers in plain words."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "text.db")
        os.environ["FEEDSTORE_DB"] = self.db_path
        os.environ["SIMULATED_WEIGHT"] = "340"
        bot_module.init_db(self.db_path)

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)
        os.environ.pop("SIMULATED_WEIGHT", None)

    def _dead_db(self):
        os.environ["FEEDSTORE_DB"] = str(
            Path(self.tmp.name) / "no-such-dir" / "text.db"
        )

    def _db_counts(self):
        with sqlite3.connect(self.db_path) as conn:
            caps = conn.execute("SELECT COUNT(*) FROM captures").fetchone()[0]
            lasts = conn.execute("SELECT COUNT(*) FROM last_weight").fetchone()[0]
        return caps, lasts

    async def test_dead_db_single_shot_answers_plain_words_and_saves_nothing(self):
        # The §78.1.1 reproduction: typed "16 7 tare", scale answering,
        # sqlite3.connect raises OperationalError. Before the fix this
        # raised out of the handler and the clerk heard nothing.
        self._dead_db()
        upd = _FakeUpdate("16 7 tare")
        # Must not raise: the contract is that the handler always answers.
        await bot_module.handle_text(upd, _FakeContext())
        self.assertEqual(upd.message.replies, [TEXT_SAVE_FAILED])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_dead_db_mid_flow_completion_answers_plain_words(self):
        # The guard must cover the multi-turn completion too, not just
        # the single-shot order: "16 7" asks the question (no DB touch),
        # the DB dies, then "tare" completes the order and hits the
        # dead path. The clerk still gets the plain-words reply.
        ctx = _FakeContext()
        upd = _FakeUpdate("16 7")
        await bot_module.handle_text(upd, ctx)
        self.assertTrue(any("Tare or full weight?" in r for r in upd.message.replies))
        self._dead_db()
        upd2 = _FakeUpdate("tare")
        await bot_module.handle_text(upd2, ctx)
        self.assertEqual(upd2.message.replies, [TEXT_SAVE_FAILED])
        self.assertEqual(self._db_counts(), (0, 0))

    async def test_complete_typed_order_still_saves(self):
        # Success control: the guard must not swallow a good order.
        upd = _FakeUpdate("16 7 tare")
        await bot_module.handle_text(upd, _FakeContext())
        self.assertTrue(any("Tare saved for Customer 16" in r for r in upd.message.replies))
        self.assertEqual(self._db_counts(), (0, 1))

    async def test_disallowed_chat_gets_no_reply_and_saves_nothing(self):
        self._dead_db()
        upd = _FakeUpdate("16 7 tare")
        await bot_module.handle_text(upd, _FakeContext(allowed_ids={999}))
        self.assertEqual(upd.message.replies, [])
        self.assertEqual(self._db_counts(), (0, 0))


class TestBoardFailures(unittest.IsolatedAsyncioTestCase):
    """/board: the DB read happens before any reply, so it needs the
    same guard as the parse flow (§78.1.2)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "board.db")
        os.environ["FEEDSTORE_DB"] = self.db_path
        bot_module.init_db(self.db_path)

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)

    async def test_dead_db_answers_plain_words(self):
        os.environ["FEEDSTORE_DB"] = str(
            Path(self.tmp.name) / "no-such-dir" / "board.db"
        )
        upd = _FakeUpdate("/board")
        await bot_module.board(upd, _FakeContext())
        self.assertEqual(upd.message.replies, [BOARD_READ_FAILED])

    async def test_empty_day_says_so(self):
        upd = _FakeUpdate("/board")
        await bot_module.board(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        self.assertIn("No captures recorded today yet", upd.message.replies[0])

    async def test_rows_summarised_with_total(self):
        now = datetime.now().isoformat()
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (16, 7, 340, 130, 210, now),
            )
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (19, 8, 400, 190, 210, now),
            )
            conn.commit()
        upd = _FakeUpdate("/board")
        await bot_module.board(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        reply = upd.message.replies[0]
        self.assertIn("Customer 16", reply)
        self.assertIn("Feed 7", reply)
        self.assertIn("Customer 19", reply)
        self.assertIn("Total feed 320 lb", reply)

    async def test_delivery_row_is_marked_and_plain_row_is_not(self):
        # §88.1: /board is the back crew's only read of a bot capture, so
        # a delivery capture must wear its tag there, not just in the
        # reply the worker already saw.
        now = datetime.now().isoformat()
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at, delivery) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (16, 7, 340, 130, 210, now, 1),
            )
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at, delivery) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (19, 8, 400, 190, 210, now, 0),
            )
            conn.commit()
        upd = _FakeUpdate("/board")
        await bot_module.board(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        reply = upd.message.replies[0]
        self.assertEqual(reply.count("DELIVERY"), 1)
        self.assertIn("Customer 16 — Feed 7 Net 130.0 lb — DELIVERY", reply)
        self.assertIn("Customer 19 — Feed 8 Net 190.0 lb", reply)
        self.assertIn("Total feed 320 lb", reply)

    async def test_disallowed_chat_gets_no_reply(self):
        upd = _FakeUpdate("/board")
        await bot_module.board(upd, _FakeContext(allowed_ids={999}))
        self.assertEqual(upd.message.replies, [])


class TestReplyOnlyHandlersNeedNoGuard(unittest.IsolatedAsyncioTestCase):
    """§78.1.3 audit lock: start, help, capture, cancel and done touch
    no DB, no scale, no network beyond the reply itself. They must still
    answer with a dead DB path set — proving there is nothing in them
    that can raise after the user speaks. The only fallible call left
    is reply_text itself (the Telegram transport); a guard around it
    could not produce a reply on the same failed channel, so there is
    nothing to guard. PTB logs any such failure by default
    ("No error handlers are registered, logging exception"), so no
    error handler is registered either — it would only re-log."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["FEEDSTORE_DB"] = str(
            Path(self.tmp.name) / "no-such-dir" / "dead.db"
        )

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)

    async def test_start_help_capture_answer_with_dead_db(self):
        for fn, needle in [
            (bot_module.start, "Welcome to West Slope Farm & Ranch Delta"),
            (bot_module.help_cmd, "/board - today's captures"),
            (bot_module.capture_cmd, "16 7 capture"),
        ]:
            upd = _FakeUpdate("")
            await fn(upd, _FakeContext())
            self.assertEqual(len(upd.message.replies), 1)
            self.assertIn(needle, upd.message.replies[0])

    async def test_cancel_answers_with_dead_db(self):
        ctx = _FakeContext()
        ctx.user_data["pending"] = {"customer_number": 16}
        ctx.user_data["awaiting"] = "customer"
        upd = _FakeUpdate("/cancel")
        await bot_module.cancel_cmd(upd, ctx)
        self.assertTrue(any("Cancelled" in r for r in upd.message.replies))
        self.assertNotIn("pending", ctx.user_data)
        upd2 = _FakeUpdate("/cancel")
        await bot_module.cancel_cmd(upd2, _FakeContext())
        self.assertTrue(any("Nothing to cancel" in r for r in upd2.message.replies))

    async def test_done_answers_with_dead_db(self):
        ctx = _FakeContext()
        ctx.args = ["16"]
        upd = _FakeUpdate("/done 16")
        await bot_module.done_cmd(upd, ctx)
        self.assertTrue(any("Marked Customer 16 done" in r for r in upd.message.replies))
        # Usage paths: no args, and a non-number, both answer, never raise.
        upd2 = _FakeUpdate("/done")
        await bot_module.done_cmd(upd2, _FakeContext())
        self.assertTrue(any("Usage: /done <customer>" in r for r in upd2.message.replies))
        ctx3 = _FakeContext()
        ctx3.args = ["banana"]
        upd3 = _FakeUpdate("/done banana")
        await bot_module.done_cmd(upd3, ctx3)
        self.assertTrue(any("Usage: /done <customer>" in r for r in upd3.message.replies))


if __name__ == "__main__":
    unittest.main()
