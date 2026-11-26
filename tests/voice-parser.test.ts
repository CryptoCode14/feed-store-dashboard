// Voice parser tests — mirrors telegram/parser.py exactly (same rules).
// Run:  node --test tests/voice-parser.test.ts   (Node 22.6+ type stripping)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseVoiceText, netWeight, validateFullWeight } from "../lib/voice.ts";

describe("parseVoiceText", () => {
  it("parses digits exactly", () => {
    const p = parseVoiceText("16 7 capture");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.action, "full");
    assert.equal(p.ambiguous, undefined);
    assert.equal(p.question, undefined);
  });

  it("flags customer sixteen as ambiguous (sixteen or sixty)", () => {
    const p = parseVoiceText("customer sixteen feed 7 capture");
    assert.equal(p.ambiguous, "sixteen or sixty");
    assert.equal(p.ambiguousField, "customer");
  });

  it("flags feed sixteen as ambiguous instead of dropping the word", () => {
    // Feed words were capped at eleven, so "feed sixteen" silently
    // dropped the word and asked "Which feed?" instead of flagging it.
    const p = parseVoiceText("customer 16 feed sixteen capture");
    assert.equal(p.feedNumber, 16);
    assert.equal(p.ambiguous, "sixteen or sixty");
    assert.equal(p.ambiguousField, "feed");
  });

  it("parses feed seventy as 70, not 7, and flags the pair", () => {
    const p = parseVoiceText("customer 16 feed seventy capture");
    assert.equal(p.feedNumber, 70);
    assert.equal(p.ambiguous, "seventeen or seventy");
    assert.equal(p.ambiguousField, "feed");
  });

  it("parses feed ninety as 90, not 9", () => {
    const p = parseVoiceText("customer 16 feed ninety capture");
    assert.equal(p.feedNumber, 90);
  });

  it("parses feed eighty as 80, not 8", () => {
    const p = parseVoiceText("customer 16 feed eighty capture");
    assert.equal(p.feedNumber, 80);
    assert.equal(p.ambiguous, "eighteen or eighty");
  });

  it("parses customer seven (words below sixteen were dropped)", () => {
    // The customer regex was capped at sixteen..ninety, so "customer
    // seven" asked "Which customer?" for a customer already named.
    const p = parseVoiceText("customer seven feed 7 capture");
    assert.equal(p.customerNumber, 7);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.action, "full");
    assert.equal(p.question, undefined);
    assert.equal(parseVoiceText("customer one feed 7 tare").customerNumber, 1);
  });

  it("parses customer sixty seven as 67, not 60", () => {
    const p = parseVoiceText("customer sixty seven feed 7 capture");
    assert.equal(p.customerNumber, 67);
    assert.equal(p.ambiguous, undefined);
    // Transcript noise — double space, hyphen — must not break the
    // compound back into a bare tens word (60).
    assert.equal(
      parseVoiceText("customer sixty  seven feed 7 capture").customerNumber,
      67,
    );
    assert.equal(
      parseVoiceText("customer sixty-seven feed 7 capture").customerNumber,
      67,
    );
  });

  it("parses a bare leading word number and flags the pair", () => {
    const p = parseVoiceText("sixteen 7 capture");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.ambiguous, "sixteen or sixty");
    assert.equal(p.ambiguousField, "customer");
  });

  it("asks rather than splitting a two-word lead", () => {
    // "sixty seven 7 capture" is customer 67 — splitting it into
    // customer 60 / feed 7 would capture the wrong customer.
    assert.equal(
      parseVoiceText("sixty seven 7 capture").question,
      "Which customer?",
    );
  });

  it("does not flag sixty pounds (a quantity) as ambiguous", () => {
    const p = parseVoiceText("customer 16 feed 7 sixty pounds");
    assert.equal(p.ambiguous, undefined);
  });

  it("asks one short question when something is missing", () => {
    assert.equal(parseVoiceText("feed 7 capture").question, "Which customer?");
    assert.equal(parseVoiceText("customer 16 capture").question, "Which feed?");
    assert.equal(
      parseVoiceText("customer 16 feed 7").question,
      "Tare or full weight?",
    );
  });

  it("a bare number alone still asks — the Pass 50 UI answers it, the parser does not guess", () => {
    // "16" with no context is genuinely ambiguous (customer? weight?),
    // so the parser leaves it blank. VoiceEntry supplies the context
    // (the question it just asked) and fills the missing field there.
    assert.equal(parseVoiceText("16").question, "Which customer?");
    assert.equal(parseVoiceText("7").question, "Which customer?");
  });

  it("parses quantity in pounds", () => {
    const p = parseVoiceText("customer 16 feed 7 400 pounds");
    assert.equal(p.quantityLb, 400);
  });

  // Pass 90 (§104): feed NAMES resolve — a clerk types "cracked corn",
  // not "feed 7". The parser routing is unchanged here (an action-less
  // complete order still asks "Tare or full weight?" at this level);
  // the front panel overrides that question, not the parser.
  it("resolves all five placeholder feed names by name", () => {
    const names: Array<[string, number]> = [
      ["cracked corn", 7],
      ["barley", 8],
      ["layer pellets", 9],
      ["sweet feed", 10],
      ["alfalfa pellets", 11],
    ];
    for (const [name, num] of names) {
      const p = parseVoiceText(`customer 16 ${name} 100 pounds`);
      assert.equal(p.customerNumber, 16);
      assert.equal(p.feedNumber, num);
      assert.equal(p.quantityLb, 100);
    }
  });

  it("parses the Pass 89 sentence: customer 41 wants 200 pounds of cracked corn", () => {
    const p = parseVoiceText("Customer 41 wants 200 pounds of cracked corn");
    assert.equal(p.customerNumber, 41);
    assert.equal(p.feedNumber, 7);
    assert.equal(p.quantityLb, 200);
  });

  it("does not read the quantity after 'sweet feed' as a feed number", () => {
    // "feed 200" inside "sweet feed 200 pounds" used to parse feed 200.
    const p = parseVoiceText("customer 16 sweet feed 200 pounds");
    assert.equal(p.customerNumber, 16);
    assert.equal(p.feedNumber, 10);
    assert.equal(p.quantityLb, 200);
  });

  it("keeps the number when it agrees with the name", () => {
    const p = parseVoiceText("customer 16 feed 7 cracked corn 400 pounds");
    assert.equal(p.feedNumber, 7);
    assert.equal(p.quantityLb, 400);
  });

  it("lets the feed name win over a contradicting number", () => {
    // "feed 8 cracked corn" names feed 7 by name; the name is the intent.
    const p = parseVoiceText("customer 16 feed 8 cracked corn");
    assert.equal(p.feedNumber, 7);
  });

  it("does not flag an ambiguous number word once a name settled the feed", () => {
    const p = parseVoiceText("customer 16 feed sixteen cracked corn capture");
    assert.equal(p.feedNumber, 7);
    assert.equal(p.ambiguous, undefined);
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
