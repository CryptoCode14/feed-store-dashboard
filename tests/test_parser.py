"""Parser + capture-flow tests (stdlib only — no token, no scale, no network).

Run:  python3 -m unittest discover -s tests -v
Covers the rules in telegram/parser.py and lib/voice.ts (same rules, same
words): ambiguous sixteen/sixty pairs are flagged, never guessed — the
choice the user taps/sends is the number that gets used.
Also covers the Pi local API capture/delete/re-chain endpoint:
Customer 16 three captures (nets 130/145/125, total 400), delete the
middle capture -> re-chained net 270, and a re-capture after a delete
must still pass the #11 gate (full must be above the new last weight).
"""

import asyncio
import json
import os
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "telegram"))
sys.path.insert(0, str(REPO / "pi"))

from parser import net_weight, parse_command  # noqa: E402
from local_api import parse_scale_line, Handler  # noqa: E402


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

    def test_customer_seven_word_parses(self):
        # The customer regex was capped at sixteen..ninety, so
        # "customer seven" asked "Which customer?" for a customer the
        # user had already named. Same for every word below sixteen.
        p = parse_command("customer seven feed 7 capture")
        self.assertEqual(p["customer_number"], 7)
        self.assertEqual(p["feed_number"], 7)
        self.assertEqual(p["action"], "full")
        self.assertIsNone(p["question"])
        self.assertEqual(parse_command("customer one feed 7 tare")["customer_number"], 1)

    def test_customer_sixty_seven_compound_is_67_not_60(self):
        p = parse_command("customer sixty seven feed 7 capture")
        self.assertEqual(p["customer_number"], 67)
        self.assertIsNone(p["ambiguous"])
        # Transcript noise — double space, hyphen — must not break the
        # compound back into a bare tens word (60).
        self.assertEqual(
            parse_command("customer sixty  seven feed 7 capture")["customer_number"], 67
        )
        self.assertEqual(
            parse_command("customer sixty-seven feed 7 capture")["customer_number"], 67
        )

    def test_bare_leading_word_number_parses_and_flags(self):
        # A voice transcript gives "sixteen 7 capture", not digits.
        p = parse_command("sixteen 7 capture")
        self.assertEqual(p["customer_number"], 16)
        self.assertEqual(p["feed_number"], 7)
        self.assertEqual(p["ambiguous"], "Did you say sixteen or sixty?")
        self.assertEqual(p["ambiguous_field"], "customer")
        p = parse_command("sixty 7 capture")
        self.assertEqual(p["customer_number"], 60)
        self.assertEqual(p["ambiguous"], "Did you say sixteen or sixty?")

    def test_two_word_lead_falls_through_instead_of_guessing(self):
        # "sixty seven 7 capture" is customer 67 — splitting it into
        # customer 60 / feed 7 would capture the wrong customer. Ask.
        p = parse_command("sixty seven 7 capture")
        self.assertIsNone(p["customer_number"])
        self.assertEqual(p["question"], "Which customer?")
        p = parse_command("one hundred 7 capture")
        self.assertIsNone(p["customer_number"])
        self.assertEqual(p["question"], "Which customer?")

    # Pass 90 (§104): feed NAMES resolve — a clerk types "cracked corn",
    # not "feed 7". The parser routing is unchanged here (an action-less
    # complete order still asks "Tare or full weight?" at this level);
    # the front panel overrides that question, not the parser.
    def test_all_feed_names_resolve(self):
        names = [
            ("cracked corn", 7),
            ("barley", 8),
            ("layer pellets", 9),
            ("sweet feed", 10),
            ("alfalfa pellets", 11),
        ]
        for name, num in names:
            with self.subTest(name=name):
                p = parse_command(f"customer 16 {name} 100 pounds")
                self.assertEqual(p["customer_number"], 16)
                self.assertEqual(p["feed_number"], num)
                self.assertEqual(p["quantity_lb"], 100)

    def test_customer_41_wants_cracked_corn(self):
        p = parse_command("Customer 41 wants 200 pounds of cracked corn")
        self.assertEqual(p["customer_number"], 41)
        self.assertEqual(p["feed_number"], 7)
        self.assertEqual(p["quantity_lb"], 200)

    def test_sweet_feed_quantity_is_not_a_feed_number(self):
        # "feed 200" inside "sweet feed 200 pounds" used to parse feed 200.
        p = parse_command("customer 16 sweet feed 200 pounds")
        self.assertEqual(p["customer_number"], 16)
        self.assertEqual(p["feed_number"], 10)
        self.assertEqual(p["quantity_lb"], 200)

    def test_number_and_name_agree(self):
        p = parse_command("customer 16 feed 7 cracked corn 400 pounds")
        self.assertEqual(p["feed_number"], 7)
        self.assertEqual(p["quantity_lb"], 400)

    def test_name_wins_on_contradiction(self):
        # "feed 8 cracked corn" names feed 7 by name; the name is the intent.
        p = parse_command("customer 16 feed 8 cracked corn")
        self.assertEqual(p["feed_number"], 7)

    def test_name_settles_feed_so_no_ambiguity_flag(self):
        p = parse_command("customer 16 feed sixteen cracked corn capture")
        self.assertEqual(p["feed_number"], 7)
        self.assertIsNone(p["ambiguous"])

    # Pass 91 (§105): single-word feed shorthands — see the ambiguity
    # table in §105. A word resolves ONLY when it maps to exactly one feed.
    def test_accepted_shorthands_resolve(self):
        shorthands = [
            ("corn", 7),
            ("cracked", 7),
            ("layer", 9),
            ("sweet", 10),
            ("alfalfa", 11),
        ]
        for word, num in shorthands:
            with self.subTest(word=word):
                p = parse_command(f"customer 16 {word} 100 pounds")
                self.assertEqual(p["customer_number"], 16)
                self.assertEqual(p["feed_number"], num)
                self.assertEqual(p["quantity_lb"], 100)
        # A shorthand works on the weigh path too, not just orders.
        weigh = parse_command("customer 16 corn capture")
        self.assertEqual(weigh["feed_number"], 7)
        self.assertEqual(weigh["action"], "full")
        self.assertIsNone(weigh["question"])

    def test_shorthand_wins_on_contradiction(self):
        p = parse_command("customer 16 feed 8 corn")
        self.assertEqual(p["feed_number"], 7)

    def test_shorthand_settles_feed_so_no_ambiguity_flag(self):
        p = parse_command("customer 16 feed sixteen corn capture")
        self.assertEqual(p["feed_number"], 7)
        self.assertIsNone(p["ambiguous"])

    def test_pellets_does_not_resolve(self):
        # Pass 92 (§106): "pellets" still does not resolve — it names two
        # feeds — but now it asks WHICH pellets and carries the
        # candidates, instead of the generic question. The order variant
        # used to ask "Tare or full weight?", the capture variant
        # "Which feed?".
        p = parse_command("customer 16 pellets 200 pounds")
        self.assertIsNone(p["feed_number"])
        self.assertEqual(p["question"], "Which pellets: Layer or Alfalfa?")
        self.assertEqual(p["feed_candidates"], [9, 11])
        p = parse_command("customer 16 pellets capture")
        self.assertIsNone(p["feed_number"])
        self.assertEqual(p["question"], "Which pellets: Layer or Alfalfa?")
        self.assertEqual(p["feed_candidates"], [9, 11])

    def test_pellets_with_no_customer_asks_customer_first(self):
        # Candidates ride along, so the question can surface once the
        # customer is answered instead of dropping the word.
        p = parse_command("pellets 200 pounds")
        self.assertIsNone(p["customer_number"])
        self.assertEqual(p["question"], "Which customer?")
        self.assertEqual(p["feed_candidates"], [9, 11])
        p = parse_command("pellets capture")
        self.assertEqual(p["question"], "Which customer?")
        self.assertEqual(p["feed_candidates"], [9, 11])

    def test_pellets_with_tare_asks_which_pellets(self):
        # Before Pass 92 a tare variant asked nothing at all and would
        # have approved TARE with no feed line.
        p = parse_command("customer 16 pellets tare")
        self.assertIsNone(p["feed_number"])
        self.assertEqual(p["action"], "tare")
        self.assertEqual(p["question"], "Which pellets: Layer or Alfalfa?")
        self.assertEqual(p["feed_candidates"], [9, 11])

    def test_full_pellet_name_settles_feed_no_candidates(self):
        p = parse_command("customer 16 layer pellets 200 pounds")
        self.assertEqual(p["feed_number"], 9)
        self.assertIsNone(p["feed_candidates"])
        p = parse_command("customer 16 alfalfa pellets 200 pounds")
        self.assertEqual(p["feed_number"], 11)
        self.assertIsNone(p["feed_candidates"])

    def test_stated_feed_number_settles_feed_no_candidates(self):
        # "feed 8 pellets": the explicit number wins, the stray word is
        # not an ambiguity.
        p = parse_command("customer 16 feed 8 pellets 200 pounds")
        self.assertEqual(p["feed_number"], 8)
        self.assertIsNone(p["feed_candidates"])
        self.assertEqual(p["question"], "Tare or full weight?")

    def test_bare_feed_and_zero_match_word_do_not_resolve(self):
        # "feed" is the numeric keyword and matches every feed; "mash"
        # matches none. Both stay unresolved. Pass 93 (§107): the
        # zero-match word now asks "Which feed?" — feed is asked before
        # action — instead of the old "Tare or full weight?".
        p = parse_command("customer 16 feed capture")
        self.assertIsNone(p["feed_number"])
        self.assertEqual(p["question"], "Which feed?")
        p = parse_command("customer 16 mash 200 pounds")
        self.assertIsNone(p["feed_number"])
        self.assertEqual(p["question"], "Which feed?")

    # Pass 93 (§107): feed is asked BEFORE action — "customer 16 400
    # pounds" asks "Which feed?" instead of assuming weigh intent.
    def test_feed_asked_before_action(self):
        for text in (
            "customer 16 400 pounds",
            "customer 16 order 400 pounds",
            "customer 16",
            "customer 16 mash 200 pounds",
        ):
            with self.subTest(text=text):
                p = parse_command(text)
                self.assertIsNone(p["feed_number"])
                self.assertEqual(p["question"], "Which feed?")
        # A tare with no feed asks too — before, it asked nothing and
        # would have approved with no feed line.
        p = parse_command("customer 16 tare")
        self.assertEqual(p["question"], "Which feed?")
        # Once the feed is known the action question still follows.
        p = parse_command("customer 16 feed 7")
        self.assertEqual(p["question"], "Tare or full weight?")
        # Complete weigh sentences still ask nothing.
        self.assertIsNone(parse_command("16 7 capture")["question"])
        self.assertIsNone(parse_command("customer 42 feed 7 tare")["question"])

    def test_bare_lead_pounds_is_quantity_not_feed(self):
        # "16 400 pounds": the second number is the quantity — before,
        # the bare lead took 400 as the feed and approved a phantom
        # Feed 400 with no question at all.
        p = parse_command("16 400 pounds")
        self.assertEqual(p["customer_number"], 16)
        self.assertIsNone(p["feed_number"])
        self.assertEqual(p["quantity_lb"], 400)
        self.assertEqual(p["question"], "Which feed?")
        # "16 7 capture" still reads the second number as the feed.
        p = parse_command("16 7 capture")
        self.assertEqual(p["feed_number"], 7)
        self.assertIsNone(p["question"])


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

class TestAllowedChatIds(unittest.TestCase):
    """get_allowed_chat_ids fails closed: unset or empty answers nobody."""

    def setUp(self):
        self._saved = os.environ.pop("ALLOWED_CHAT_IDS", None)
        import bot as bot_module

        self.bot = bot_module

    def tearDown(self):
        if self._saved is None:
            os.environ.pop("ALLOWED_CHAT_IDS", None)
        else:
            os.environ["ALLOWED_CHAT_IDS"] = self._saved

    def test_unset_is_fail_closed(self):
        os.environ.pop("ALLOWED_CHAT_IDS", None)
        self.assertEqual(self.bot.get_allowed_chat_ids(), set())

    def test_empty_is_fail_closed(self):
        os.environ["ALLOWED_CHAT_IDS"] = ""
        self.assertEqual(self.bot.get_allowed_chat_ids(), set())

    def test_numbers_parsed_non_numbers_ignored(self):
        os.environ["ALLOWED_CHAT_IDS"] = "1, 2, nope"
        self.assertEqual(self.bot.get_allowed_chat_ids(), {1, 2})


class TestLocalApiCapture(unittest.TestCase):
    """POST /api/capture: a tare with no feed asks "Which feed?" instead
    of saving (Pass 93, §107); a tare with a feed saves and its reply
    must not print 'None'."""

    def _start_server(self):
        import local_api

        with tempfile.TemporaryDirectory() as td:
            local_api.DB_PATH = str(Path(td) / "api.db")
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            port = server.server_address[1]
            threading.Thread(target=server.serve_forever, daemon=True).start()
            return server, port, local_api

    def test_tare_without_feed_has_no_none_in_reply(self):
        server, port, local_api = self._start_server()
        try:
            local_api._latest["weight_lb"] = 210.0
            local_api._latest["stable"] = True
            local_api._latest["updated_at"] = __import__("time").time()
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            # Pass 93 (§107): a tare with no feed no longer saves at all
            # — it asks "Which feed?" — so there is no reply to print
            # 'None' in, and nothing is saved.
            conn.request(
                "POST",
                "/api/capture",
                body=json.dumps({"text": "customer 16 tare"}),
                headers={"Content-Type": "application/json"},
            )
            resp = conn.getresponse()
            data = json.loads(resp.read())
            self.assertEqual(data, {"question": "Which feed?"})
            self.assertNotIn("None", json.dumps(data))
            conn.close()
            # The feed-complete tare still saves, and its reply still
            # carries no 'None'.
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request(
                "POST",
                "/api/capture",
                body=json.dumps({"text": "customer 16 feed 7 tare"}),
                headers={"Content-Type": "application/json"},
            )
            resp = conn.getresponse()
            data = json.loads(resp.read())
            self.assertIn("reply", data)
            self.assertNotIn("None", data["reply"])
            self.assertIn("Tare saved for Customer 16", data["reply"])
        finally:
            server.shutdown()

    def test_non_dict_json_returns_400_not_dropped_connection(self):
        # A JSON list/string/number parses fine but has no .get — it used
        # to raise AttributeError out of the handler and drop the
        # tablet's connection with no answer at all.
        server, port, local_api = self._start_server()
        try:
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request(
                "POST", "/api/capture", body="[1, 2]",
                headers={"Content-Type": "application/json"},
            )
            resp = conn.getresponse()
            self.assertEqual(resp.status, 400)
            self.assertIn("JSON object", json.loads(resp.read())["error"])
            conn.close()
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request(
                "DELETE", "/api/capture", body='"hello"',
                headers={"Content-Type": "application/json"},
            )
            resp = conn.getresponse()
            self.assertEqual(resp.status, 400)
            self.assertIn("JSON object", json.loads(resp.read())["error"])
            conn.close()
        finally:
            server.shutdown()

    def test_db_error_returns_500_not_a_dropped_connection(self):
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
                    # Pass 93 (§107): "customer 16 tare" would ask
                    # "Which feed?" (200) before touching the DB, so the
                    # DB-error path needs a feed-complete tare.
                    body=json.dumps({"text": "customer 16 feed 7 tare"}),
                    headers={"Content-Type": "application/json"},
                )
                resp = conn.getresponse()
                data = json.loads(resp.read())
                self.assertEqual(resp.status, 500)
                self.assertIn("error", data)
                self.assertIn("database", data["error"])
            finally:
                server.shutdown()


class TestLocalApiDeleteRechain(unittest.TestCase):
    """DELETE /api/capture: Customer 16 re-chain coverage on the Pi.

    Three captures (nets 130/145/125, total 400), delete the middle
    capture -> Feed 9 re-nets to 270 (610 - 340), last_weight stays 610,
    and a re-capture after delete still passes the #11 gate.
    """

    def _start_server(self):
        import local_api

        with tempfile.TemporaryDirectory() as td:
            local_api.DB_PATH = str(Path(td) / "chain.db")
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            port = server.server_address[1]
            threading.Thread(target=server.serve_forever, daemon=True).start()
            return server, port, local_api

    def _capture(self, port, local_api, text, weight, stable=True):
        local_api._latest["weight_lb"] = weight
        local_api._latest["stable"] = stable
        local_api._latest["updated_at"] = __import__("time").time()
        conn = HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request(
            "POST",
            "/api/capture",
            body=json.dumps({"text": text}),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        return json.loads(resp.read())

    def _delete(self, port, local_api, customer_number, feed_number):
        conn = HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request(
            "DELETE",
            "/api/capture",
            body=json.dumps({"customer_number": customer_number, "feed_number": feed_number}),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        return resp.status, json.loads(resp.read())

    def test_customer_16_delete_middle_rechains_to_270(self):
        server, port, local_api = self._start_server()
        try:
            # Tare 210, then 340/485/610 -> nets 130/145/125, total 400.
            # Pass 93 (§107): the tare needs its feed named, or the
            # capture asks "Which feed?" and saves nothing.
            self._capture(port, local_api, "customer 16 feed 7 tare", 210)
            r1 = self._capture(port, local_api, "customer 16 feed 7 capture", 340)
            r2 = self._capture(port, local_api, "customer 16 feed 8 capture", 485)
            r3 = self._capture(port, local_api, "customer 16 feed 9 capture", 610)
            self.assertEqual(r1["net_lb"], 130)
            self.assertEqual(r2["net_lb"], 145)
            self.assertEqual(r3["net_lb"], 125)

            # Delete the middle capture (Feed 8).
            status, data = self._delete(port, local_api, 16, 8)
            self.assertEqual(status, 200)
            self.assertEqual(data["remaining"], 2)
            self.assertEqual(data["total_net_lb"], 400)

            # Feed 9 re-nets to 270 (610 - 340), last_weight stays 610.
            import sqlite3
            conn = sqlite3.connect(local_api.DB_PATH)
            row = conn.execute(
                "SELECT net, tare, full_weight FROM captures WHERE customer_number = 16 AND feed_number = 9"
            ).fetchone()
            conn.close()
            self.assertIsNotNone(row)
            self.assertEqual(row[0], 270)
            self.assertEqual(row[1], 340)
            self.assertEqual(row[2], 610)
            conn2 = sqlite3.connect(local_api.DB_PATH)
            lw = conn2.execute(
                "SELECT last_weight FROM last_weight WHERE customer_number = 16"
            ).fetchone()
            conn2.close()
            self.assertEqual(lw[0], 610)

            # Re-capture after delete must still pass the #11 gate:
            # full must be above the new last weight (610). 620 is OK.
            r4 = self._capture(port, local_api, "customer 16 feed 10 capture", 620)
            self.assertEqual(r4["net_lb"], 10)
            # And a full at or below 610 is rejected.
            r5 = self._capture(port, local_api, "customer 16 feed 11 capture", 610)
            self.assertIn("error", r5)
            self.assertIn("not above the last weight", r5["error"])
        finally:
            server.shutdown()

    def test_delete_only_capture_drops_stale_last_weight(self):
        # Delete the only capture: last_weight must go with the chain, or
        # the next full for the same barrel fails the #11 gate on a dead
        # number (340) and nothing tells the worker to re-tare.
        server, port, local_api = self._start_server()
        try:
            # Pass 93 (§107): the tare needs its feed named, or the
            # capture asks "Which feed?" and saves nothing.
            self._capture(port, local_api, "customer 16 feed 7 tare", 210)
            r1 = self._capture(port, local_api, "customer 16 feed 7 capture", 340)
            self.assertEqual(r1["net_lb"], 130)
            status, data = self._delete(port, local_api, 16, 7)
            self.assertEqual(status, 200)
            self.assertEqual(data["remaining"], 0)
            import sqlite3
            conn = sqlite3.connect(local_api.DB_PATH)
            lw = conn.execute(
                "SELECT last_weight FROM last_weight WHERE customer_number = 16"
            ).fetchone()
            conn.close()
            self.assertIsNone(lw)
            r2 = self._capture(port, local_api, "customer 16 feed 7 capture", 340)
            self.assertIn("error", r2)
            self.assertIn("tare first", r2["error"])
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main()
