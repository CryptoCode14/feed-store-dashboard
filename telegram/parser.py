"""Deterministic command parser for the feed-store Telegram bot.

Mirrors lib/voice.ts in the Next.js app exactly — same rules, same words,
same one-short-question replies. No AI, no guessing.

Terminology sheet rules:
- customer: "customer 16" / "cust 16" / "ticket 16" / bare leading number
- feed: "feed 7" / "feed number 7" / "feed code 7" / "product 7"
- action: tare / empty / full weight / final / gross / total / capture / weigh it
- delivery: "delivery" / "it's a delivery" / "deliver it" / "for delivery"
- quantity: "<n> pounds" / "<n> lb"
- number words: sixteen, sixty, etc. Ambiguous pairs are flagged, never guessed.
- feed name: "cracked corn" / "barley" / "layer pellets" / "sweet feed" /
  "alfalfa pellets" (Pass 90, §104 — the placeholder names themselves)
- feed shorthand: "corn" / "cracked" / "layer" / "sweet" / "alfalfa"
  (Pass 91, §105 — single words that map to exactly ONE feed; see the
  ambiguity table in §105. "pellets" and "feed" do NOT resolve.)
- "pellets" names exactly two feeds (Pass 92, §106): 9 Layer Pellets
  and 11 Alfalfa Pellets. It never resolves — the parser carries
  feed_candidates [9, 11] and asks "Which pellets: Layer or Alfalfa?"
  instead of the generic question (customer known; a missing customer
  still asks first, candidates carried).
"""

import re

# Feed placeholders: mirrors lib/data.ts PLACEHOLDER_FEEDS exactly
# (feed_number, lowercase name). Same names, same numbers, same order rule.
PLACEHOLDER_FEEDS = [
    (7, "cracked corn"),
    (8, "barley"),
    (9, "layer pellets"),
    (10, "sweet feed"),
    (11, "alfalfa pellets"),
]

# Single-word feed shorthands (Pass 91, §105). A shorthand resolves ONLY
# when it maps to exactly one feed among the placeholders — see the
# ambiguity table in §105. "barley" needs no entry: it IS the full name
# of feed 8 and already resolves. "pellets" (Layer Pellets + Alfalfa
# Pellets) and "feed" (every feed, and the numeric "feed 7" keyword) must
# NOT resolve, so they stay out of this list on purpose.
FEED_SHORTHANDS = [
    ("corn", 7),
    ("cracked", 7),
    ("layer", 9),
    ("sweet", 10),
    ("alfalfa", 11),
]

# "pellets" names exactly two placeholder feeds (Pass 92, §106): 9 Layer
# Pellets and 11 Alfalfa Pellets. It never resolves on its own — the
# parser carries the candidate list so the caller can ask with two tap
# choices. The list is explicit, not derived, like FEED_SHORTHANDS
# (§105.1). The question uses a colon, not an em dash: customer-facing
# copy carries zero em dashes (Westin's rule).
PELLETS_CANDIDATES = [9, 11]
PELLETS_QUESTION = "Which pellets: Layer or Alfalfa?"

NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11,
    "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
    "seventy": 70, "eighty": 80, "ninety": 90, "hundred": 100,
}

AMBIGUOUS_PAIRS = [
    ("sixteen", "sixty"),
    ("seventeen", "seventy"),
    ("eighteen", "eighty"),
    ("nineteen", "ninety"),
    ("fifteen", "fifty"),
    ("fourteen", "forty"),
    ("thirteen", "thirty"),
]


def _words_to_number(text: str):
    text = text.lower().replace("-", " ")
    m = re.search(r"\d+", text)
    if m:
        return int(m.group(0))
    total = 0
    seen = False
    for w in text.split():
        if w in NUMBER_WORDS:
            total += NUMBER_WORDS[w]
            seen = True
    return total if seen else None


def _pair_for(word):
    """Ambiguous pair a word belongs to, or None. Only the customer/feed
    number word counts — an ambiguous word in another slot ("sixty
    pounds" = a quantity) must not raise the flag, and a digit elsewhere
    ("customer sixteen feed 7") must not suppress it."""
    if not word:
        return None
    for a, b in AMBIGUOUS_PAIRS:
        if word == a or word == b:
            return (a, b)
    return None


def parse_command(raw: str) -> dict:
    """Parse one command. Returns a dict with keys:
    customer_number, feed_number, quantity_lb, action ("tare"/"full"/None),
    delivery (bool), question (str|None), ambiguous (str|None),
    ambiguous_field ("customer"/"feed"/None),
    ambiguous_options (list[int]|None — the two numbers to choose between),
    feed_candidates (list[int]|None — the two feeds "pellets" could mean,
    9 and 11, in order),
    raw."""
    text = re.sub(r"\s+", " ", (raw or "").lower().strip().replace("-", " "))
    out = {
        "customer_number": None,
        "feed_number": None,
        "quantity_lb": None,
        "action": None,
        "delivery": False,
        "question": None,
        "ambiguous": None,
        "ambiguous_field": None,
        "ambiguous_options": None,
        "feed_candidates": None,
        "raw": raw or "",
    }

    if re.search(r"\b(deliver|delivery|for delivery|it'?s a delivery)\b", text):
        out["delivery"] = True

    if re.search(r"\b(tare|empty|empty weight|tare weight)\b", text):
        out["action"] = "tare"
    elif re.search(r"\b(full weight|final weight|gross|total weight|capture|weigh it|get weight|full|weigh)\b", text):
        out["action"] = "full"

    cust = re.search(
        # All number words, longest-first: "seventy" must not match as
        # "seven", and a tens+ones compound ("sixty seven" = 67) must
        # match whole instead of stopping at the tens word. The customer
        # regex was capped at sixteen..ninety, so "customer seven" asked
        # "Which customer?" for a customer the user had already named.
        r"(?:customer|cust|ticket)(?:\s+number)?\s+(\d+|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s+(?:one|two|three|four|five|six|seven|eight|nine)|seventy|eighty|ninety|seventeen|eighteen|nineteen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|twenty|thirty|forty|fifty|sixty|ten|nine|eight|seven|six|five|four|three|two|one|hundred)\b",
        text,
    )
    cust_word = cust.group(1) if cust else None
    lead_cust_word = None
    if cust:
        out["customer_number"] = _words_to_number(cust.group(1))
    else:
        # Bare leading number: "16 7 capture" — or the word form a voice
        # transcript gives, "sixteen 7 capture". Second slot is digits
        # only on purpose: "sixty seven 7 capture" must NOT split into
        # customer 60 / feed 7 (the true customer is 67), so a two-word
        # lead falls through to "Which customer?" instead of guessing.
        # "hundred" is left out for the same reason ("one hundred 7"
        # would split into customer 1 / feed 100).
        lead = re.match(
            r"^(\d+|seventy|eighty|ninety|seventeen|eighteen|nineteen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|twenty|thirty|forty|fifty|sixty|ten|nine|eight|seven|six|five|four|three|two|one)\s+(\d+)",
            text,
        )
        if lead:
            out["customer_number"] = _words_to_number(lead.group(1))
            # Pass 93 (§107): "16 400 pounds" — the second number is the
            # quantity, not a feed. Take it as the feed only when it is
            # not immediately followed by a pounds/lb unit; the quantity
            # regex below still reads it as the quantity. "16 7 capture"
            # is unaffected (7 is not followed by a unit).
            if not re.match(r"\s*(?:pounds?|lbs?)\b", text[lead.end():]):
                out["feed_number"] = int(lead.group(2))
            if not lead.group(1).isdigit():
                lead_cust_word = lead.group(1)

    # Feed NAMES resolve before the numeric feed regex (Pass 90, §104),
    # and single-word shorthands resolve in the same loop (Pass 91, §105):
    # the combined list is tried longest-first with word boundaries, so a
    # full name ("cracked corn") still wins over its shorthand ("corn")
    # and a shorthand behaves exactly like a name — it skips the numeric
    # regex, wins on contradiction, and suppresses the ambiguous-word
    # flag. The regex alone turns "customer 16 sweet feed 200 pounds"
    # into feed_number 200, because "feed 200" reads as a feed reference
    # inside the name "sweet feed". Names are tried longest-first with
    # word boundaries, so a name match wins on contradiction too:
    # "customer 16 feed 8 cracked corn" resolves to feed 7, the named
    # feed. A name match also skips the ambiguous-word flag from the
    # number regex, so "feed sixteen cracked corn" cannot flag a feed
    # the name already settled.
    name_matched = False
    feed_candidates = [(name, num) for num, name in PLACEHOLDER_FEEDS] + [
        (word, num) for word, num in FEED_SHORTHANDS
    ]
    for feed_name, feed_number in sorted(
        feed_candidates, key=lambda item: len(item[0]), reverse=True
    ):
        if re.search(rf"\b{re.escape(feed_name)}\b", text):
            out["feed_number"] = feed_number
            name_matched = True
            break

    feed = re.search(
        # All number words, not just seven..eleven: a feed word outside
        # the known list must still parse (and flag if ambiguous) instead
        # of silently dropping the word. Longest-first alternation + a
        # word boundary: "seventy" must not match as "seven" (same for
        # eighty/ninety, seventeen/eighteen/nineteen).
        r"(?:feed|product)(?:\s+(?:number|code))?\s+(\d+|seventy|eighty|ninety|seventeen|eighteen|nineteen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|twenty|thirty|forty|fifty|sixty|hundred|seven|eight|nine|ten)\b",
        text,
    )
    feed_word = feed.group(1) if feed and not name_matched else None
    if feed and not name_matched:
        out["feed_number"] = _words_to_number(feed.group(1))

    # "pellets" names exactly two feeds (Pass 92, §106) and resolves to
    # neither — instead the parser carries the candidate list. Only when
    # no feed resolved at all: a stated number ("feed 8 pellets") or a
    # name ("layer pellets") already settles the feed, so neither raises
    # candidates. Candidates ride along even when the customer is
    # missing, so the caller can surface the question once the customer
    # is answered instead of dropping the word.
    pellets_word = bool(re.search(r"\bpellets\b", text)) and out["feed_number"] is None
    if pellets_word:
        out["feed_candidates"] = list(PELLETS_CANDIDATES)

    qty = re.search(r"(\d+)\s*(?:pounds?|lbs?)\b", text)
    if qty:
        out["quantity_lb"] = int(qty.group(1))

    # Ambiguous number words — flag, do not guess. ambiguous_options is
    # the pair as numbers, so the caller can accept only those two as the
    # answer (any other number is re-asked, never silently taken).
    cust_pair = _pair_for(cust_word) or _pair_for(lead_cust_word)
    feed_pair = _pair_for(feed_word)
    if cust_pair:
        out["ambiguous"] = f"Did you say {cust_pair[0]} or {cust_pair[1]}?"
        out["ambiguous_field"] = "customer"
        out["ambiguous_options"] = [NUMBER_WORDS[cust_pair[0]], NUMBER_WORDS[cust_pair[1]]]
    elif feed_pair:
        out["ambiguous"] = f"Did you say {feed_pair[0]} or {feed_pair[1]}?"
        out["ambiguous_field"] = "feed"
        out["ambiguous_options"] = [NUMBER_WORDS[feed_pair[0]], NUMBER_WORDS[feed_pair[1]]]
    elif re.fullmatch(
        r"(sixteen|seventeen|eighteen|nineteen|fifteen|fourteen|thirteen|sixty|seventy|eighty|ninety|fifty|forty|thirty)",
        text,
    ):
        # Bare answer to "Which customer?" — just the word, nothing else.
        bare_pair = _pair_for(text)
        if bare_pair:
            out["ambiguous"] = f"Did you say {bare_pair[0]} or {bare_pair[1]}?"
            out["ambiguous_field"] = "customer"
            out["ambiguous_options"] = [NUMBER_WORDS[bare_pair[0]], NUMBER_WORDS[bare_pair[1]]]

    # The one short question when something is missing
    # Pass 93 (§107): feed is asked BEFORE action. "customer 16 400
    # pounds" — customer known, feed missing, action unknown — used to
    # ask "Tare or full weight?", assuming weigh intent for a sentence
    # that is genuinely ambiguous between an order and a weigh capture.
    # Feed is the next missing fact on BOTH paths (an order needs its
    # feed; a capture needs its feed too), so "Which feed?" asks the
    # next fact in order and the action question still follows once the
    # feed is known. A tare with no feed now asks too — before, it
    # asked nothing and would have approved with no feed line.
    if out["customer_number"] is None:
        out["question"] = "Which customer?"
    # "pellets" with a known customer asks WHICH pellets, not the generic
    # question (Pass 92, §106): the order variant asked "Tare or full
    # weight?", the capture variant asked "Which feed?", and a tare
    # variant asked nothing at all and would have approved with no feed.
    # A missing customer still asks first — the candidates ride along.
    elif out["feed_number"] is None and pellets_word:
        out["question"] = PELLETS_QUESTION
    elif out["feed_number"] is None:
        out["question"] = "Which feed?"
    elif out["action"] is None:
        out["question"] = "Tare or full weight?"

    return out


def net_weight(full_weight_lb: float, last_weight_lb: float) -> float:
    """Net = Full Weight - Last Weight (terminology sheet)."""
    return full_weight_lb - last_weight_lb
