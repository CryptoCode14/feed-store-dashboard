import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { speechSupported, startSpeechRecognition } from "./voice";

// Fake recogniser the test drives by hand: start() only records the
// call, the test fires result / error / end itself, exactly like the
// browser would. The results shape is an array of arrays so the
// production read (last result, first alternative, transcript) works.
let lastInstance: FakeRecognition | null = null;
class FakeRecognition {
  continuous = false;
  interimResults = false;
  lang = "";
  onstart: ((ev: Event) => void) | null = null;
  onresult: ((ev: { results: Array<Array<{ transcript: string }>> }) => void) | null = null;
  onerror: ((ev: { error: string }) => void) | null = null;
  onend: ((ev: Event) => void) | null = null;
  started = false;
  stopped = false;
  constructor() {
    lastInstance = this;
  }
  start() {
    this.started = true;
    this.onstart?.(new Event("start"));
  }
  stop() {
    this.stopped = true;
    this.onend?.(new Event("end"));
  }
  abort() {}
  emitResult(text: string) {
    this.onresult?.({ results: [[{ transcript: text }]] });
  }
  emitError(error: string) {
    this.onerror?.({ error });
  }
  emitEnd() {
    this.onend?.(new Event("end"));
  }
}

const install = () => {
  (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRecognition;
};
const uninstall = () => {
  delete (window as unknown as Record<string, unknown>).SpeechRecognition;
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
};

beforeEach(() => {
  lastInstance = null;
  uninstall();
});

afterEach(() => {
  uninstall();
});

describe("§115: speechSupported", () => {
  it("is false with no Web Speech on the window (jsdom)", () => {
    expect(speechSupported()).toBe(false);
  });

  it("is true when SpeechRecognition exists", () => {
    install();
    expect(speechSupported()).toBe(true);
  });

  it("is true on the webkit prefix alone", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    expect(speechSupported()).toBe(true);
  });
});

describe("§115: startSpeechRecognition", () => {
  it("rejects plainly when talk is not available in this browser", async () => {
    const rec = startSpeechRecognition(() => {});
    await expect(rec.transcript).rejects.toThrow("Talk is not available in this browser. Type the order instead.");
  });

  it("starts one utterance: continuous off, interim off, en-US", () => {
    install();
    const rec = startSpeechRecognition(() => {});
    expect(lastInstance).not.toBeNull();
    expect(lastInstance!.started).toBe(true);
    expect(lastInstance!.continuous).toBe(false);
    expect(lastInstance!.interimResults).toBe(false);
    expect(lastInstance!.lang).toBe("en-US");
    // Settle the promise so the test run has no dangling rejection.
    rec.stop();
  });

  it("resolves the transcript when the utterance ends", async () => {
    install();
    const rec = startSpeechRecognition(() => {});
    lastInstance!.emitResult("customer 16 feed 7");
    lastInstance!.emitEnd();
    await expect(rec.transcript).resolves.toBe("customer 16 feed 7");
  });

  it("stop with nothing said resolves empty, not an error", async () => {
    install();
    const rec = startSpeechRecognition(() => {});
    rec.stop();
    expect(lastInstance!.stopped).toBe(true);
    await expect(rec.transcript).resolves.toBe("");
  });

  it("mic denied maps to the blocked message", async () => {
    install();
    const rec = startSpeechRecognition(() => {});
    lastInstance!.emitError("not-allowed");
    await expect(rec.transcript).rejects.toThrow("Microphone is blocked. Type the order instead.");
  });

  it("no speech heard maps to the try-again message", async () => {
    install();
    const rec = startSpeechRecognition(() => {});
    lastInstance!.emitError("no-speech");
    await expect(rec.transcript).rejects.toThrow("Didn't hear anything. Tap to try again, or type it.");
  });

  it("a network error maps to the network message", async () => {
    install();
    const rec = startSpeechRecognition(() => {});
    lastInstance!.emitError("network");
    await expect(rec.transcript).rejects.toThrow("Voice entry needs network. Type the order instead.");
  });

  it("an end with no result and no error is the try-again message", async () => {
    install();
    const rec = startSpeechRecognition(() => {});
    lastInstance!.emitEnd();
    await expect(rec.transcript).rejects.toThrow("Didn't hear anything. Tap to try again, or type it.");
  });
});
