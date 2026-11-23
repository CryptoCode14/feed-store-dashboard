"""Parser + capture-flow tests (stdlib only — no token, no scale, no network).

Run:  python3 -m unittest discover -s tests -v
Covers the rules in telegram/parser.py and lib/voice.ts (same rules, same
words): ambiguous sixteen/sixty pairs are flagged, never guessed — the
choice the user taps/sends is the number that gets used.
"""

import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "telegram"))
sys.path.insert(0, str(REPO / "pi"))

from parser import net_weight, parse_command  # noqa: E402
from local_api import parse_scale_line  # noqa: E402


class TestParseCommand(unittest.TestCase):
    def test_digits_exact(self):
        p = parse_command("16 7 capture")
        self.assertEqual(p["customer_number"], 16)
        self.assertEqual(p["feed_number"], 7)
        self.assertEqual(p["action"], "full")
        self.assertIsNone(p["ambiguous"])
        self.assertIsNone(p["question"])

    def test_words_exact(self):
        p = parse_command("customer 16 feed 7 400 pounds")
        self.assertEqual(p["customer_number"], 16)
        self.assertEqual(p["feed_number"], 7)
        self.assertEqual(p["quantity_lb"], 400)
        self.assertEqual(p["question"], "Tare or full weight?")

    def test_customer_sixteen_is_ambiguous_not_guessed(self):
        # "sixteen" must be flagged; the parser keeps its first guess in
        # customer_number, but the ambiguous flag is what the UI/bot acts
        # on — the choice (16 or 60) overwrites it. See test_flow below.
        p = parse_command("customer sixteen feed 7 capture")
        self.assertEqual(p["ambiguous"], "Did you say sixteen or sixty?")
        self.assertEqual(p["ambiguous_field"], "customer")
        self.assertEqual(p["ambiguous_options"], [16, 60])

    def test_feed_sixteen_is_ambiguous(self):
        # Feed words were capped at eleven, so "feed sixteen" silently
        # dropped the word and asked "Which feed?" instead of flagging it.
        p = parse_command("customer 16 feed sixteen capture")
        self.assertEqual(p["feed_number"], 16)
        self.assertEqual(p["ambiguous"], "Did you say sixteen or sixty?")
        self.assertEqual(p["ambiguous_field"], "feed")
        self.assertEqual(p["ambiguous_options"], [16, 60])

    def test_feed_sixty_seven_words(self):
        p = parse_command("customer 16 feed seventy capture")
        self.assertEqual(p["ambiguous"], "Did you say seventeen or seventy?")
        self.assertEqual(p["ambiguous_field"], "feed")

    def test_sixty_pounds_is_a_quantity_not_ambiguous(self):
        p = parse_command("customer 16 feed 7 sixty pounds")
        self.assertIsNone(p["ambiguous"])

    def test_bare_sixteen_is_ambiguous_customer(self):
        p = parse_command("sixteen")
        self.assertEqual(p["ambiguous"], "Did you say sixteen or sixty?")
        self.assertEqual(p["ambiguous_field"], "customer")

    def test_delivery_and_tare(self):
        p = parse_command("customer 16 feed 7 tare for delivery")
        self.assertTrue(p["delivery"])
        self.assertEqual(p["action"], "tare")

    def test_missing_customer_asks_one_question(self):
        self.assertEqual(parse_command("feed 7 capture")["question"], "Which customer?")

    def test_missing_feed_asks_one_question(self):
        self.assertEqual(
            parse_command("customer 16 capture")["question"], "Which feed?"
        )

    def test_unknown_feed_word_not_silently_dropped(self):
        # A feed word outside the known list still parses as a number so
        # the bot can reject it plainly ("not on the list") instead of
        # asking "Which feed?" for a feed the user already gave.
        p = parse_command("customer 16 feed ninety capture")
        self.assertEqual(p["feed_number"], 90)


class TestNetWeight(unittest.TestCase):
    def test_customer_16_example(self):
        # Terminology sheet, locked: tare 210 -> 340/485/610.
        self.assertEqual(net_weight(340, 210), 130)
        self.assertEqual(net_weight(485, 340), 145)
        self.assertEqual(net_weight(610, 485), 125)


class TestParseScaleLine(unittest.TestCase):
    def test_bare_number(self):
        self.assertEqual(parse_scale_line("340"), 340.0)

    def test_lb_suffix(self):
        self.assertEqual(parse_scale_line("NET 340 lb"), 340.0)

    def test_kg_converts(self):
        self.assertAlmostEqual(parse_scale_line("340 kg"), 749.57, places=2)

    def test_garbage_is_none(self):
        self.assertIsNone(parse_scale_line("ERR"))
        self.assertIsNone(parse_scale_line(""))


class _FakeMessage:
    def __init__(self):
        self.replies = []
        self.text = ""

    async def reply_text(self, text):
        self.replies.append(text)


class _FakeUpdate:
    def __init__(self, text):
        self.message = _FakeMessage()
        self.message.text = text
        self.effective_chat = type("C", (), {"id": 1})()


class _FakeContext:
    def __init__(self):
        self.user_data = {}
        self.bot_data = {"allowed_ids": None}
        self.args = []


class TestAmbiguousFlow(unittest.IsolatedAsyncioTestCase):
    """run_parse_flow: the 16/60 choice is the number that gets used,
    and any other number is NOT accepted as the answer."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["FEEDSTORE_DB"] = str(Path(self.tmp.name) / "t.db")
        os.environ["SIMULATED_WEIGHT"] = "340"
        import bot as bot_module

        self.bot = bot_module
        self.bot.init_db(os.environ["FEEDSTORE_DB"])

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)
        os.environ.pop("SIMULATED_WEIGHT", None)

    async def _send(self, ctx, text):
        upd = _FakeUpdate(text)
        await self.bot.run_parse_flow(upd, ctx, text)
        return upd.message.replies

    async def test_sixty_choice_is_used_not_the_guess(self):
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer sixteen feed 7 capture")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        replies = await self._send(ctx, "60")
        # Customer 60 has no tare saved: the bot must ask for the tare
        # for customer 60 — proving the choice (60), not the guess (16),
        # is the customer on the order.
        self.assertTrue(any("tare first" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_wrong_number_is_not_accepted_as_the_choice(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer sixteen feed 7 capture")
        replies = await self._send(ctx, "17")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "ambiguous")

    async def test_cancel_clears_the_pending_order(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer sixteen feed 7 capture")
        self.assertEqual(ctx.user_data.get("awaiting"), "ambiguous")
        upd = _FakeUpdate("/cancel")
        await self.bot.cancel_cmd(upd, ctx)
        self.assertNotIn("pending", ctx.user_data)
        self.assertNotIn("awaiting", ctx.user_data)
        self.assertTrue(any("cancel" in r.lower() for r in upd.message.replies))

    async def test_customer_16_full_capture_flow(self):
        ctx = _FakeContext()
        os.environ["SIMULATED_WEIGHT"] = "210"
        replies = await self._send(ctx, "16 7 tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        os.environ["SIMULATED_WEIGHT"] = "340"
        replies = await self._send(ctx, "16 7 capture")
        self.assertTrue(any("Net 130 lb" in r for r in replies))


    async def test_full_equal_to_last_is_rejected(self):
        ctx = _FakeContext()
        os.environ["SIMULATED_WEIGHT"] = "210"
        await self._send(ctx, "16 7 tare")
        os.environ["SIMULATED_WEIGHT"] = "210"
        replies = await self._send(ctx, "16 7 capture")
        self.assertTrue(any("not above the last weight" in r for r in replies))

class TestLocalApiCapture(unittest.TestCase):
    """POST /api/capture: a tare with no feed must not print 'None'."""

    def test_tare_without_feed_has_no_none_in_reply(self):
        import json
        import tempfile
        import threading
        from http.client import HTTPConnection
        from local_api import Handler
        from http.server import ThreadingHTTPServer

        # Keep the test off the Pi's real DB path (/opt/feedstore/…).
        import local_api

        with tempfile.TemporaryDirectory() as td:
            local_api.DB_PATH = str(Path(td) / "api.db")
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            port = server.server_address[1]
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                local_api._latest["weight_lb"] = 210.0
                local_api._latest["stable"] = True
                local_api._latest["updated_at"] = __import__("time").time()
                conn = HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(
                    "POST",
                    "/api/capture",
                    body=json.dumps({"text": "customer 16 tare"}),
                    headers={"Content-Type": "application/json"},
                )
                resp = conn.getresponse()
                data = json.loads(resp.read())
                self.assertIn("reply", data)
                self.assertNotIn("None", data["reply"])
                self.assertIn("Tare saved for Customer 16", data["reply"])
            finally:
                server.shutdown()

    def test_db_error_returns_500_not_a_dropped_connection(self):
        # A DB path that cannot be opened (parent is a file, not a dir)
        # must get an HTTP 500 with a plain-words error, not a dropped
        # connection with no response.
        import json
        import tempfile
        import threading
        from http.client import HTTPConnection
        from local_api import Handler
        from http.server import ThreadingHTTPServer

        import local_api

        with tempfile.TemporaryDirectory() as td:
            blocker = Path(td) / "blocker"
            blocker.write_text("not a dir")
            local_api.DB_PATH = str(blocker / "api.db")
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            port = server.server_address[1]
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                local_api._latest["weight_lb"] = 210.0
                local_api._latest["stable"] = True
                local_api._latest["updated_at"] = __import__("time").time()
                conn = HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(
                    "POST",
                    "/api/capture",
                    body=json.dumps({"text": "customer 16 tare"}),
                    headers={"Content-Type": "application/json"},
                )
                resp = conn.getresponse()
                data = json.loads(resp.read())
                self.assertEqual(resp.status, 500)
                self.assertIn("error", data)
                self.assertIn("database", data["error"])
            finally:
                server.shutdown()


if __name__ == "__main__":
    unittest.main()
