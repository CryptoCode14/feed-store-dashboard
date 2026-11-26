"""Multi-turn run_parse_flow tests for the Telegram bot (stdlib only —
no token, no Telegram network, no services started).

Run:  .venv/bin/python -m unittest discover -s tests -v
Covers the turn-by-turn flow in telegram/bot.py run_parse_flow, which the
parser tests (test_parser.py) and the Pi API tests (test_local_api.py) do
not reach: the bot keeps the partial order in context.user_data["pending"]
and the pending question in ["awaiting"], so each message either completes
the order, answers the pending question, or starts a new one.

The flow is driven directly with minimal fakes (a _FakeUpdate carrying a
reply_text recorder and a _FakeContext carrying user_data), the same shape
test_parser.py already uses for its TestAmbiguousFlow. The scale is the
SIMULATED_WEIGHT env var; the DB is a temp file per test.
"""

import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "telegram"))

import bot as bot_module  # noqa: E402


class _FakeMessage:
    def __init__(self):
        self.replies = []
        self.markups = []
        self.text = ""

    async def reply_text(self, text, reply_markup=None):
        self.replies.append(text)
        self.markups.append(reply_markup)


class _FakeCallbackQuery:
    def __init__(self, data, message=None):
        self.data = data
        self.message = message
        self.answered = False
        self.markup_removed = False

    async def answer(self):
        self.answered = True

    async def edit_message_reply_markup(self, reply_markup=None):
        self.markup_removed = reply_markup is None


class _FakeCallbackUpdate:
    def __init__(self, query):
        self.callback_query = query
        self.effective_chat = type("C", (), {"id": 1})()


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


class TestBotParseFlow(unittest.IsolatedAsyncioTestCase):
    """run_parse_flow, turn by turn."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["FEEDSTORE_DB"] = str(Path(self.tmp.name) / "flow.db")
        os.environ["SIMULATED_WEIGHT"] = "340"
        self.bot = bot_module
        self.bot.init_db(os.environ["FEEDSTORE_DB"])

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("FEEDSTORE_DB", None)
        os.environ.pop("SIMULATED_WEIGHT", None)

    async def _send(self, ctx, text):
        upd = await self._send_upd(ctx, text)
        return upd.message.replies

    async def _send_upd(self, ctx, text):
        upd = _FakeUpdate(text)
        await self.bot.run_parse_flow(upd, ctx, text)
        return upd

    async def _tap(self, ctx, data, message=None):
        query = _FakeCallbackQuery(data, message=message)
        upd = _FakeCallbackUpdate(query)
        await self.bot.handle_pellets_callback(upd, ctx)
        return query

    def _set_weight(self, weight):
        os.environ["SIMULATED_WEIGHT"] = str(weight)

    async def _save_tare(self, ctx, customer=16, weight=210):
        self._set_weight(weight)
        replies = await self._send(ctx, f"{customer} 7 tare")
        self.assertTrue(
            any(f"Tare saved for Customer {customer}" in r for r in replies),
            f"tare setup failed: {replies}",
        )
        self._set_weight(340)

    # --- Ambiguous first: word answers must resolve, not loop (§76.1.1) ---

    async def test_word_sixty_resolves_to_customer_60(self):
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer sixteen")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        # The word answer, not just the digits: a voice transcript says
        # "sixty", and the bot must take it as 60 and move on.
        # Pass 93 (§107): resolving the customer now asks "Which feed?"
        # (feed before action), then the feed, then the action question.
        replies = await self._send(ctx, "sixty")
        self.assertFalse(any("sixteen or sixty" in r for r in replies))
        self.assertTrue(any("Which feed?" in r for r in replies))
        replies = await self._send(ctx, "feed 7")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 60" in r for r in replies))

    async def test_word_sixteen_resolves_to_customer_16(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer sixteen")
        replies = await self._send(ctx, "sixteen")
        self.assertFalse(any("sixteen or sixty" in r for r in replies))
        # Pass 93 (§107): feed is asked before action.
        self.assertTrue(any("Which feed?" in r for r in replies))
        replies = await self._send(ctx, "feed 7")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))

    async def test_digit_sixty_still_resolves(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer sixteen")
        replies = await self._send(ctx, "60")
        # Pass 93 (§107): feed is asked before action.
        self.assertTrue(any("Which feed?" in r for r in replies))
        replies = await self._send(ctx, "feed 7")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 60" in r for r in replies))

    async def test_wrong_number_and_garbage_are_reasked_not_taken(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer sixteen feed 7 capture")
        replies = await self._send(ctx, "17")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "ambiguous")
        replies = await self._send(ctx, "sixty seven")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "ambiguous")
        replies = await self._send(ctx, "banana")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "ambiguous")

    # --- Missing customer ---

    async def test_missing_customer_bare_number_completes(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        replies = await self._send(ctx, "feed 7 capture")
        self.assertTrue(any("Which customer?" in r for r in replies))
        replies = await self._send(ctx, "16")
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertTrue(any("Feed 7" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_fresh_customer_statement_keeps_pending_feed(self):
        # Front parity (Pass 50): a fresh "customer 16" fills the missing
        # slot, it does not clobber the pending order's feed.
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "feed 7 capture")
        replies = await self._send(ctx, "customer 16")
        self.assertTrue(any("Feed 7" in r for r in replies))
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_word_answer_to_which_customer_routes_through_ambiguity(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "feed 7 capture")
        replies = await self._send(ctx, "sixteen")
        # The bare word is ambiguous, so the bot asks — it must not take
        # the parser's first guess (16) silently.
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        replies = await self._send(ctx, "sixty")
        # Customer 60 has no tare saved: the reply proves the choice
        # (60), not the guess (16), is the customer on the order.
        self.assertTrue(any("tare first" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    # --- Missing feed ---

    async def test_missing_feed_bare_number_completes(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        replies = await self._send(ctx, "customer 16 capture")
        self.assertTrue(any("Which feed?" in r for r in replies))
        replies = await self._send(ctx, "7")
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertTrue(any("Feed 7" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_ambiguous_feed_word_answer_resolves_then_rejects(self):
        # Every ambiguous feed option (16/60, 17/70, ...) is outside the
        # known feeds 7-11, so resolution ends in "not on the list" — the
        # test proves the choice was applied (60, not the guess 16).
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer 16 feed sixteen capture")
        self.assertTrue(any("sixteen or sixty" in r for r in replies))
        replies = await self._send(ctx, "sixty")
        self.assertTrue(any("Feed 60 is not on the list" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)
        ctx = _FakeContext()
        await self._send(ctx, "customer 16 feed sixteen capture")
        replies = await self._send(ctx, "16")
        self.assertTrue(any("Feed 16 is not on the list" in r for r in replies))

    async def test_new_feed_value_overwrites_pending_feed(self):
        # Merge rule: a NEW explicit value fills the pending order — so a
        # restated feed replaces the old one, while a statement that
        # omits the feed (test_fresh_customer_statement_...) keeps it.
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "feed 7 capture")
        replies = await self._send(ctx, "customer 16 feed 8 capture")
        self.assertTrue(any("Feed 8" in r for r in replies))
        self.assertTrue(any("Net 130 lb" in r for r in replies))

    # --- Pass 93 (§107): feed asked before action ---

    async def test_customer_pounds_asks_feed_first_then_action_then_tare(self):
        # "customer 16 400 pounds" is genuinely ambiguous (order or
        # weigh) — it asks "Which feed?", not "Tare or full weight?".
        # The action question follows once the feed is known.
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer 16 400 pounds")
        self.assertTrue(any("Which feed?" in r for r in replies))
        self.assertFalse(any("Tare or full weight?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "feed")
        replies = await self._send(ctx, "feed 7")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "action")
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_tare_word_before_feed_reasks_feed_not_save(self):
        # A tare word with no feed must not save a feed-less tare: the
        # word is kept in pending, the feed is asked, and the tare
        # completes once the feed arrives.
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer 16")
        self.assertTrue(any("Which feed?" in r for r in replies))
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Which feed?" in r for r in replies))
        self.assertFalse(any("Tare saved" in r for r in replies))
        replies = await self._send(ctx, "feed 7")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    # --- Missing action ---

    async def test_missing_action_garbage_reasks_then_tare_completes(self):
        ctx = _FakeContext()
        replies = await self._send(ctx, "16 7")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        replies = await self._send(ctx, "banana")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "action")
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_missing_action_full_completes_capture(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "16 7")
        replies = await self._send(ctx, "full")
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    # --- Reject / dismiss: /cancel is the bot's dismiss path ---

    async def test_cancel_clears_pending_and_nothing_is_sent(self):
        ctx = _FakeContext()
        await self._send(ctx, "feed 7 capture")
        self.assertIn("pending", ctx.user_data)
        upd = _FakeUpdate("/cancel")
        await self.bot.cancel_cmd(upd, ctx)
        self.assertNotIn("pending", ctx.user_data)
        self.assertNotIn("awaiting", ctx.user_data)
        self.assertTrue(any("Cancelled" in r for r in upd.message.replies))
        # After cancel the next message starts fresh: a bare "16" asks
        # "Which customer?" instead of completing the cancelled order.
        replies = await self._send(ctx, "16")
        self.assertTrue(any("Which customer?" in r for r in replies))

    async def test_cancel_with_nothing_pending_says_so(self):
        ctx = _FakeContext()
        upd = _FakeUpdate("/cancel")
        await self.bot.cancel_cmd(upd, ctx)
        self.assertTrue(any("Nothing to cancel" in r for r in upd.message.replies))


    # --- Pass 94 (§108): bot pellets parity — "Which pellets: Layer or Alfalfa?" ---

    async def test_pellets_order_variant_asks_which_pellets(self):
        # "customer 16 pellets 200 pounds" asks WHICH pellets, not the
        # generic "Which feed?" and not the weigh question.
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer 16 pellets 200 pounds")
        self.assertTrue(any("Which pellets: Layer or Alfalfa?" in r for r in replies))
        self.assertFalse(any("Which feed?" in r for r in replies))
        self.assertFalse(any("Tare or full weight?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")

    async def test_pellets_layer_answer_then_tare_completes(self):
        # The order variant has no action word, so the bot asks the
        # action question once the feed is named — the same as typing
        # "customer 16 layer pellets 200 pounds" directly.
        ctx = _FakeContext()
        await self._send(ctx, "customer 16 pellets 200 pounds")
        replies = await self._send(ctx, "layer")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "action")
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertTrue(any("Next feed 9 ready" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_pellets_digit_nine_answers_feed_9(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "customer 16 pellets capture")
        replies = await self._send(ctx, "9")
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertTrue(any("Feed 9" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_pellets_word_eleven_answers_feed_11(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "customer 16 pellets capture")
        replies = await self._send(ctx, "eleven")
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertTrue(any("Feed 11" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_pellets_full_names_answer(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "customer 16 pellets capture")
        replies = await self._send(ctx, "layer pellets")
        self.assertTrue(any("Feed 9" in r for r in replies))
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "customer 16 pellets capture")
        replies = await self._send(ctx, "alfalfa pellets")
        self.assertTrue(any("Feed 11" in r for r in replies))

    async def test_pellets_garbage_and_wrong_number_are_reasked_not_taken(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer 16 pellets 200 pounds")
        for bad in ("banana", "7"):
            replies = await self._send(ctx, bad)
            self.assertTrue(
                any("Which pellets: Layer or Alfalfa?" in r for r in replies),
                f"{bad!r} was not re-asked: {replies}",
            )
            self.assertEqual(ctx.user_data.get("awaiting"), "pellets")
        # A NAMED feed still answers the question, front parity (§106):
        # the pellets question is a feed question, so "corn" completes
        # with feed 7 exactly as typing it on the front does. Only bare
        # numbers are held to the two candidates.
        replies = await self._send(ctx, "corn")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertTrue(any("Next feed 7 ready" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_pellets_tare_variant_completes_with_feed(self):
        # A tare word already in the sentence keeps its label: the
        # pellets answer completes the tare, it does not ask again.
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer 16 pellets tare")
        self.assertTrue(any("Which pellets: Layer or Alfalfa?" in r for r in replies))
        replies = await self._send(ctx, "alfalfa")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertTrue(any("Next feed 11 ready" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_pellets_missing_customer_asks_customer_first(self):
        # The candidates ride on pending: the customer is asked first,
        # the pellets question surfaces once the customer is answered.
        ctx = _FakeContext()
        replies = await self._send(ctx, "pellets 200 pounds")
        self.assertTrue(any("Which customer?" in r for r in replies))
        self.assertFalse(any("Which pellets" in r for r in replies))
        replies = await self._send(ctx, "16")
        self.assertTrue(any("Which pellets: Layer or Alfalfa?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")
        replies = await self._send(ctx, "layer")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))

    async def test_pellets_capture_for_delivery_completes(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        self._set_weight(340)
        replies = await self._send(ctx, "customer 16 pellets capture for delivery")
        self.assertTrue(any("Which pellets: Layer or Alfalfa?" in r for r in replies))
        replies = await self._send(ctx, "layer")
        self.assertTrue(any("For delivery" in r and "trailer" in r for r in replies), replies)
        self.assertTrue(any("Feed 9" in r for r in replies))
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            row = conn.execute(
                "SELECT delivery FROM captures WHERE customer_number = 16 AND feed_number = 9"
            ).fetchone()
        self.assertEqual(row[0], 1)

    async def test_pellets_word_while_feed_asked_switches_question(self):
        # "pellets" typed as the answer to the generic "Which feed?"
        # switches the question to the specific one.
        ctx = _FakeContext()
        replies = await self._send(ctx, "customer 16 400 pounds")
        self.assertTrue(any("Which feed?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "feed")
        replies = await self._send(ctx, "pellets")
        self.assertTrue(any("Which pellets: Layer or Alfalfa?" in r for r in replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")
        replies = await self._send(ctx, "layer")
        self.assertTrue(any("Tare or full weight?" in r for r in replies))

    async def test_pellets_explicit_feed_sentence_overrides(self):
        # An explicit keyword sentence while the pellets question is
        # pending still wins: "feed 8 capture" completes with feed 8.
        ctx = _FakeContext()
        await self._save_tare(ctx)
        await self._send(ctx, "customer 16 pellets capture")
        replies = await self._send(ctx, "feed 8 capture")
        self.assertTrue(any("Net 130 lb" in r for r in replies))
        self.assertTrue(any("Feed 8" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_pellets_cancel_clears_pellets_state(self):
        ctx = _FakeContext()
        await self._send(ctx, "customer 16 pellets 200 pounds")
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")
        upd = _FakeUpdate("/cancel")
        await self.bot.cancel_cmd(upd, ctx)
        self.assertNotIn("pending", ctx.user_data)
        self.assertNotIn("awaiting", ctx.user_data)
        replies = await self._send(ctx, "layer")
        # No pending order: "layer" alone is a fresh sentence with no
        # customer, so the customer is asked.
        self.assertTrue(any("Which customer?" in r for r in replies))

    # --- Pass 95 (§109): pellets inline keyboard — tap, don't type ---

    def _pellets_markup(self, upd):
        # The markup attached to the pellets question reply on this
        # update's message, or None if the question carried no keyboard.
        for reply, markup in zip(upd.message.replies, upd.message.markups):
            if "Which pellets: Layer or Alfalfa?" in reply:
                return markup
        return None

    async def test_keyboard_attached_to_pellets_question(self):
        ctx = _FakeContext()
        upd = await self._send_upd(ctx, "customer 16 pellets capture")
        markup = self._pellets_markup(upd)
        self.assertIsNotNone(markup, "pellets question carried no keyboard")
        rows = markup.inline_keyboard
        self.assertEqual(len(rows), 1)
        buttons = rows[0]
        self.assertEqual(
            [(b.text, b.callback_data) for b in buttons],
            [("Layer Pellets", "pellets:9"), ("Alfalfa Pellets", "pellets:11")],
        )

    async def test_generic_feed_question_has_no_keyboard(self):
        # The keyboard belongs to the pellets question only; the
        # generic "Which feed?" stays plain text.
        ctx = _FakeContext()
        upd = await self._send_upd(ctx, "customer 16")
        self.assertTrue(any("Which feed?" in r for r in upd.message.replies))
        self.assertTrue(all(m is None for m in upd.message.markups))

    async def test_tap_layer_completes_capture_like_typed_nine(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        upd = await self._send_upd(ctx, "customer 16 pellets capture")
        query = await self._tap(ctx, "pellets:9", message=upd.message)
        # The spinner clears: the query is answered, not left hanging.
        self.assertTrue(query.answered)
        # The dead buttons come off the question message.
        self.assertTrue(query.markup_removed)
        self.assertTrue(any("Net 130 lb" in r for r in upd.message.replies))
        self.assertTrue(any("Feed 9" in r for r in upd.message.replies))
        self.assertNotIn("pending", ctx.user_data)
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            row = conn.execute(
                "SELECT feed_number, net FROM captures WHERE customer_number = 16"
            ).fetchone()
        self.assertEqual((row[0], row[1]), (9, 130.0))

    async def test_tap_alfalfa_completes_tare_like_typed(self):
        ctx = _FakeContext()
        upd = await self._send_upd(ctx, "customer 16 pellets tare")
        query = await self._tap(ctx, "pellets:11", message=upd.message)
        self.assertTrue(query.answered)
        self.assertTrue(query.markup_removed)
        self.assertTrue(any("Tare saved for Customer 16" in r for r in upd.message.replies))
        self.assertTrue(any("Next feed 11 ready" in r for r in upd.message.replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_tap_order_variant_asks_action_then_tare(self):
        # The order variant has no action word: the tap names the feed
        # and the bot asks the action question, exactly as typed "9" does.
        ctx = _FakeContext()
        upd = await self._send_upd(ctx, "customer 16 pellets 200 pounds")
        query = await self._tap(ctx, "pellets:9", message=upd.message)
        self.assertTrue(query.answered)
        self.assertTrue(any("Tare or full weight?" in r for r in upd.message.replies))
        self.assertEqual(ctx.user_data.get("awaiting"), "action")
        replies = await self._send(ctx, "tare")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertTrue(any("Next feed 9 ready" in r for r in replies))
        self.assertNotIn("pending", ctx.user_data)

    async def test_stale_tap_after_completion_does_nothing(self):
        # Double-tap: the first tap completes the order and clears the
        # state; the second tap must not save a second capture or
        # restart anything.
        ctx = _FakeContext()
        await self._save_tare(ctx)
        upd = await self._send_upd(ctx, "customer 16 pellets capture")
        await self._tap(ctx, "pellets:9", message=upd.message)
        query2 = await self._tap(ctx, "pellets:9", message=upd.message)
        self.assertTrue(query2.answered)
        self.assertEqual(
            sum("no longer needed" in r for r in upd.message.replies), 1
        )
        self.assertNotIn("pending", ctx.user_data)
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            count = conn.execute(
                "SELECT COUNT(*) FROM captures WHERE customer_number = 16"
            ).fetchone()[0]
        self.assertEqual(count, 1)

    async def test_stale_tap_with_no_pending_orders_nothing(self):
        # The key stale property: a tap with no pending order must NOT
        # feed "9" into a fresh flow (that would ask "Which customer?"
        # and hijack the clerk's next message). It is ignored with one
        # plain-words line and the state stays empty.
        ctx = _FakeContext()
        message = _FakeMessage()
        query = await self._tap(ctx, "pellets:9", message=message)
        self.assertTrue(query.answered)
        self.assertEqual(
            message.replies,
            ["That choice is no longer needed. Send the order again if you still need it."],
        )
        self.assertFalse(any("Which customer?" in r for r in message.replies))
        self.assertNotIn("pending", ctx.user_data)
        self.assertNotIn("awaiting", ctx.user_data)

    async def test_stale_tap_wrong_digit_leaves_flow_intact(self):
        # A tap outside the candidates (pellets:7) is stale, and the
        # pending order is untouched: the typed answer still completes.
        ctx = _FakeContext()
        upd = await self._send_upd(ctx, "customer 16 pellets tare")
        query = await self._tap(ctx, "pellets:7", message=upd.message)
        self.assertTrue(query.answered)
        self.assertTrue(any("no longer needed" in r for r in upd.message.replies))
        # The question is still pending, so the buttons stay: stripping
        # them would leave the clerk at a step with no UI.
        self.assertFalse(query.markup_removed)
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")
        replies = await self._send(ctx, "layer")
        self.assertTrue(any("Tare saved for Customer 16" in r for r in replies))
        self.assertTrue(any("Next feed 9 ready" in r for r in replies))

    async def test_stale_tap_after_cancel_orders_nothing(self):
        ctx = _FakeContext()
        upd = await self._send_upd(ctx, "customer 16 pellets 200 pounds")
        cancel_upd = _FakeUpdate("/cancel")
        await self.bot.cancel_cmd(cancel_upd, ctx)
        self.assertNotIn("pending", ctx.user_data)
        query = await self._tap(ctx, "pellets:11", message=upd.message)
        self.assertTrue(query.answered)
        self.assertTrue(any("no longer needed" in r for r in upd.message.replies))
        self.assertNotIn("pending", ctx.user_data)
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            count = conn.execute("SELECT COUNT(*) FROM captures").fetchone()[0]
        self.assertEqual(count, 0)

    async def test_tap_with_no_message_does_not_crash(self):
        # The question message was deleted: there is nowhere to reply
        # and no flow to continue. The answered query is the reply.
        ctx = _FakeContext()
        await self._send(ctx, "customer 16 pellets 200 pounds")
        query = await self._tap(ctx, "pellets:9", message=None)
        self.assertTrue(query.answered)
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")

    async def test_tap_on_inaccessible_message_does_not_crash(self):
        # An old message Telegram reports as InaccessibleMessage has
        # no reply_text: the tap is ignored, not crashed on, and the
        # pending order is untouched.
        ctx = _FakeContext()
        await self._send(ctx, "customer 16 pellets 200 pounds")
        query = await self._tap(ctx, "pellets:9", message=object())
        self.assertTrue(query.answered)
        self.assertEqual(ctx.user_data.get("awaiting"), "pellets")

    async def test_disallowed_chat_tap_gets_nothing(self):
        # Same silent-ignore policy as every other handler: no reply,
        # no state change, and the query is not even answered.
        ctx = _FakeContext()
        ctx.bot_data = {"allowed_ids": {999}}
        message = _FakeMessage()
        query = await self._tap(ctx, "pellets:9", message=message)
        self.assertFalse(query.answered)
        self.assertEqual(message.replies, [])
        self.assertEqual(ctx.user_data, {})

    # --- Delivery flag: parsed, stored, and shown (§88.1) ---

    async def test_delivery_capture_stores_flag_and_names_the_trailer(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        self._set_weight(340)
        replies = await self._send(ctx, "16 7 capture for delivery")
        self.assertTrue(any("For delivery" in r and "trailer" in r for r in replies), replies)
        self.assertTrue(all("You can move" not in r for r in replies), replies)
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            row = conn.execute(
                "SELECT delivery FROM captures WHERE customer_number = 16 AND feed_number = 7"
            ).fetchone()
        self.assertEqual(row[0], 1)

    async def test_plain_capture_stores_zero_and_says_you_can_move(self):
        ctx = _FakeContext()
        await self._save_tare(ctx)
        self._set_weight(340)
        replies = await self._send(ctx, "16 7 capture")
        self.assertTrue(any("You can move" in r for r in replies), replies)
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            row = conn.execute(
                "SELECT delivery FROM captures WHERE customer_number = 16 AND feed_number = 7"
            ).fetchone()
        self.assertEqual(row[0], 0)

    async def test_delivery_word_on_tare_turn_alone_does_not_carry(self):
        # Contract (§88.1): the tare completes and pops pending, the same
        # way a feed number said at tare time does not carry to the full
        # turn. The worker repeats "for delivery" on the capture message.
        ctx = _FakeContext()
        self._set_weight(210)
        replies = await self._send(ctx, "16 7 tare for delivery")
        self.assertTrue(any("Tare saved" in r for r in replies), replies)
        self._set_weight(340)
        replies = await self._send(ctx, "16 7 capture")
        self.assertTrue(any("You can move" in r for r in replies), replies)
        with sqlite3.connect(os.environ["FEEDSTORE_DB"]) as conn:
            row = conn.execute(
                "SELECT delivery FROM captures WHERE customer_number = 16 AND feed_number = 7"
            ).fetchone()
        self.assertEqual(row[0], 0)

    async def test_old_schema_db_without_delivery_column_is_migrated(self):
        # A Pi DB created before the delivery column existed keeps its
        # old shape; init_db must add the column, or the capture INSERT
        # fails with "no column named delivery" on the live Pi, not here.
        old_path = str(Path(self.tmp.name) / "old.db")
        with sqlite3.connect(old_path) as conn:
            conn.execute(
                "CREATE TABLE captures (customer_number INTEGER, feed_number INTEGER, "
                "full_weight REAL, net REAL, tare REAL, created_at TEXT)"
            )
            conn.execute(
                "CREATE TABLE last_weight (customer_number INTEGER PRIMARY KEY, last_weight REAL)"
            )
            conn.commit()
        os.environ["FEEDSTORE_DB"] = old_path
        self.bot.init_db(old_path)
        ctx = _FakeContext()
        await self._save_tare(ctx)
        self._set_weight(340)
        replies = await self._send(ctx, "16 7 capture for delivery")
        self.assertTrue(any("For delivery" in r for r in replies), replies)


if __name__ == "__main__":
    unittest.main()
