// Voice entry — deterministic parser + on-device talk-to-text.
// Verdict (§115): the path is the browser Web Speech API on the
// device itself. It works in a Safari tab on iOS 14.5+ and in Chrome
// desktop; in an installed iOS PWA it historically failed silently,
// but 2026 device tests on iOS 18.7 report it working installed too.
// It is server-based behind the scenes (Apple/Google), so it needs
// network, a user gesture, and mic permission. One utterance per tap
// (iOS ignores continuous mode). The MediaRecorder -> Pi Whisper path
// below is NOT built: VOICE_ENDPOINT is unset, and startRecording
// stays as the later Pi path, not the live one.
// The TYPED path below is fully working end to end and uses the same parser
// the Telegram bot uses (telegram/parser.py mirrors these rules).
//
// Parser rules (terminology sheet):
//  - customer: "customer 42" / "cust 42" / "ticket 42" / bare leading number
//  - feed: "feed 7" / "feed number 7" / "feed code 7" / "product 7"
//  - action: tare / empty / full weight / final / gross / total / capture / weigh it
//  - delivery: "delivery" / "it's a delivery" / "deliver it" / "for delivery"
//  - quantity: "<n> pounds" / "<n> lb" / "<n> lbs"
//  - number words: sixteen, sixty, etc. (ambiguous pairs flagged, never guessed)
//  - feed name: the names on the store's Settings feed list, passed in
//    (Pass 90, §104 — the names resolve from the LIVE list, so the
//    parser knows exactly the feeds the store sells, and no other)
//  - feed shorthand: a single word from a feed's name that maps to
//    exactly ONE feed on the list (Pass 91, §105 — derived from the
//    list, not a fixed table. "pellets" and "feed" do NOT resolve.)
//
// The feed list is a parameter, not a built-in: the live app has no
// feed list until the store fills it in Settings, so with an empty
// list only numeric feeds ("feed 7") resolve and names ask
// "Which feed?". Tests pass the fixture list (tests/fixtures.ts).
// The Telegram bot (telegram/parser.py) mirrors these rules with its
// own feed table — see the note in DESIGN.md §111.

import type { FeedItem } from "./data.ts";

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
  /** which number the ambiguous choice resolves */
  ambiguousField?: "customer" | "feed";
  /** set when a word names exactly two feeds ("pellets" = 9 and 11) —
   *  the front asks which one with two tap choices instead of guessing */
  feedCandidates?: number[];
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80,
  ninety: 90, hundred: 100,
};

// Feed vocabulary, derived from the store's list — never a fixed
// table. Full names resolve as-is; a single word from a feed's name
// is a shorthand ONLY when it maps to exactly one feed on the list
// (Pass 91, §105). "feed" never resolves: it is the numeric keyword
// ("feed 7"). "pellets" resolves only when one feed on the list
// carries the word; with two or more it is the ambiguity below, not
// a shorthand. With an empty list there is no vocabulary at all.
export function feedVocabulary(feeds: FeedItem[]): Array<{ phrase: string; feedNumber: number }> {
  const names = feeds.map((f) => ({ phrase: f.feedName.toLowerCase(), feedNumber: f.feedNumber }));
  const wordsByFeed = feeds.map((f) => ({
    feedNumber: f.feedNumber,
    words: f.feedName.toLowerCase().split(/\s+/),
  }));
  const shorthands: Array<{ phrase: string; feedNumber: number }> = [];
  for (const { feedNumber, words } of wordsByFeed) {
    for (const word of new Set(words)) {
      if (word === "feed") continue;
      const elsewhere = wordsByFeed.some((o) => o.feedNumber !== feedNumber && o.words.includes(word));
      if (!elsewhere) shorthands.push({ phrase: word, feedNumber });
    }
  }
  // Longest-first: a full name must win over its shorthand
  // when both match.
  return [...names, ...shorthands].sort((a, b) => b.phrase.length - a.phrase.length);
}

// "pellets" names every feed on the list whose name carries the word
// (Pass 92, §106). It resolves to none of them on its own — the
// parser carries the candidate list so the front can ask with tap
// choices. Fewer than two pellet feeds means no ambiguity: one
// resolves through the vocabulary above, zero means the word names
// nothing on the list. The question uses a colon, not an em dash:
// customer-facing copy carries zero em dashes (Westin's rule).
export function pelletsCandidates(feeds: FeedItem[]): number[] {
  return feeds
    .filter((f) => /\bpellets\b/.test(f.feedName.toLowerCase()))
    .map((f) => f.feedNumber);
}

export function pelletsQuestion(feeds: FeedItem[]): string | null {
  const candidates = pelletsCandidates(feeds);
  if (candidates.length < 2) return null;
  const short = (n: number) =>
    (feeds.find((f) => f.feedNumber === n)?.feedName ?? `Feed ${n}`).replace(/\s+pellets$/i, "");
  return `Which pellets: ${candidates.map(short).join(" or ")}?`;
}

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

/** Parse one typed or transcribed order sentence.
 *  `feeds` is the store's Settings feed list: feed names and
 *  shorthands resolve from it, and only from it. Defaults to empty
 *  (no list yet): numeric feeds still parse, names do not resolve. */
export function parseVoiceText(raw: string, feeds: FeedItem[] = []): ParsedOrder {
  // Normalise before matching: hyphens become spaces ("sixty-seven") and
  // runs of whitespace collapse, so a transcript's double space or
  // hyphen never breaks the compound branch below.
  const text = raw.toLowerCase().trim().replace(/-/g, " ").replace(/\s+/g, " ");
  const out: ParsedOrder = { raw };

  // delivery
  if (/\b(deliver|delivery|for delivery|it'?s a delivery)\b/.test(text)) {
    out.delivery = true;
  }

  // action
  if (/\b(tare|empty|empty weight|tare weight)\b/.test(text)) out.action = "tare";
  else if (/\b(full weight|final weight|gross|total weight|capture|weigh it|get weight|full|weigh)\b/.test(text))
    out.action = "full";

  // customer number: "customer 42" / "cust 42" / "ticket 42" — all number
  // words, longest-first, same as the feed regex: "seventy" must not match
  // as "seven", and a tens+ones compound ("sixty seven" = 67) must match
  // whole instead of stopping at the tens word. The customer regex was
  // capped at sixteen..ninety, so "customer seven" asked "Which customer?"
  // for a customer the user had already named.
  const cust = text.match(/(?:customer|cust|ticket)(?:\s+number)?\s+(\d+|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s+(?:one|two|three|four|five|six|seven|eight|nine)|seventy|eighty|ninety|seventeen|eighteen|nineteen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|twenty|thirty|forty|fifty|sixty|ten|nine|eight|seven|six|five|four|three|two|one|hundred)\b/);
  const custWord = cust?.[1];
  let leadCustWord: string | undefined;
  if (cust) out.customerNumber = wordsToNumber(cust[1]);
  else {
    // bare leading number: "16 7 capture" — or the word form a voice
    // transcript gives, "sixteen 7 capture". Second slot is digits only
    // on purpose: "sixty seven 7 capture" must NOT split into customer 60
    // / feed 7 (the true customer is 67), so a two-word lead falls
    // through to "Which customer?" instead of guessing. "hundred" is left
    // out for the same reason ("one hundred 7" would split into
    // customer 1 / feed 100).
    const lead = text.match(/^(\d+|seventy|eighty|ninety|seventeen|eighteen|nineteen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|twenty|thirty|forty|fifty|sixty|ten|nine|eight|seven|six|five|four|three|two|one)\s+(\d+)/);
    if (lead) {
      out.customerNumber = wordsToNumber(lead[1]);
      // Pass 93 (§107): "16 400 pounds" — the second number is the
      // quantity, not a feed. Take it as the feed only when it is not
      // immediately followed by a pounds/lb unit; the quantity regex
      // below still reads it as the quantity. "16 7 capture" is
      // unaffected (7 is not followed by a unit).
      if (!/^\s*(?:pounds?|lbs?)\b/.test(text.slice(lead[0].length))) {
        out.feedNumber = parseInt(lead[2], 10);
      }
      if (!/^\d+$/.test(lead[1])) leadCustWord = lead[1];
    }
  }

  // feed number — all number words, not just seven..eleven: a feed word
  // outside the known list must still parse (and flag if ambiguous)
  // instead of silently dropping the word. Longest-first alternation +
  // a word boundary: "seventy" must not match as "seven" (same for
  // eighty/ninety, seventeen/eighteen/nineteen).
  // Feed NAMES resolve before the numeric feed regex (Pass 90, §104),
  // and single-word shorthands resolve in the same loop (Pass 91, §105):
  // the combined list is tried longest-first with word boundaries, so a
  // a full name still wins over its shorthand
  // and a shorthand behaves exactly like a name — it skips the numeric
  // regex, wins on contradiction, and suppresses the ambiguous-word
  // flag. The regex alone turns a feed name ending in "feed" plus a
  // quantity ("… feed 200 pounds") into feedNumber 200, because
  // "feed 200" reads as a feed reference inside the name. Names are
  // tried longest-first with word boundaries, so a name match wins on
  // contradiction too: a named feed resolves to the named feed, not
  // the stated number. A name match also skips the ambiguous-word
  // flag from the number regex, so a number word inside a matched
  // name cannot flag a feed the name already settled.
  let nameMatched = false;
  const feedNames = feedVocabulary(feeds);
  for (const candidate of feedNames) {
    const escaped = candidate.phrase
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`).test(text)) {
      out.feedNumber = candidate.feedNumber;
      nameMatched = true;
      break;
    }
  }

  const feed = text.match(/(?:feed|product)(?:\s+(?:number|code))?\s+(\d+|seventy|eighty|ninety|seventeen|eighteen|nineteen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|twenty|thirty|forty|fifty|sixty|hundred|seven|eight|nine|ten)\b/);
  const feedWord = nameMatched ? undefined : feed?.[1];
  if (feed && !nameMatched) out.feedNumber = wordsToNumber(feed[1]);

  // "pellets" names two or more feeds on the list (Pass 92, §106)
  // and resolves to neither — instead the parser carries the
  // candidate list. Only when no feed resolved at all: a stated
  // number or a full name already
  // settles the feed, so neither raises candidates. Candidates ride
  // along even when the customer is missing, so the front can
  // surface the question once the customer is answered instead of
  // dropping the word.
  const pelletsWord = /\bpellets\b/.test(text) && out.feedNumber === undefined;
  const pelletList = pelletsCandidates(feeds);
  if (pelletsWord && pelletList.length >= 2) out.feedCandidates = [...pelletList];

  // quantity: "400 pounds" / "400 lb"
  const qty = text.match(/(\d+)\s*(?:pounds?|lbs?)\b/);
  if (qty) out.quantityLb = parseInt(qty[1], 10);

  // Ambiguous number words — flag, do not guess. Only when the ambiguous
  // word IS the customer or feed number. A digit elsewhere ("customer
  // sixteen feed 7") must not suppress the flag, and an ambiguous word
  // in another slot ("sixty pounds" = a quantity) must not raise it.
  const pairFor = (word: string | undefined): [string, string] | undefined => {
    if (!word) return undefined;
    for (const [a, b] of AMBIGUOUS_PAIRS) {
      if (word === a || word === b) return [a, b];
    }
    return undefined;
  };
  const custPair = pairFor(custWord) ?? pairFor(leadCustWord);
  const feedPair = pairFor(feedWord);
  if (custPair) {
    out.ambiguous = `${custPair[0]} or ${custPair[1]}`;
    out.ambiguousField = "customer";
  } else if (feedPair) {
    out.ambiguous = `${feedPair[0]} or ${feedPair[1]}`;
    out.ambiguousField = "feed";
  } else if (/^(sixteen|seventeen|eighteen|nineteen|fifteen|fourteen|thirteen|sixty|seventy|eighty|ninety|fifty|forty|thirty)$/.test(text)) {
    // Bare answer to "Which customer?" — just the word, nothing else.
    const barePair = pairFor(text);
    if (barePair) {
      out.ambiguous = `${barePair[0]} or ${barePair[1]}`;
      out.ambiguousField = "customer";
    }
  }

  // the one short question when something is missing
  // Pass 93 (§107): feed is asked BEFORE action. "customer 42 400
  // pounds" — customer known, feed missing, action unknown — used to
  // ask "Tare or full weight?", assuming weigh intent for a sentence
  // that is genuinely ambiguous between an order and a weigh capture.
  // Feed is the next missing fact on BOTH paths (an order needs its
  // feed; a capture needs its feed too), so "Which feed?" asks the
  // next fact in order and the action question still follows once the
  // feed is known. A tare with no feed now asks too — before, it
  // asked nothing and would have approved with no feed line.
  if (out.customerNumber === undefined) out.question = "Which customer?";
  // "pellets" with a known customer asks WHICH pellets, not the generic
  // question (Pass 92, §106): the order variant asked "Tare or full
  // weight?", the capture variant asked "Which feed?", and a tare
  // variant asked nothing at all and would have approved with no feed.
  // A missing customer still asks first — the candidates ride along.
  // With no pellet ambiguity on the list the generic question stands.
  else if (out.feedNumber === undefined && pelletsWord)
    out.question = pelletsQuestion(feeds) ?? "Which feed?";
  else if (out.feedNumber === undefined) out.question = "Which feed?";
  else if (out.action === undefined) out.question = "Tare or full weight?";

  return out;
}

/** Net math, per the terminology sheet: Net = Full Weight - Last Weight.
 *  Last Weight is the tare for the first barrel, then the last Full Weight. */
export function netWeight(fullWeightLb: number, lastWeightLb: number): number {
  return fullWeightLb - lastWeightLb;
}

/** Gate: full weight must be strictly above the last weight. */
export function validateFullWeight(fullLb: number, lastWeightLb: number): string | null {
  if (fullLb <= lastWeightLb) {
    return "That weight is not above the last weight - check the scale and try again";
  }
  return null;
}

/** Voice endpoint config. Empty = the Pi path is not set up (the
 *  MediaRecorder route below stays as the later Pi path, not the
 *  live one — the live talk path is startSpeechRecognition).
 *  Set NEXT_PUBLIC_VOICE_ENDPOINT to the Pi Whisper URL when it exists. */
export const VOICE_ENDPOINT =
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_VOICE_ENDPOINT) || "";

export function voiceServiceConnected(): boolean {
  return VOICE_ENDPOINT.length > 0;
}

/** Minimal Web Speech shapes. TS lib.dom carries no
 *  SpeechRecognition type, so these live here; the Like suffix keeps
 *  them from ever merging with a future lib.dom addition. */
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: { transcript: string };
}
interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}
interface SpeechRecognitionEventLike {
  results: SpeechRecognitionResultListLike;
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
  onresult: ((this: SpeechRecognitionLike, ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((this: SpeechRecognitionLike, ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface SpeechRecognitionConstructorLike {
  new (): SpeechRecognitionLike;
}
declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructorLike;
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
  }
}

/** Talk-to-text is available when this browser exposes Web Speech. */
export function speechSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** A recording in progress: the transcript promise plus a real stop.
 *  stop() ends the MediaRecorder at once (the 15s auto-stop is only the
 *  safety cap) so the mic does not keep running after the user taps Stop. */
export interface Recording {
  transcript: Promise<string>;
  stop: () => void;
}

/** One utterance through the device's own talk-to-text (§115), same
 *  {transcript, stop} shape as startRecording: continuous=false,
 *  interimResults=false, lang en-US, one utterance per tap (iOS
 *  ignores continuous mode). Errors map to one plain line each, and
 *  the caller falls back to typed entry. Tapping Stop with nothing
 *  said yet resolves "" (no error, just nothing) so the mic turns
 *  off cleanly instead of flashing a failure the clerk did not cause. */
export function startSpeechRecognition(onStatus: (s: string) => void): Recording {
  const Ctor =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : undefined;
  if (!Ctor) {
    return {
      transcript: Promise.reject(
        new Error("Talk is not available in this browser. Type the order instead.")
      ),
      stop: () => {},
    };
  }
  let rec: SpeechRecognitionLike | null = null;
  let stopped = false;
  let settled = false;
  let finalTranscript = "";
  let resolveFn: (text: string) => void = () => {};
  let rejectFn: (err: Error) => void = () => {};
  const transcript = new Promise<string>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      rec?.stop();
    } catch {
      /* stop on an ended recogniser throws in some browsers; onend still settles */
    }
  };
  try {
    rec = new Ctor();
  } catch {
    settled = true;
    rejectFn(new Error("Voice entry did not start. Type the order instead."));
    return { transcript, stop };
  }
  rec.continuous = false;
  rec.interimResults = false;
  rec.lang = "en-US";
  rec.onresult = (event) => {
    const last = event.results[event.results.length - 1];
    finalTranscript = last?.[0]?.transcript?.trim() ?? "";
  };
  rec.onerror = (event) => {
    // A stop tap can surface as an "aborted" error after onend's
    // work is done: the tap is not a failure, so it never rejects.
    if (settled || stopped) return;
    settled = true;
    const message =
      event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Microphone is blocked. Type the order instead."
        : event.error === "no-speech"
          ? "Didn't hear anything. Tap to try again, or type it."
          : event.error === "network"
            ? "Voice entry needs network. Type the order instead."
            : "Voice entry did not work. Type the order instead.";
    rejectFn(new Error(message));
  };
  rec.onend = () => {
    if (settled) return;
    settled = true;
    if (finalTranscript) resolveFn(finalTranscript);
    // Tapped Stop with nothing said yet: no error, just nothing.
    // The UI treats an empty transcript as no order, not a failure.
    else if (stopped) resolveFn("");
    // Ended on its own with nothing heard and no error: say so.
    else rejectFn(new Error("Didn't hear anything. Tap to try again, or type it."));
  };
  rec.onstart = () => onStatus("Listening… tap Stop when you are done.");
  try {
    rec.start();
  } catch {
    if (!settled) {
      settled = true;
      rejectFn(new Error("Voice entry did not start. Type the order instead."));
    }
  }
  return { transcript, stop };
}

export function startRecording(onStatus: (s: string) => void): Recording {
  if (!voiceServiceConnected()) {
    return {
      transcript: Promise.reject(
        new Error("Talk is not set up on this device. Type the order instead.")
      ),
      stop: () => {},
    };
  }
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return {
      transcript: Promise.reject(
        new Error("This device cannot record audio here. Type the order instead.")
      ),
      stop: () => {},
    };
  }
  let rec: MediaRecorder | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    if (rec && rec.state !== "inactive") rec.stop();
  };
  const transcript = (async (): Promise<string> => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((m) =>
      typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)
    );
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    const done = new Promise<Blob>((resolve) => {
      rec!.onstop = () => resolve(new Blob(chunks, { type: rec!.mimeType }));
    });
    rec.start();
    onStatus("Listening… tap Stop when you are done.");
    timer = setTimeout(() => stop(), 15000);
    if (stopped) rec.stop();
    const blob = await done;
    if (timer) clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    const fd = new FormData();
    fd.append("audio", blob, "order.webm");
    const res = await fetch(`${VOICE_ENDPOINT}/api/voice`, { method: "POST", body: fd });
    if (!res.ok) throw new Error("That recording did not send. Type the order instead.");
    const data = await res.json();
    return data.transcript as string;
  })();
  return { transcript, stop };
}

/** Record a short clip with MediaRecorder and POST it to the Pi Whisper
 *  endpoint. Returns the transcript, or throws with a plain-words message.
 *  Prefer startRecording() when the UI needs a Stop button. */
export async function recordAndTranscribe(
  onStatus: (s: string) => void
): Promise<string> {
  return startRecording(onStatus).transcript;
}

