"""Telegram test mode tests (§114): /test, /testclear, TEST labels on /board.

Stdlib only — no token, no Telegram network, no services started, no
filesystem writes outside the temp dir. Handlers are driven directly
with minimal fakes (a _FakeMessage reply recorder, a _FakeContext
carrying user_data / bot_data / args), the same shape
tests/test_bot_handlers.py uses.

Run: python3 -m unittest discover -s tests
"""

import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "telegram"))

import bot as bot_module  # noqa: E402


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


class TestBotTestMode(unittest.IsolatedAsyncioTestCase):
    """ /test and /testclear, plus the TEST label on /board."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "testmode.db")
        os.environ["FEEDSTORE_DB"] = self.db_path
        bot_module.init_db(self.db_path)

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)

    def _seed_real_capture(self, customer=16, feed=7, full=340, tare=210):
        now = datetime.now().isoformat()
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "INSERT INTO captures (customer_number, feed_number, full_weight, net, tare, created_at, delivery) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (customer, feed, full, full - tare, tare, now, 0),
            )
            conn.execute(
                "INSERT OR REPLACE INTO last_weight (customer_number, last_weight) VALUES (?, ?)",
                (customer, full),
            )
            conn.commit()

    def _captures(self):
        with sqlite3.connect(self.db_path) as conn:
            conn.row_factory = sqlite3.Row
            return [
                dict(r)
                for r in conn.execute(
                    "SELECT customer_number, feed_number, full_weight, net, tare, delivery "
                    "FROM captures ORDER BY customer_number"
                ).fetchall()
            ]

    def _last_weights(self):
        with sqlite3.connect(self.db_path) as conn:
            return dict(
                conn.execute("SELECT customer_number, last_weight FROM last_weight").fetchall()
            )

    async def test_inserts_only_test_customers_with_exact_fixed_weights(self):
        self._seed_real_capture()
        upd = _FakeUpdate("/test")
        await bot_module.test_cmd(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        rows = self._captures()
        self.assertEqual(len(rows), 4)
        by_customer = {r["customer_number"]: r for r in rows}
        # The seeded real capture is untouched.
        self.assertEqual(
            (by_customer[16]["feed_number"], by_customer[16]["full_weight"],
             by_customer[16]["net"], by_customer[16]["tare"],
             by_customer[16]["delivery"]),
            (7, 340, 130, 210, 0),
        )
        # Exact fixed test weights: tare 100 for each, nets 130/80/150.
        self.assertEqual(
            (by_customer[901]["feed_number"], by_customer[901]["full_weight"],
             by_customer[901]["net"], by_customer[901]["tare"],
             by_customer[901]["delivery"]),
            (7, 230, 130, 100, 0),
        )
        self.assertEqual(
            (by_customer[902]["feed_number"], by_customer[902]["full_weight"],
             by_customer[902]["net"], by_customer[902]["tare"],
             by_customer[902]["delivery"]),
            (7, 180, 80, 100, 1),
        )
        self.assertEqual(
            (by_customer[903]["feed_number"], by_customer[903]["full_weight"],
             by_customer[903]["net"], by_customer[903]["tare"],
             by_customer[903]["delivery"]),
            (8, 250, 150, 100, 0),
        )
        # last_weight mirrors the full weight for test customers only.
        lasts = self._last_weights()
        self.assertEqual(lasts[901], 230)
        self.assertEqual(lasts[902], 180)
        self.assertEqual(lasts[903], 250)
        self.assertEqual(lasts[16], 340)

    async def test_reply_labels_everything_test_with_nets(self):
        upd = _FakeUpdate("/test")
        await bot_module.test_cmd(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        reply = upd.message.replies[0]
        self.assertIn("TEST captures added:", reply)
        self.assertIn("901 Feed 7 net 130 lb", reply)
        self.assertIn("902 Feed 7 (delivery) net 80 lb", reply)
        self.assertIn("903 Feed 8 net 150 lb", reply)
        self.assertIn("These are test values, not scale readings.", reply)
        self.assertNotIn("—", reply)

    async def test_twice_does_not_duplicate(self):
        upd = _FakeUpdate("/test")
        await bot_module.test_cmd(upd, _FakeContext())
        upd2 = _FakeUpdate("/test")
        await bot_module.test_cmd(upd2, _FakeContext())
        rows = self._captures()
        self.assertEqual(len(rows), 3)
        self.assertEqual(
            [r["customer_number"] for r in rows], [901, 902, 903]
        )
        lasts = self._last_weights()
        self.assertEqual(
            sorted(lasts), [901, 902, 903]
        )

    async def test_never_calls_read_scale(self):
        with mock.patch.object(
            bot_module, "read_scale", side_effect=AssertionError("read_scale must not be called")
        ) as fake_scale:
            upd = _FakeUpdate("/test")
            await bot_module.test_cmd(upd, _FakeContext())
        fake_scale.assert_not_called()
        self.assertEqual(len(self._captures()), 3)

    async def test_testclear_removes_only_test_rows(self):
        self._seed_real_capture()
        await bot_module.test_cmd(_FakeUpdate("/test"), _FakeContext())
        self.assertEqual(len(self._captures()), 4)
        upd = _FakeUpdate("/testclear")
        await bot_module.testclear_cmd(upd, _FakeContext())
        self.assertEqual(upd.message.replies, ["Cleared 3 test captures."])
        rows = self._captures()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["customer_number"], 16)
        lasts = self._last_weights()
        self.assertEqual(lasts, {16: 340})

    async def test_testclear_with_nothing_is_harmless_noop(self):
        self._seed_real_capture()
        upd = _FakeUpdate("/testclear")
        await bot_module.testclear_cmd(upd, _FakeContext())
        self.assertEqual(upd.message.replies, ["No test captures to clear."])
        rows = self._captures()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["customer_number"], 16)
        self.assertEqual(self._last_weights(), {16: 340})

    async def test_disallowed_chat_test_writes_nothing(self):
        self._seed_real_capture()
        upd = _FakeUpdate("/test")
        await bot_module.test_cmd(upd, _FakeContext(allowed_ids={999}))
        self.assertEqual(upd.message.replies, [])
        rows = self._captures()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["customer_number"], 16)
        self.assertEqual(self._last_weights(), {16: 340})

    async def test_disallowed_chat_testclear_writes_nothing(self):
        self._seed_real_capture()
        await bot_module.test_cmd(_FakeUpdate("/test"), _FakeContext())
        self.assertEqual(len(self._captures()), 4)
        upd = _FakeUpdate("/testclear")
        await bot_module.testclear_cmd(upd, _FakeContext(allowed_ids={999}))
        self.assertEqual(upd.message.replies, [])
        self.assertEqual(len(self._captures()), 4)
        self.assertEqual(
            sorted(self._last_weights()), [16, 901, 902, 903]
        )

    async def test_board_labels_test_rows_not_real_rows(self):
        self._seed_real_capture()
        await bot_module.test_cmd(_FakeUpdate("/test"), _FakeContext())
        upd = _FakeUpdate("/board")
        await bot_module.board(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        reply = upd.message.replies[0]
        self.assertIn("TEST Customer 901", reply)
        self.assertIn("TEST Customer 902", reply)
        self.assertIn("TEST Customer 903", reply)
        self.assertEqual(reply.count("TEST"), 3)
        # The real row carries no TEST marker, and the delivery tag
        # still shows on the 902 row.
        self.assertIn("Customer 16 — Feed 7 Net 130.0 lb", reply)
        self.assertNotIn("TEST Customer 16", reply)
        self.assertIn("TEST Customer 902 — Feed 7 Net 80.0 lb — DELIVERY", reply)

    async def test_help_lists_test_commands(self):
        upd = _FakeUpdate("/help")
        await bot_module.help_cmd(upd, _FakeContext())
        self.assertEqual(len(upd.message.replies), 1)
        reply = upd.message.replies[0]
        self.assertIn("/test - add test captures for customers 901-903", reply)
        self.assertIn("/testclear - clear test captures for customers 901-903", reply)


if __name__ == "__main__":
    unittest.main()
