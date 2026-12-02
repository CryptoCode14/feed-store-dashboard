"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Send, Pencil, VolumeX } from "lucide-react";
import { BorderBeam } from "border-beam";
import { ThinkingOrb } from "thinking-orbs";
import { parseVoiceText, startSpeechRecognition, speechSupported, ParsedOrder, pelletsQuestion } from "../lib/voice";
import { feedName } from "../lib/data";
import { useStore } from "../lib/store";

const WORD_TO_NUM: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100
};

type Message = { from: "you" | "pi"; text: string };

export default function VoiceEntry({
  onOrderReady
}: {
  onOrderReady: (draft: { customerNumber: number; feedNumber?: number; quantityLb?: number; delivery: boolean; action?: "tare" | "full" }) => void;
}) {
  // Talk-to-text runs on this device (§115): the mic button renders
  // when this browser exposes Web Speech, and there is no banner
  // about any connection state at all. When it is not supported the
  // typed path below is the whole entry, with one plain line saying why.
  const supported = speechSupported();
  // The parser resolves feed names from this list, and only from it
  // (lib/voice.ts): with no list yet, only numeric feeds ("feed 7")
  // resolve and names ask "Which feed?". The pellets question is
  // built from the same list, so it names the store's real pellet
  // feeds — or is null when the list has fewer than two.
  const { feeds, peekNextCustomerNumber } = useStore();
  // The number the next order WILL get (§115): the approval card for
  // an order shows it, not the number the clerk happened to say —
  // Send auto-assigns, so a spoken number is never the order's
  // number. A weigh capture keeps the spoken number: it addresses
  // an existing customer. Read live on every render, so the card
  // follows the counter if another order sends first.
  const nextCustomerNumber = peekNextCustomerNumber();
  const pelletsQ = pelletsQuestion(feeds);
  const [isListening, setIsListening] = useState(false);
  // The plain-words failure from startSpeechRecognition, or null.
  // A tap-to-stop with nothing said resolves "" instead, so it
  // never lands here as an error the clerk did not cause.
  const [listeningError, setListeningError] = useState<string | null>(null);
  const recordingRef = useRef<{ stop: () => void } | null>(null);
  const [transcript, setTranscript] = useState<Message[]>([]);
  // Pass 24 (§39): the transcript box caps at 280px and scrolls, but it
  // never followed itself — after a few orders the newest exchange sat
  // below the fold and the clerk had to scroll a chat box by hand to see
  // what the board just asked. The box now pins to the latest message.
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const box = transcriptRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [transcript]);
  const [typedValue, setTypedValue] = useState("");
  const [approval, setApproval] = useState<{ parsed: ParsedOrder; draft: any } | null>(null);
  const [ambiguityOptions, setAmbiguityOptions] = useState<{ a: string; b: string } | null>(null);
  const [pendingAmbiguous, setPendingAmbiguous] = useState<{ raw: string; parsed: ParsedOrder } | null>(null);
  // Pass 92 (§106): the feeds "pellets" could mean on the store's
  // list, shown as tap choices while the pellets question is pending.
  // Same shape as the ambiguity buttons below.
  const [feedChoiceOptions, setFeedChoiceOptions] = useState<number[] | null>(null);
  // Partial order waiting on the one short question ("Which feed?" …).
  // A fragment answer merges into it instead of starting over and losing it.
  const [pendingParsed, setPendingParsed] = useState<ParsedOrder | null>(null);

  const addUserMessage = (text: string) => {
    setTranscript((prev) => [...prev, { from: "you", text }]);
  };

  const addPiMessage = (text: string) => {
    setTranscript((prev) => [...prev, { from: "pi", text }]);
  };

  const handleMicClick = () => {
    if (!supported) return;
    if (isListening) {
      // Tap again to stop: ends the recognition at once, mic off.
      recordingRef.current?.stop();
      recordingRef.current = null;
      setIsListening(false);
      setListeningError(null);
      return;
    }
    setIsListening(true);
    setListeningError(null);
    const rec = startSpeechRecognition(() => {});
    recordingRef.current = rec;
    rec.transcript
      .then((text) => {
        recordingRef.current = null;
        setIsListening(false);
        // Empty means Stop was tapped with nothing said: mic off,
        // no order, no error.
        if (text.trim()) handleTranscript(text);
      })
      .catch((err: Error) => {
        recordingRef.current = null;
        setIsListening(false);
        setListeningError(err.message);
      });
  };

  const continueParsed = (parsed: ParsedOrder) => {
    if (parsed.question) {
      setPendingParsed(parsed);
      addPiMessage(parsed.question);
      return;
    }
    setPendingParsed(null);
    const draft = {
      customerNumber: parsed.customerNumber ?? 0,
      feedNumber: parsed.feedNumber,
      quantityLb: parsed.quantityLb,
      delivery: parsed.delivery === true,
      // §115: the action rides along so the front can tell a weigh
      // capture (addresses an existing customer) from an order
      // (auto-numbered at Send). The parser keeps asking it; only
      // this draft carries it out of the panel.
      action: parsed.action,
    };
    setApproval({ parsed, draft });
  };

  // One transcript — typed or spoken — through the same path.
  const handleTranscript = (text: string) => {
    addUserMessage(text);
    setApproval(null);
    setAmbiguityOptions(null);
    setFeedChoiceOptions(null);

    let parsed = parseVoiceText(text, feeds);
    if (pendingParsed) {
      // Pass 50 (§65): a fragment answer to the pending question used to
      // die two ways, and both were the clerk answering the exact
      // question the board had just asked. (1) A bare number — "16" to
      // "Which customer?", "7" to "Which feed?" — parses to nothing on
      // its own (a lone number with no context is genuinely ambiguous,
      // so the parser rightly leaves it blank), the merge then kept the
      // pending order unchanged, and the board re-asked the same
      // question. (2) "customer 42" named a customer, so the old rule
      // ("a fresh order replaces the pending one") threw the pending
      // feed and action away and asked "Tare or full weight?" instead.
      // The fix stays in this component, not the parser: the parser's
      // bare-number blank is correct with no context, and only this
      // component knows which question is pending. A lone number now
      // answers that question — the field the pending question asks
      // for — and a named customer fills a missing customer
      // instead of replacing the order. Only a DIFFERENT customer than
      // the pending one starts a fresh order. The bare-number fill
      // skips ambiguous words ("sixteen"): the guessed 16 must never
      // be injected before the clerk taps the choice, or the choice
      // would land on the wrong field.
      const bare = bareNumberValue(text);
      if (
        bare !== undefined &&
        parsed.ambiguous === undefined &&
        parsed.customerNumber === undefined &&
        parsed.feedNumber === undefined &&
        parsed.quantityLb === undefined &&
        parsed.action === undefined
      ) {
        // §115.8: a bare number answers the question the board
        // actually asked. It used to fill the customer first whenever
        // one was missing, so a bare "7" to "Which feed?" on an order
        // filled the customer (ignored at Send) and re-asked the
        // feed. Now the pending question decides: customer question
        // fills the customer, feed or pellets question fills the
        // feed, weigh question takes no number at all.
        if (pendingParsed.question === "Which customer?") parsed.customerNumber = bare;
        else if (
          pendingParsed.question === "Which feed?" ||
          (pelletsQ !== null && pendingParsed.question === pelletsQ)
        )
          parsed.feedNumber = bare;
      }
      if (
        parsed.ambiguous &&
        parsed.customerNumber === undefined &&
        parsed.feedNumber === undefined &&
        pendingParsed.customerNumber !== undefined &&
        pendingParsed.feedNumber === undefined
      ) {
        // The ambiguous word was the bare answer itself ("sixteen" to
        // "Which feed?"), so the tap-one choice resolves the feed, not
        // the customer the order already has.
        parsed.ambiguousField = "feed";
      }
      const conflicts =
        parsed.customerNumber !== undefined &&
        pendingParsed.customerNumber !== undefined &&
        parsed.customerNumber !== pendingParsed.customerNumber;
      if (conflicts) {
        // A different customer is a fresh order, not an answer.
        setPendingParsed(null);
      } else {
        // Fragment answer to the pending question ("tare", "feed 8",
        // "sixteen"): merge it into the pending order — new fields win,
        // the pending order's fields fill the rest. A named customer
        // fills the missing customer instead of replacing the order.
        parsed = {
          raw: text,
          customerNumber: parsed.customerNumber ?? pendingParsed.customerNumber,
          feedNumber: parsed.feedNumber ?? pendingParsed.feedNumber,
          quantityLb: parsed.quantityLb ?? pendingParsed.quantityLb,
          action: parsed.action ?? pendingParsed.action,
          delivery: parsed.delivery ?? pendingParsed.delivery,
          ambiguous: parsed.ambiguous ?? pendingParsed.ambiguous,
          ambiguousField: parsed.ambiguousField ?? pendingParsed.ambiguousField,
          // Pass 92 (§106): the pellets candidates ride on the pending
          // parse, so the pellets question still surfaces next instead
          // of dropping the word.
          feedCandidates: parsed.feedCandidates ?? pendingParsed.feedCandidates,
        };
        // Pass 90 (§104): while a weigh question is pending, a fragment
        // answers THAT question — "feed 7" fills the missing feed and the
        // board still asks "Tare or full weight?" until a weigh word
        // arrives. Only a FRESH sentence (no pending question, see the
        // override above) is read as an order. This keeps the locked
        // weigh fragment flow ("customer 42" -> "feed 7" -> "tare",
        // e2e/weigh65.spec.ts) working exactly as probed.
        // Pass 93 (§107): the first question for "customer 42" is now
        // "Which feed?", not the weigh question — feed is the next
        // missing fact on both paths, so it is asked first and the
        // weigh question follows once the feed is known. The flow
        // below is unchanged: feed known + action unknown still asks
        // "Tare or full weight?" until a weigh word arrives.
        // §115.8: only a weigh capture asks for its customer — it
        // addresses an existing one. An order's number is
        // auto-assigned at Send, so a missing customer is never a
        // question on the order path. Feed known + customer known +
        // no action still asks "Tare or full weight?" (the weigh
        // fragment flow, "customer 42" -> "feed 7" -> "tare"), but
        // feed known + NO customer + no action is a complete order,
        // not a question.
        if (parsed.customerNumber === undefined && parsed.action !== undefined) parsed.question = "Which customer?";
        else if (parsed.feedNumber === undefined) parsed.question = "Which feed?";
        else if (parsed.action === undefined && parsed.customerNumber !== undefined) parsed.question = "Tare or full weight?";
        else delete parsed.question;
        // Pass 92 (§106): the "pellets" word raises a FEED question, not
        // the weigh question — while the feed is unresolved and the
        // customer is known, the specific question replaces the generic
        // one (order, capture, and tare variants alike). A fragment that
        // does NOT resolve the feed ("pellets" typed while the weigh
        // question is pending) therefore asks the pellets question
        // instead of re-asking the weigh question.
        if (
          parsed.feedNumber === undefined &&
          parsed.customerNumber !== undefined &&
          parsed.feedCandidates !== undefined &&
          pelletsQ
        ) {
          parsed.question = pelletsQ;
        }
        // Pass 92 (§106): answering the pellets question BY TYPING the
        // feed completes the same way a tap does (see chooseFeedChoice):
        // the pellets question is a FEED question, so once the feed is
        // named the sentence is complete — an action-less order approves
        // as ORDER. The weigh question is different: a feed fragment
        // while THAT question is pending fills the feed and the weigh
        // question stands (§104.4). The distinction is the pending
        // question, and the candidates on it are the marker.
        if (
          pendingParsed.feedCandidates !== undefined &&
          parsed.feedNumber !== undefined &&
          parsed.action === undefined &&
          parsed.ambiguous === undefined
        ) {
          delete parsed.question;
          delete parsed.feedCandidates;
        }
      }
    } else {
      setPendingParsed(null);
    }

    // §115.8: an order never asks for its customer number — Send
    // auto-assigns it. A spoken number on an order is ignored, never
    // asked for and never resolved with tap choices, so an ambiguous
    // customer word ("sixteen feed 7") is dropped instead of opening
    // the 16-or-60 choice. Only a weigh capture (tare/full) addresses
    // an existing customer, so only that path asks "Which customer?".
    // The parser itself keeps asking it (the Telegram bot's weigh
    // flow depends on it); the override lives here, in the panel
    // that knows this is the front counter. It runs before the Pass
    // 90 override below so a dropped number never blocks an order.
    if (parsed.action === undefined && parsed.ambiguousField === "customer") {
      delete parsed.ambiguous;
      delete parsed.ambiguousField;
      parsed.customerNumber = undefined;
    }
    if (parsed.action === undefined && parsed.question === "Which customer?") {
      if (parsed.feedNumber === undefined) {
        parsed.question =
          parsed.feedCandidates !== undefined && pelletsQ !== null ? pelletsQ : "Which feed?";
      } else {
        delete parsed.question;
      }
    }

    // Pass 90 (§104): this panel takes ORDERS. A fresh sentence naming a
    // customer and a feed is an order, not a weigh capture missing its
    // action — the parser's "Tare or full weight?" is the weigh path's
    // question and it must not dead-end an order here. The parser itself
    // keeps asking it (the Telegram bot's weigh flow depends on it), so
    // the override lives in this component, which knows the context.
    // A named feed plus a quantity is a complete order; a named feed
    // with no quantity still approves, and the form's own Send blocks
    // with the named line error until a weight is given (§65.1a).
    // §115.8: the customer is no longer part of the test — Send
    // auto-assigns it. A fresh sentence naming a feed and no action
    // is an order whether or not a customer was named.
    if (
      !pendingParsed &&
      parsed.feedNumber !== undefined &&
      parsed.action === undefined &&
      parsed.ambiguous === undefined
    ) {
      delete parsed.question;
    }

    if (parsed.ambiguous) {
      const pair = extractPair(parsed.ambiguous);
      if (pair) {
        setPendingAmbiguous({ raw: text, parsed });
        setAmbiguityOptions(pair);
        addPiMessage(`Did you say ${pair.a} or ${pair.b}? Tap one:`);
      } else {
        setPendingAmbiguous({ raw: text, parsed });
        addPiMessage(`Did you say ${parsed.ambiguous}? Tap one:`);
      }
      return;
    }

    // Pass 92 (§106): "pellets" names two feeds — ask WHICH pellets,
    // with two tap choices, instead of the generic question. This one
    // branch serves the fresh sentence and the merged fragment alike:
    // both arrive here with the pellets question and the candidates on
    // the parse. The question only fires when it IS the current
    // question — a missing customer is asked first ("Which
    // customer?"), and the candidates ride on the pending parse until
    // the customer is answered.
    if (parsed.feedCandidates !== undefined && pelletsQ !== null && parsed.question === pelletsQ) {
      setPendingParsed(parsed);
      setFeedChoiceOptions(parsed.feedCandidates);
      addPiMessage(parsed.question);
      return;
    }

    continueParsed(parsed);
  };

  const parseTyped = () => {
    if (!typedValue.trim()) return;
    const text = typedValue.trim();
    setTypedValue("");
    handleTranscript(text);
  };

  const chooseAmbiguity = (choice: string) => {
    setAmbiguityOptions(null);
    if (!pendingAmbiguous) return;
    const resolved: ParsedOrder = { ...pendingAmbiguous.parsed };
    setPendingAmbiguous(null);
    delete resolved.ambiguous;
    // The choice IS the number — overwrite the parser's first guess, on
    // the field the ambiguous word came from. Tapping 60 after
    // "sixteen" must give 60, not keep the guessed 16.
    if (resolved.ambiguousField === "feed") resolved.feedNumber = parseInt(choice, 10);
    else resolved.customerNumber = parseInt(choice, 10);
    delete resolved.ambiguousField;
    if (resolved.customerNumber === undefined && resolved.action !== undefined) resolved.question = "Which customer?";
    // Pass 93 (§107): feed before action, same as the parser — a
    // resolved number that still leaves the feed missing asks "Which
    // feed?" instead of assuming weigh intent.
    else if (resolved.feedNumber === undefined) resolved.question = "Which feed?";
    else if (resolved.action === undefined && resolved.customerNumber !== undefined) resolved.question = "Tare or full weight?";
    else delete resolved.question;
    // Pass 92 (§106): the resolved parse may still carry the pellets
    // candidates ("customer sixteen pellets 200 pounds" was ambiguous
    // AND pellets-named) — the feed question surfaces once the number
    // is settled, instead of the generic weigh question.
    if (
      resolved.feedCandidates !== undefined &&
      resolved.feedNumber === undefined &&
      resolved.customerNumber !== undefined &&
      pelletsQ
    ) {
      resolved.question = pelletsQ;
      setPendingParsed(resolved);
      setFeedChoiceOptions(resolved.feedCandidates);
      addPiMessage(pelletsQ);
      return;
    }
    continueParsed(resolved);
  };

  // Pass 92 (§106): tapping a pellets choice completes the parse exactly
  // as if the clerk had typed that feed. The tap IS the feed name — the
  // completed sentence reads under the Pass 90 order rule: a customer +
  // feed with no action word approves as ORDER; a weigh word already in
  // the sentence keeps its FULL WEIGHT / TARE label. The pending parse
  // carries the customer, quantity, and action; only the feed was
  // missing, and the tap fills it.
  const chooseFeedChoice = (feedNumber: number) => {
    setFeedChoiceOptions(null);
    if (!pendingParsed) return;
    const resolved: ParsedOrder = { ...pendingParsed, feedNumber };
    delete resolved.feedCandidates;
    // §115.8: a pellets choice on an order approves it — the number
    // is auto-assigned. Only a capture still asks for its customer.
    if (resolved.customerNumber === undefined && resolved.action !== undefined) resolved.question = "Which customer?";
    else delete resolved.question;
    continueParsed(resolved);
  };

  const fixIt = () => {
    setApproval(null);
    setAmbiguityOptions(null);
    setFeedChoiceOptions(null);
    setPendingParsed(null);
  };

  const sendOrder = () => {
    if (!approval) return;
    const { customerNumber, feedNumber, quantityLb, delivery } = approval.draft;
    onOrderReady({ customerNumber, feedNumber, quantityLb, delivery: delivery === true, action: approval.parsed.action });
    // Fills the form only — the order is NOT sent until "Send order" on
    // the form is tapped. Say so, plainly. A capture names its
    // customer (it addresses an existing one); an order names no
    // number yet — Send assigns it, and the form shows the next one.
    addPiMessage(
      approval.parsed.action
        ? `Filled in. Customer ${customerNumber}, Feed ${feedNumber ?? "?"}. Check it, then send it.`
        : `Filled in. Feed ${feedNumber ?? "?"}. Check it, then send it.`
    );
    setApproval(null);
    setAmbiguityOptions(null);
    setFeedChoiceOptions(null);
    setPendingParsed(null);
  };

  const MicButton = () => (
    <>
      {supported && (
        <>
          <button
            type="button"
            onClick={handleMicClick}
            className={isListening ? "listening-ring" : undefined}
            style={{
              width: 72,
              height: 72,
              borderRadius: "50%",
              backgroundColor: isListening ? "var(--color-danger)" : "var(--color-maroon)",
              border: "none",
              color: "var(--color-paper)",
              fontSize: 18,
              fontWeight: 600,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            <Mic size={20} strokeWidth={2} color="var(--color-paper)" />
          </button>
          {isListening && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, marginLeft: 12 }}>
              <ThinkingOrb size={20} color="var(--color-maroon)" />
              <span style={{ fontSize: 14, color: "var(--color-ink-soft)" }}>Listening…</span>
            </span>
          )}
          {listeningError && <span style={{ marginLeft: 8, fontSize: 13, color: "var(--color-danger)" }}>{listeningError}</span>}
        </>
      )}
    </>
  );

  return (
    <section className="text-ink font-sans">
      <div className="mb-2">
        <h2 className="text-[18px] font-bold text-ink mb-1">Talk to take an order</h2>
        <p className="text-[15px] text-ink-soft">Tap the button, say the order, check it, then send it.</p>
      </div>

      <div className="rounded-lg border border-line p-1.5 mb-3 flex items-center gap-2">
        {supported ? (
          <>
            <Mic size={18} strokeWidth={2} color="var(--color-maroon)" />
            <span className="text-[14px] text-ink">Voice listening is on this device.</span>
          </>
        ) : (
          <>
            <VolumeX size={18} strokeWidth={2} color="var(--color-warning)" />
            <span className="text-[14px] px-3 py-1 rounded-md" style={{ color: "var(--color-warning-text)", background: "var(--color-white)" }}>
              Talk is not available in this browser. Type the order below and it works the same way.
            </span>
          </>
        )}
      </div>

      {supported ? (
        <BorderBeam colorVariant="gold" theme="light" active={isListening} duration={2.4} className="mb-4" style={{ borderRadius: 8 }}>
          <div style={{ padding: 4 }}>
            <MicButton />
          </div>
        </BorderBeam>
      ) : null}
      {/* Pass 30 (§45): the else branch used to be a bare <div
          className="mb-4"> around MicButton — but MicButton renders
          an empty fragment when talk is not supported here, so the wrapper
          was 16px of margin for content that is not there. At 4 feed
          lines those 16px are a third of what Send order needs to fit
          at 820px. Supported, the mic button keeps its wrapper and
          margin; not supported, there is no wrapper at all. */}

      {transcript.length === 0 ? (
        !supported ? null : (
        <div className="rounded-lg border border-line bg-white p-3 mb-3 flex items-center gap-2" role="status">
          <Mic size={16} strokeWidth={2} color="var(--color-ink-soft)" />
          <span className="text-[15px] text-ink-soft">Voice notes. Nothing captured yet. Tap the mic or type below.</span>
        </div>
        )
      ) : (
        <div ref={transcriptRef} data-testid="voice-transcript" className="rounded-lg border border-line bg-white min-h-[120px] max-h-[280px] overflow-y-auto p-3 mb-4 flex flex-col gap-3">
          {transcript.map((msg, i) => (
            <div
              key={i}
              className={`flex items-end gap-2 max-w-[85%] ${msg.from === "you" ? "self-end" : "self-start"}`}
            >
              <div className={`rounded-lg px-3 py-2 text-[16px] leading-[1.4] whitespace-pre-wrap ${msg.from === "you" ? "bg-maroon text-paper" : "bg-cream-dark text-ink"}`} style={msg.from === "you" ? { borderBottomRightRadius: 2 } : { borderBottomLeftRadius: 2 }}>
                {msg.text}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mb-2 flex gap-2 items-end">
        <input
          type="text"
          value={typedValue}
          onChange={(e) => setTypedValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && parseTyped()}
          placeholder='Type it like you would say it: "cracked corn 130 pounds" or "42 7 capture"'
          className="input flex-1 min-w-0"
        />
        <button
          type="button"
          onClick={parseTyped}
          disabled={!typedValue.trim()}
          className="btn btn-primary"
          style={{ width: 92, height: 48 }}
        >
          <Send size={18} strokeWidth={2} color="var(--color-paper)" /> Send
        </button>
      </div>

      {/* Pass 24 (§39): the italic pending-question line is deleted. It
          duplicated the pi bubble in the transcript directly above the
          input — the same question twice, ~100px apart. The bubble is
          the prompt now that the box auto-scrolls to it; the question
          still renders exactly once, as the latest pi message. */}
      {ambiguityOptions && (
        <div className="mb-3 flex gap-2">
          <button
            type="button"
            onClick={() => chooseAmbiguity(ambiguityOptions.a)}
            className="btn btn-primary flex-1"
            style={{ height: 56 }}
          >
            {ambiguityOptions.a}
          </button>
          <button
            type="button"
            onClick={() => chooseAmbiguity(ambiguityOptions.b)}
            className="btn btn-primary flex-1"
            style={{ height: 56 }}
          >
            {ambiguityOptions.b}
          </button>
        </div>
      )}

      {/* Pass 92 (§106): the pellets tap-choice — same row shape as the
          ambiguity buttons above, same 56px height, full feed names so
          the clerk taps what they mean. Labels come from the store's
          feed list so they can never drift from it. */}
      {feedChoiceOptions && (
        <div className="mb-3 flex gap-2">
          {feedChoiceOptions.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => chooseFeedChoice(n)}
              className="btn btn-primary flex-1"
              style={{ height: 56 }}
            >
              {feeds.find((f) => f.feedNumber === n)?.feedName ?? feedName(n)}
            </button>
          ))}
        </div>
      )}

      {approval && (
        <div className="card mb-4" style={{ padding: 16 }}>
          <div className="mb-2">
            <span className="text-[18px] font-bold text-ink">Customer {approval.parsed.action ? approval.parsed.customerNumber : nextCustomerNumber}</span>
          </div>
          {approval.parsed.feedNumber !== undefined && (
            <div className="text-[15px] text-ink-soft mb-1">
              Feed {approval.parsed.feedNumber} · {feeds.find((f) => f.feedNumber === approval.parsed.feedNumber)?.feedName ?? feedName(approval.parsed.feedNumber)}
            </div>
          )}
          {approval.parsed.quantityLb && (
            <div className="text-[15px] text-ink-soft mb-1">{approval.parsed.quantityLb} lbs</div>
          )}
          {approval.parsed.delivery && (
            <span className="tag tag-delivery mb-2">
              DELIVERY
            </span>
          )}
          <div className="text-[13px] font-label text-ink-soft uppercase mb-2">
            {approval.parsed.action === "full" ? "Full Weight" : approval.parsed.action === "tare" ? "Tare" : "Order"}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={sendOrder}
              className="btn btn-primary flex-1"
              style={{ height: 56 }}
            >
              Send order
            </button>
            <button
              type="button"
              onClick={fixIt}
              className="btn btn-secondary"
              style={{ width: 100, height: 56 }}
            >
              <Pencil size={16} strokeWidth={2} color="var(--color-ink-soft)" /> Fix it
            </button>
          </div>
        </div>
      )}

      {/* Defect 6: the Try line duplicated the input placeholder and
          cost ~25px the 820px form needs. The placeholder says it. */}
    </section>
  );
}

// Pass 50 (§65): a lone number as the whole transcript — digits ("16")
// or number words ("sixteen", "sixty seven"). Returns undefined unless
// the ENTIRE text is one number, so "16 7 capture" and "400 pounds"
// never land here (the parser already reads those). "one hundred"
// sums the same way the parser's wordsToNumber does; customers and
// feeds are small numbers, so that shared edge stays out of scope.
function bareNumberValue(text: string): number | undefined {
  // Punctuation at the edges ("16.", "16?") is stripped: a spoken
  // transcript can end in a period, and the keyword forms already
  // tolerate it (the parser's number regexes are unanchored), so the
  // bare-number answer must too — otherwise "16." re-asks.
  const t = text.toLowerCase().trim().replace(/-/g, " ").replace(/\s+/g, " ").replace(/^[.,!?;:]+|[.,!?;:]+$/g, "");
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  const words = t.split(" ");
  if (words.length === 0 || words.some((w) => !(w in WORD_TO_NUM))) return undefined;
  return words.reduce((sum, w) => sum + WORD_TO_NUM[w], 0);
}

function extractPair(text: string): { a: string; b: string } | null {
  const words = text.toLowerCase().split(/[^a-z]+/);
  const nums = words.map((w) => WORD_TO_NUM[w]).filter((n): n is number => typeof n === "number");
  if (nums.length === 2) {
    return { a: nums[0].toString(), b: nums[1].toString() };
  }
  return null;
}

