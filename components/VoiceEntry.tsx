"use client";

import { useState } from "react";
import { Mic, MicOff, Send, Pencil, VolumeX, CheckCircle2 } from "lucide-react";
import { BorderBeam } from "border-beam";
import { ThinkingOrb } from "thinking-orbs";
import { parseVoiceText, voiceServiceConnected, ParsedOrder } from "../lib/voice";
import { feedName } from "../lib/data";

const WORD_TO_NUM: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100
};

type Message = { from: "you" | "pi"; text: string };

const PAPER = "#FAF7F2";
const WHITE = "#FFFFFF";
const MAROON = "#862835";
const MAROON_HOVER = "#6A1D22";
const MAROON_PRESSED = "#5F1D26";
const INK = "#2B2622";
const INK_SOFT = "#5A534C";
const BORDER = "#E3DCD6";
const INPUT_BORDER = "#D5CFC7";
const SUCCESS = "#2E7D32";
const WARNING = "#B7791F";
const DANGER = "#B3261E";
const GOLD = "#D9A441";
const GOLD_BG = "#FBF3DC";

export default function VoiceEntry({
  onOrderReady
}: {
  onOrderReady: (draft: { customerNumber: number; feedNumber?: number; quantityLb?: number; delivery: boolean }) => void;
}) {
  const connected = voiceServiceConnected();
  const [isListening, setIsListening] = useState(false);
  const [listeningError, setListeningError] = useState(false);
  const [listeningTimeout, setListeningTimeout] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [transcript, setTranscript] = useState<Message[]>([]);
  const [typedValue, setTypedValue] = useState("");
  const [approval, setApproval] = useState<{ parsed: ParsedOrder; draft: any } | null>(null);
  const [ambiguityOptions, setAmbiguityOptions] = useState<{ a: string; b: string } | null>(null);
  const [awaitingQuestion, setAwaitingQuestion] = useState("");

  const addUserMessage = (text: string) => {
    setTranscript((prev) => [...prev, { from: "you", text }]);
  };

  const addPiMessage = (text: string) => {
    setTranscript((prev) => [...prev, { from: "pi", text }]);
  };

  const handleMicClick = () => {
    if (!connected) return;
    if (isListening) {
      setIsListening(false);
      setListeningError(false);
      if (listeningTimeout) {
        clearTimeout(listeningTimeout);
        setListeningTimeout(null);
      }
      return;
    }
    setIsListening(true);
    setListeningError(false);
    // 10s safety timeout so the mic never spins forever
    const timer = setTimeout(() => {
      setIsListening(false);
      setListeningError(true);
      setListeningTimeout(null);
    }, 10000);
    setListeningTimeout(timer);
  };

  const parseTyped = () => {
    if (!typedValue.trim()) return;
    const text = typedValue.trim();
    setTypedValue("");
    addUserMessage(text);
    setApproval(null);
    setAmbiguityOptions(null);
    setAwaitingQuestion("");

    const parsed = parseVoiceText(text);

    if (parsed.ambiguous) {
      const pair = extractPair(parsed.ambiguous);
      if (pair) {
        setAmbiguityOptions(pair);
        addPiMessage(`Did you say ${pair.a} or ${pair.b}? Tap one:`);
      } else {
        addPiMessage(`Did you say ${parsed.ambiguous}? Tap one:`);
      }
      return;
    }

    if (parsed.question) {
      setAwaitingQuestion(parsed.question);
      addPiMessage(parsed.question);
      return;
    }

    const draft = {
      customerNumber: parsed.customerNumber ?? 0,
      feedNumber: parsed.feedNumber,
      quantityLb: parsed.quantityLb,
      delivery: parsed.delivery === true
    };
    setApproval({ parsed, draft });
  };

  const chooseAmbiguity = (choice: string) => {
    setTypedValue(choice);
    setAmbiguityOptions(null);
    parseTyped();
  };

  const fixIt = () => {
    setApproval(null);
    setAmbiguityOptions(null);
    setAwaitingQuestion("");
  };

  const sendOrder = () => {
    if (!approval) return;
    const { customerNumber, feedNumber, quantityLb, delivery } = approval.draft;
    onOrderReady({ customerNumber, feedNumber, quantityLb, delivery: delivery === true });
    addPiMessage(`Order sent — Customer ${customerNumber}, Feed ${feedNumber ?? "?"}.`);
    setApproval(null);
    setAmbiguityOptions(null);
    setAwaitingQuestion("");
  };

  const bubbleColor = (from: "you" | "pi") => (from === "you" ? "#F6E8E9" : "#F0EBE4");

  const MicButton = () => (
    <>
      <button
        type="button"
        onClick={handleMicClick}
        disabled={!connected}
        style={{
          width: connected ? 72 : 230,
          height: connected ? 72 : 56,
          borderRadius: connected ? "50%" : 6,
          backgroundColor: !connected ? "#D5CFC7" : isListening ? DANGER : MAROON,
          border: "none",
          color: WHITE,
          fontSize: 18,
          fontWeight: 600,
          fontFamily: '"Roboto", system-ui, sans-serif',
          cursor: !connected ? "not-allowed" : "pointer",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          opacity: !connected ? 0.6 : 1,
          boxShadow: isListening && connected ? `0 0 0 6px rgba(134, 40, 53, 0.35)` : "none",
          animation: isListening && connected ? "pulse 2s infinite" : "none",
        }}
      >
        {!connected ? <MicOff size={20} strokeWidth={2} color={INK_SOFT} /> : <Mic size={20} strokeWidth={2} color={WHITE} />}
        <span style={{ display: connected ? "none" : "block", marginLeft: connected ? 0 : 8 }}>
          {!connected ? "Voice not connected yet" : isListening ? "Listening…" : "Tap to speak"}
        </span>
      </button>
      {connected && isListening && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, marginLeft: 12, verticalAlign: "middle" }}>
          <ThinkingOrb size={20} color="#862835" />
          <span style={{ fontSize: 14, color: INK_SOFT }}>Listening…</span>
        </span>
      )}
      {listeningError && <span style={{ marginLeft: 8, fontSize: 13, color: DANGER }}>Didn't catch that. Tap to try again.</span>}
    </>
  );

  return (
    <div style={{
      backgroundColor: PAPER,
      minHeight: "100vh",
      color: INK,
      fontFamily: '"Roboto", system-ui, sans-serif',
      padding: 24
    }}>
      <div style={{ maxWidth: 700, margin: "0 auto" }}>
        <div style={{ marginBottom: 16 }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700, color: INK }}>Talk to take an order</h1>
          <p style={{ margin: 4, fontSize: 15, color: INK_SOFT }}>Tap the button, say the order, check it, then send it.</p>
        </div>

        <div style={{
          backgroundColor: connected ? WHITE : GOLD_BG,
          border: `1px solid ${connected ? BORDER : WARNING}`,
          borderRadius: 8,
          padding: 14,
          marginBottom: 16,
          display: "flex",
          alignItems: "center",
          gap: 10
        }}>
          {connected ? <Mic size={18} strokeWidth={2} color={MAROON} /> : <VolumeX size={18} strokeWidth={2} color={WARNING} />}
          <span style={{ fontSize: 14, color: connected ? INK : WARNING }}>
            {connected ? "Voice listening is connected." : "Voice listening is not connected yet — the Pi voice service is not set up. Type the order below and it works the same way."}
          </span>
        </div>

        {/* Border beam (gold) rides the listening card border only while
            listening — brand §11 restraint table. Thinking orb shows next
            to "Listening…" while the Pi works. Both stop the instant
            listening stops. When voice is not connected there is no beam. */}
        {connected ? (
          <BorderBeam colorVariant="gold" theme="light" active={isListening} duration={2.4} style={{ borderRadius: 8, marginBottom: 16 }}>
            <div style={{ padding: 4 }}>
              <MicButton />
            </div>
          </BorderBeam>
        ) : (
          <div style={{ marginBottom: 16 }}>
            <MicButton />
          </div>
        )}

        <div style={{
          backgroundColor: WHITE,
          border: `1px solid ${BORDER}`,
          borderRadius: 8,
          minHeight: 220,
          maxHeight: 420,
          overflowY: "auto",
          marginBottom: 16,
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 10
        }}>
          {transcript.map((msg, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                alignItems: "flex-end",
                gap: 8,
                maxWidth: "85%",
                alignSelf: msg.from === "you" ? "flex-end" : "flex-start"
              }}
            >
              <div style={{
                padding: "8 12".replace(" ", "px ").replace(" ", "px "),
                backgroundColor: bubbleColor(msg.from),
                borderRadius: 8,
                color: INK,
                fontSize: 18,
                lineHeight: 1.4,
                whiteSpace: "pre-wrap",
                paddingTop: 8,
                paddingBottom: 8,
                paddingLeft: 12,
                paddingRight: 12
              }}>
                {msg.text}
              </div>
            </div>
          ))}
        </div>

        <div style={{ marginBottom: 12, display: "flex", gap: 8, alignItems: "flex-end" }}>
          <input
            type="text"
            value={typedValue}
            onChange={(e) => setTypedValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && parseTyped()}
            placeholder='Type it like you would say it — "customer 16 feed 7" or "16 7 capture"'
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 17,
              fontFamily: '"Roboto", system-ui, sans-serif',
              padding: "12 14".replace(" ", "px ").replace(" ", "px "),
              border: `1px solid ${INPUT_BORDER}`,
              borderRadius: 6,
              color: INK,
              backgroundColor: WHITE,
              outline: "none"
            }}
          />
          <button
            type="button"
            onClick={parseTyped}
            disabled={!typedValue.trim()}
            style={{
              width: 92,
              height: 56,
              borderRadius: 6,
              backgroundColor: !typedValue.trim() ? "#D5CFC7" : MAROON,
              border: "none",
              color: WHITE,
              fontSize: 18,
              fontWeight: 600,
              fontFamily: '"Roboto", system-ui, sans-serif',
              cursor: !typedValue.trim() ? "not-allowed" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6
            }}
          >
            <Send size={18} strokeWidth={2} color={WHITE} /> Send
          </button>
        </div>

        {awaitingQuestion && (
          <div style={{ marginBottom: 12, fontSize: 14, color: INK_SOFT, fontStyle: "italic" }}>
            {awaitingQuestion}
          </div>
        )}

        {ambiguityOptions && (
          <div style={{ marginBottom: 12, display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => chooseAmbiguity(ambiguityOptions.a)}
              style={{
                flex: 1,
                height: 56,
                borderRadius: 6,
                backgroundColor: MAROON,
                border: "none",
                color: WHITE,
                fontSize: 18,
                fontWeight: 600,
                fontFamily: '"Roboto", system-ui, sans-serif',
                cursor: "pointer"
              }}
            >
              {ambiguityOptions.a}
            </button>
            <button
              type="button"
              onClick={() => chooseAmbiguity(ambiguityOptions.b)}
              style={{
                flex: 1,
                height: 56,
                borderRadius: 6,
                backgroundColor: MAROON,
                border: "none",
                color: WHITE,
                fontSize: 18,
                fontWeight: 600,
                fontFamily: '"Roboto", system-ui, sans-serif',
                cursor: "pointer"
              }}
            >
              {ambiguityOptions.b}
            </button>
          </div>
        )}

        {approval && (
          <div style={{
            backgroundColor: WHITE,
            border: `1px solid ${BORDER}`,
            borderRadius: 8,
            padding: 16,
            marginBottom: 16,
            display: "flex",
            flexDirection: "column",
            gap: 10
          }}>
            <div style={{ fontSize: 15, color: INK, fontWeight: 600, display: "flex", gap: 6, alignItems: "baseline" }}>
              <span>Customer {approval.parsed.customerNumber}</span>
            </div>
            <div style={{ fontSize: 15, color: INK_SOFT }}>
              Feed {approval.parsed.feedNumber} · {feedName(approval.parsed.feedNumber ?? 0)}
            </div>
            {approval.parsed.quantityLb && (
              <div style={{ fontSize: 15, color: INK_SOFT }}>{approval.parsed.quantityLb} lbs</div>
            )}
            {approval.parsed.delivery && (
              <div style={{
                fontSize: 13,
                fontWeight: 600,
                color: "#7a5a14",
                backgroundColor: "#FDEED5",
                border: `1px solid ${GOLD}`,
                borderRadius: 6,
                padding: "4 10".replace(" ", "px ").replace(" ", "px "),
                width: "fit-content"
              }}>
                DELIVERY
              </div>
            )}
            <div style={{ fontSize: 15, color: INK_SOFT }}>{approval.parsed.quantityLb ? "Full Weight" : "Tare"}</div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={sendOrder}
                style={{
                  flex: 1,
                  height: 56,
                  borderRadius: 6,
                  backgroundColor: MAROON,
                  border: "none",
                  color: WHITE,
                  fontSize: 18,
                  fontWeight: 600,
                  fontFamily: '"Roboto", system-ui, sans-serif',
                  cursor: "pointer"
                }}
              >
                Send order
              </button>
              <button
                type="button"
                onClick={fixIt}
                style={{
                  width: 100,
                  height: 56,
                  borderRadius: 6,
                  backgroundColor: "transparent",
                  border: `1px solid ${BORDER}`,
                  color: INK,
                  fontSize: 18,
                  fontWeight: 600,
                  fontFamily: '"Roboto", system-ui, sans-serif',
                  cursor: "pointer"
                }}
              >
                <Pencil size={16} strokeWidth={2} color={INK_SOFT} /> Fix it
              </button>
            </div>
          </div>
        )}

        <p style={{ fontSize: 13, color: INK_SOFT, margin: 0 }}>
          Try: "16 7 capture" · "customer 16 feed 7" · "it's a delivery"
        </p>
      </div>

      <style jsx>{`
        @keyframes pulse {
          0%, 100% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.05); opacity: 0.85; }
        }
      `}</style>
    </div>
  );
}

function extractPair(text: string): { a: string; b: string } | null {
  const words = text.toLowerCase().split(/\s+/);
  const nums = words.map((w) => WORD_TO_NUM[w]).filter((n): n is number => typeof n === "number");
  if (nums.length === 2) {
    return { a: nums[0].toString(), b: nums[1].toString() };
  }
  return null;
}