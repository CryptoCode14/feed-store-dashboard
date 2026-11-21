// Voice entry — deterministic parser + MediaRecorder capture.
// Per the v2 research verdict: Web Speech API is NOT the primary path on
// iOS (fails silently in an installed PWA). The real path is MediaRecorder
// -> POST clip to the on-Pi Whisper endpoint -> this parser. That endpoint
// does not exist in this round, so the voice path is an honest stub
// (lib/voice.ts: VOICE_ENDPOINT unset -> "voice service not connected yet").
// The TYPED path below is fully working end to end and uses the same parser
// the Telegram bot uses (telegram/parser.py mirrors these rules).
//
// Parser rules (terminology sheet):
//  - customer: "customer 16" / "cust 16" / "ticket 16" / bare leading number
//  - feed: "feed 7" / "feed number 7" / "feed code 7" / "product 7"
//  - action: tare / empty / full weight / final / gross / total / capture / weigh it
//  - delivery: "delivery" / "it's a delivery" / "deliver it" / "for delivery"
//  - quantity: "<n> pounds" / "<n> lb" / "<n> lbs"
//  - number words: sixteen, sixty, etc. (ambiguous pairs flagged, never guessed)

export interface ParsedOrder {
  customerNumber?: number;
  feedNumber?: number;
  quantityLb?: number;
  action?: "tare" | "full";
  delivery?: boolean;
  /** raw transcript, for the review screen */
  raw: string;
  /** one short question when something is missing, per the terminology sheet */
  question?: string;
  /** set when a number word is ambiguous (sixteen vs sixty) */
  ambiguous?: string;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80,
  ninety: 90, hundred: 100,
};

// Pairs Whisper / speech commonly confuses. Never guess silently.
const AMBIGUOUS_PAIRS: [string, string][] = [
  ["sixteen", "sixty"],
  ["seventeen", "seventy"],
  ["eighteen", "eighty"],
  ["nineteen", "ninety"],
  ["fifteen", "fifty"],
  ["fourteen", "forty"],
  ["thirteen", "thirty"],
];

function wordsToNumber(text: string): number | undefined {
  const t = text.toLowerCase().replace(/-/g, " ");
  const m = t.match(/\d+/);
  if (m) return parseInt(m[0], 10);
  // "sixty seven" style
  let total = 0;
  let seen = false;
  for (const w of t.split(/\s+/)) {
    if (w in NUMBER_WORDS) {
      total += NUMBER_WORDS[w];
      seen = true;
    }
  }
  return seen ? total : undefined;
}

export function parseVoiceText(raw: string): ParsedOrder {
  const text = raw.toLowerCase().trim();
  const out: ParsedOrder = { raw };

  // ambiguous number words — flag, do not guess
  for (const [a, b] of AMBIGUOUS_PAIRS) {
    if (text.includes(a) || text.includes(b)) {
      // only ambiguous if no digits pin it down
      if (!/\d/.test(text)) {
        out.ambiguous = `Did you say ${a} or ${b}?`;
      }
    }
  }

  // delivery
  if (/\b(deliver|delivery|for delivery|it'?s a delivery)\b/.test(text)) {
    out.delivery = true;
  }

  // action
  if (/\b(tare|empty|empty weight|tare weight)\b/.test(text)) out.action = "tare";
  else if (/\b(full weight|final weight|gross|total weight|capture|weigh it|get weight|full|weigh)\b/.test(text))
    out.action = "full";

  // customer number: "customer 16" / "cust 16" / "ticket 16"
  const cust = text.match(/(?:customer|cust|ticket)(?:\s+number)?\s+(\d+|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/);
  if (cust) out.customerNumber = wordsToNumber(cust[1]);
  else {
    // bare leading number: "16 7 capture"
    const lead = text.match(/^(\d+)\s+(\d+)/);
    if (lead) {
      out.customerNumber = parseInt(lead[1], 10);
      out.feedNumber = parseInt(lead[2], 10);
    }
  }

  // feed number
  const feed = text.match(/(?:feed|product)(?:\s+(?:number|code))?\s+(\d+|seven|eight|nine|ten|eleven)/);
  if (feed) out.feedNumber = wordsToNumber(feed[1]);

  // quantity: "400 pounds" / "400 lb"
  const qty = text.match(/(\d+)\s*(?:pounds?|lbs?)\b/);
  if (qty) out.quantityLb = parseInt(qty[1], 10);

  // the one short question when something is missing
  if (out.customerNumber === undefined) out.question = "Which customer?";
  else if (out.action === "full" && out.feedNumber === undefined) out.question = "Which feed?";
  else if (out.action === undefined) out.question = "Tare or full weight?";

  return out;
}

/** Net math, per the terminology sheet: Net = Full Weight - Last Weight.
 *  Last Weight is the tare for the first barrel, then the last Full Weight. */
export function netWeight(fullWeightLb: number, lastWeightLb: number): number {
  return fullWeightLb - lastWeightLb;
}

/** Voice endpoint config. Empty = not connected yet (honest stub state).
 *  Set NEXT_PUBLIC_VOICE_ENDPOINT to the Pi Whisper URL when it exists. */
export const VOICE_ENDPOINT =
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_VOICE_ENDPOINT) || "";

export function voiceServiceConnected(): boolean {
  return VOICE_ENDPOINT.length > 0;
}

/** Record a short clip with MediaRecorder and POST it to the Pi Whisper
 *  endpoint. Returns the transcript, or throws with a plain-words message.
 *  Not called anywhere until VOICE_ENDPOINT is set — the UI shows the
 *  "voice service not connected yet" state instead. */
export async function recordAndTranscribe(
  onStatus: (s: string) => void
): Promise<string> {
  if (!voiceServiceConnected()) {
    throw new Error("Voice service is not connected yet. Type the order instead — it works the same way.");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This device cannot record audio here. Type the order instead.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((m) =>
    typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)
  );
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const done = new Promise<Blob>((resolve) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType }));
  });
  rec.start();
  onStatus("Listening… tap Stop when you are done.");
  // caller stops via returned handle — simplified: auto-stop after 15s
  await new Promise((r) => setTimeout(r, 15000));
  if (rec.state !== "inactive") rec.stop();
  const blob = await done;
  stream.getTracks().forEach((t) => t.stop());
  const fd = new FormData();
  fd.append("audio", blob, "order.webm");
  const res = await fetch(`${VOICE_ENDPOINT}/api/voice`, { method: "POST", body: fd });
  if (!res.ok) throw new Error("The voice service did not answer. Type the order instead.");
  const data = await res.json();
  return data.transcript as string;
}
