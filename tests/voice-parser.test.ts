// Voice parser tests — mirrors telegram/parser.py exactly (same rules).
// Run:  node --test tests/voice-parser.test.ts   (Node 22.6+ type stripping)
// Feed names resolve from the fixture list (tests/fixtures.ts — test
// data only): the live parser takes the store's Settings feed list,
// and with an empty list only numeric feeds resolve.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseVoiceText, netWeight, validateFullWeight } from "../lib/voice.ts";
import { TEST_FEEDS } from "./fixtures.ts";

// Shorthand: every parse in this file runs against the fixture list.
const parse = (raw: string) => parseVoiceText(raw, TEST_FEEDS);

describe("parseVoiceText", () => {
  it("parses digits exactly", () => {
    const p = parse("16 7 capture");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.action, "full");
    assert.equal(p.ambiguous, undefined);
    assert.equal(p.question, undefined);
  });

  it("flags customer sixteen as ambiguous (sixteen or sixty)", () => {
    const p = parse("customer sixteen feed 7 capture");
    assert.equal(p.ambiguous, "sixteen or sixty");
    assert.equal(p.ambiguousField, "customer");
  });

  it("flags feed sixteen as ambiguous instead of dropping the word", () => {
    // Feed words were capped at eleven, so "feed sixteen" silently
    // dropped the word and asked "Which feed?" instead of flagging it.
    const p = parse("customer 16 feed sixteen capture");
    assert.equal(p.feedNumber, 16);
    assert.equal(p.ambiguous, "sixteen or sixty");
    assert.equal(p.ambiguousField, "feed");
  });

  it("parses feed seventy as 70, not 7, and flags the pair", () => {
    const p = parse("customer 16 feed seventy capture");
    assert.equal(p.feedNumber, 70);
    assert.equal(p.ambiguous, "seventeen or seventy");
    assert.equal(p.ambiguousField, "feed");
  });

  it("parses feed ninety as 90, not 9", () => {
    const p = parse("customer 16 feed ninety capture");
    assert.equal(p.feedNumber, 90);
  });

  it("parses feed eighty as 80, not 8", () => {
    const p = parse("customer 16 feed eighty capture");
    assert.equal(p.feedNumber, 80);
    assert.equal(p.ambiguous, "eighteen or eighty");
  });

  it("parses customer seven (words below sixteen were dropped)", () => {
    // The customer regex was capped at sixteen..ninety, so "customer
    // seven" asked "Which customer?" for a customer already named.
    const p = parse("customer seven feed 7 capture");
    assert.equal(p.customerNumber, 7);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.action, "full");
    assert.equal(p.question, undefined);
    assert.equal(parse("customer one feed 7 tare").customerNumber, 1);
  });

  it("parses customer sixty seven as 67, not 60", () => {
    const p = parse("customer sixty seven feed 7 capture");
    assert.equal(p.customerNumber, 67);
    assert.equal(p.ambiguous, undefined);
    // Transcript noise — double space, hyphen — must not break the
    // compound back into a bare tens word (60).
    assert.equal(
      parse("customer sixty  seven feed 7 capture").customerNumber,
      67,
    );
    assert.equal(
      parse("customer sixty-seven feed 7 capture").customerNumber,
      67,
    );
  });

  it("parses a bare leading word number and flags the pair", () => {
    const p = parse("sixteen 7 capture");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.ambiguous, "sixteen or sixty");
    assert.equal(p.ambiguousField, "customer");
  });

  it("asks rather than splitting a two-word lead", () => {
    // "sixty seven 7 capture" is customer 67 — splitting it into
    // customer 60 / feed 7 would capture the wrong customer.
    assert.equal(
      parse("sixty seven 7 capture").question,
      "Which customer?",
    );
  });

  it("does not flag sixty pounds (a quantity) as ambiguous", () => {
    const p = parse("customer 16 feed 7 sixty pounds");
    assert.equal(p.ambiguous, undefined);
  });

  it("asks one short question when something is missing", () => {
    assert.equal(parse("feed 7 capture").question, "Which customer?");
    assert.equal(parse("customer 16 capture").question, "Which feed?");
    assert.equal(
      parse("customer 16 feed 7").question,
      "Tare or full weight?",
    );
  });

  it("a bare number alone still asks — the Pass 50 UI answers it, the parser does not guess", () => {
    // "16" with no context is genuinely ambiguous (customer? weight?),
    // so the parser leaves it blank. VoiceEntry supplies the context
    // (the question it just asked) and fills the missing field there.
    assert.equal(parse("16").question, "Which customer?");
    assert.equal(parse("7").question, "Which customer?");
  });

  it("parses quantity in pounds", () => {
    const p = parse("customer 16 feed 7 400 pounds");
    assert.equal(p.quantityLb, 400);
  });

  // Pass 90 (§104): feed NAMES resolve — a clerk types "cracked corn",
  // not "feed 7". The parser routing is unchanged here (an action-less
  // complete order still asks "Tare or full weight?" at this level);
  // the front panel overrides that question, not the parser.
  it("resolves all five fixture feed names by name", () => {
    const names: Array<[string, number]> = [
      ["cracked corn", 7],
      ["barley", 8],
      ["layer pellets", 9],
      ["sweet feed", 10],
      ["alfalfa pellets", 11],
    ];
    for (const [name, num] of names) {
      const p = parse(`customer 16 ${name} 100 pounds`);
      assert.equal(p.customerNumber, 16);
      assert.equal(p.feedNumber, num);
      assert.equal(p.quantityLb, 100);
    }
  });

  it("parses the Pass 89 sentence: customer 41 wants 200 pounds of cracked corn", () => {
    const p = parse("Customer 41 wants 200 pounds of cracked corn");
    assert.equal(p.customerNumber, 41);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.quantityLb, 200);
  });

  it("does not read the quantity after 'sweet feed' as a feed number", () => {
    // "feed 200" inside "sweet feed 200 pounds" used to parse feed 200.
    const p = parse("customer 16 sweet feed 200 pounds");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, 10);
    assert.equal(p.quantityLb, 200);
  });

  it("keeps the number when it agrees with the name", () => {
    const p = parse("customer 16 feed 7 cracked corn 400 pounds");
    assert.equal(p.feedNumber, 7);
    assert.equal(p.quantityLb, 400);
  });

  it("lets the feed name win over a contradicting number", () => {
    // "feed 8 cracked corn" names feed 7 by name; the name is the intent.
    const p = parse("customer 16 feed 8 cracked corn");
    assert.equal(p.feedNumber, 7);
  });

  it("does not flag an ambiguous number word once a name settled the feed", () => {
    const p = parse("customer 16 feed sixteen cracked corn capture");
    assert.equal(p.feedNumber, 7);
    assert.equal(p.ambiguous, undefined);
  });

  // Pass 91 (§105): single-word feed shorthands — a clerk says "corn",
  // not "cracked corn". A word resolves ONLY when it maps to exactly one
  // feed; the full ambiguity table is in §105.
  it("resolves the accepted single-word shorthands", () => {
    const shorthands: Array<[string, number]> = [
      ["corn", 7],
      ["cracked", 7],
      ["layer", 9],
      ["sweet", 10],
      ["alfalfa", 11],
    ];
    for (const [word, num] of shorthands) {
      const p = parse(`customer 16 ${word} 100 pounds`);
      assert.equal(p.customerNumber, 16);
      assert.equal(p.feedNumber, num);
      assert.equal(p.quantityLb, 100);
    }
    // A shorthand works on the weigh path too, not just orders.
    const weigh = parse("customer 16 corn capture");
    assert.equal(weigh.feedNumber, 7);
    assert.equal(weigh.action, "full");
    assert.equal(weigh.question, undefined);
  });

  it("lets a shorthand win over a contradicting number, like a full name", () => {
    const p = parse("customer 16 feed 8 corn");
    assert.equal(p.feedNumber, 7);
  });

  it("does not flag an ambiguous number word once a shorthand settled the feed", () => {
    const p = parse("customer 16 feed sixteen corn capture");
    assert.equal(p.feedNumber, 7);
    assert.equal(p.ambiguous, undefined);
  });

  // Pass 92 (§106): "pellets" still does not resolve — it names two
  // feeds — but now it asks WHICH pellets and carries the candidates,
  // instead of the generic question. The order variant used to ask
  // "Tare or full weight?", the capture variant "Which feed?".
  it("'pellets' does not resolve — it asks which pellets and carries candidates 9 and 11", () => {
    const order = parse("customer 16 pellets 200 pounds");
    assert.equal(order.feedNumber, undefined);
    assert.equal(order.question, "Which pellets: Layer or Alfalfa?");
    assert.deepEqual(order.feedCandidates, [9, 11]);
    const capture = parse("customer 16 pellets capture");
    assert.equal(capture.feedNumber, undefined);
    assert.equal(capture.question, "Which pellets: Layer or Alfalfa?");
    assert.deepEqual(capture.feedCandidates, [9, 11]);
  });

  it("'pellets' with no customer still asks for the customer first, candidates carried", () => {
    const order = parse("pellets 200 pounds");
    assert.equal(order.customerNumber, undefined);
    assert.equal(order.question, "Which customer?");
    assert.deepEqual(order.feedCandidates, [9, 11]);
    const capture = parse("pellets capture");
    assert.equal(capture.question, "Which customer?");
    assert.deepEqual(capture.feedCandidates, [9, 11]);
  });

  it("'pellets' with tare asks which pellets instead of approving with no feed", () => {
    // Before Pass 92 a tare variant asked nothing at all and would have
    // approved TARE with no feed line.
    const p = parse("customer 16 pellets tare");
    assert.equal(p.feedNumber, undefined);
    assert.equal(p.action, "tare");
    assert.equal(p.question, "Which pellets: Layer or Alfalfa?");
    assert.deepEqual(p.feedCandidates, [9, 11]);
  });

  it("a full pellet name settles the feed and raises no candidates", () => {
    const layer = parse("customer 16 layer pellets 200 pounds");
    assert.equal(layer.feedNumber, 9);
    assert.equal(layer.feedCandidates, undefined);
    const alfalfa = parse("customer 16 alfalfa pellets 200 pounds");
    assert.equal(alfalfa.feedNumber, 11);
    assert.equal(alfalfa.feedCandidates, undefined);
  });

  it("a stated feed number settles the feed and raises no candidates", () => {
    // "feed 8 pellets": the explicit number wins, the stray word is not
    // an ambiguity.
    const p = parse("customer 16 feed 8 pellets 200 pounds");
    assert.equal(p.feedNumber, 8);
    assert.equal(p.feedCandidates, undefined);
    assert.equal(p.question, "Tare or full weight?");
  });

  it("'feed' with no number and a zero-match word do not resolve either", () => {
    // "feed" is the numeric keyword and matches every feed; "mash"
    // matches none. Both stay unresolved. Pass 93 (§107): the
    // zero-match word now asks "Which feed?" — feed is asked before
    // action — instead of the old "Tare or full weight?".
    const bare = parse("customer 16 feed capture");
    assert.equal(bare.feedNumber, undefined);
    assert.equal(bare.question, "Which feed?");
    const zero = parse("customer 16 mash 200 pounds");
    assert.equal(zero.feedNumber, undefined);
    assert.equal(zero.question, "Which feed?");
  });

  // Pass 93 (§107): feed is asked BEFORE action — "customer 16 400
  // pounds" asks "Which feed?" instead of assuming weigh intent, and
  // the action question still follows once the feed is known.
  it("asks which feed before tare-or-full when the feed is missing", () => {
    for (const text of [
      "customer 16 400 pounds",
      "customer 16 order 400 pounds",
      "customer 16",
      "customer 16 mash 200 pounds",
    ]) {
      const p = parse(text);
      assert.equal(p.feedNumber, undefined);
      assert.equal(p.question, "Which feed?");
    }
    // A tare with no feed asks too — before, it asked nothing and
    // would have approved with no feed line.
    assert.equal(parse("customer 16 tare").question, "Which feed?");
    // Once the feed is known the action question still follows.
    assert.equal(parse("customer 16 feed 7").question, "Tare or full weight?");
    // Complete weigh sentences still ask nothing.
    assert.equal(parse("16 7 capture").question, undefined);
    assert.equal(parse("customer 42 feed 7 tare").question, undefined);
  });

  it("a bare lead followed by pounds is a quantity, not a feed", () => {
    // "16 400 pounds": the second number is the quantity — before, the
    // bare lead took 400 as the feed and approved a phantom Feed 400
    // with no question at all.
    const p = parse("16 400 pounds");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, undefined);
    assert.equal(p.quantityLb, 400);
    assert.equal(p.question, "Which feed?");
    // "16 7 capture" still reads the second number as the feed.
    const capture = parse("16 7 capture");
    assert.equal(capture.feedNumber, 7);
    assert.equal(capture.question, undefined);
  });
});

describe("netWeight", () => {
  it("matches the Customer 16 terminology-sheet example", () => {
    assert.equal(netWeight(340, 210), 130);
    assert.equal(netWeight(485, 340), 145);
    assert.equal(netWeight(610, 485), 125);
  });

  describe("validateFullWeight", () => {
    it("rejects equal weight", () => {
      assert.equal(validateFullWeight(340, 340), "That weight is not above the last weight - check the scale and try again");
    });
    it("rejects lower weight", () => {
      assert.equal(validateFullWeight(485, 610), "That weight is not above the last weight - check the scale and try again");
    });
    it("accepts higher weight", () => {
      assert.equal(validateFullWeight(340, 210), null);
      assert.equal(validateFullWeight(485, 340), null);
    });
  });
});

describe("parseVoiceText with an empty feed list (live app, §111)", () => {
  it("numeric feeds still parse, names do not resolve", () => {
    const numeric = parseVoiceText("customer 16 feed 7 capture");
    assert.equal(numeric.customerNumber, 16);
    assert.equal(numeric.feedNumber, 7);
    assert.equal(numeric.action, "full");
    const named = parseVoiceText("customer 16 cracked corn 100 pounds");
    assert.equal(named.customerNumber, 16);
    assert.equal(named.feedNumber, undefined);
    assert.equal(named.question, "Which feed?");
  });

  it("'pellets' with no list asks Which feed, not Which pellets", () => {
    const p = parseVoiceText("customer 16 pellets 200 pounds");
    assert.equal(p.feedNumber, undefined);
    assert.equal(p.feedCandidates, undefined);
    assert.equal(p.question, "Which feed?");
  });
});
