import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { playChime, stopChime, unlockChime, __resetChimeForTests } from "./chime";

describe("chime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetChimeForTests();
  });

  afterEach(() => {
    stopChime();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("never plays when sound is off", () => {
    const createOscillator = vi.fn();
    class MockAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = createOscillator;
      createGain = vi.fn();
    }
    vi.stubGlobal("AudioContext", MockAudioContext);
    unlockChime();
    playChime(false);
    expect(createOscillator).not.toHaveBeenCalled();
  });

  it("is a safe no-op without AudioContext and never throws", () => {
    expect(() => {
      unlockChime();
      playChime(true);
      playChime(false);
      stopChime();
    }).not.toThrow();
  });

  it("plays two notes through a mocked AudioContext when unlocked", () => {
    const osc = {
      type: "",
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    const gain = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    };
    // A class, not a vi.fn stub: unlockChime constructs it with `new`,
    // exactly like the real AudioContext.
    const createOscillator = vi.fn(() => osc);
    const createGain = vi.fn(() => gain);
    class MockAudioContext {
      state = "running";
      currentTime = 10;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = createOscillator;
      createGain = createGain;
    }
    vi.stubGlobal("AudioContext", MockAudioContext);

    unlockChime();
    playChime(true);
    // Two notes: 880Hz then 1318.51Hz.
    expect(createOscillator).toHaveBeenCalledTimes(2);
    expect(osc.start).toHaveBeenCalledTimes(2);

    // Repeats are scheduled, not played immediately.
    expect(createOscillator).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(12_000);
    expect(createOscillator).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(18_000);
    expect(createOscillator).toHaveBeenCalledTimes(6);
    // Then silent: no more repeats.
    vi.advanceTimersByTime(60_000);
    expect(createOscillator).toHaveBeenCalledTimes(6);
  });

  it("stops ringing and never repeats again after stopChime", () => {
    // Regression: a repeat callback already queued when stopChime ran
    // could re-arm and play one more note after the stop.
    // Fresh oscillator per note (like the real AudioContext); a shared
    // mock would collapse the active-oscillator set to one entry.
    const oscs: { stop: ReturnType<typeof vi.fn> }[] = [];
    const makeOsc = () => {
      const o = {
        type: "",
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscs.push(o);
      return o;
    };
    const gain = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    };
    const createOscillator = vi.fn(makeOsc);
    const createGain = vi.fn(() => gain);
    class MockAudioContext {
      state = "running";
      currentTime = 10;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = createOscillator;
      createGain = createGain;
    }
    vi.stubGlobal("AudioContext", MockAudioContext);

    unlockChime();
    playChime(true);
    expect(createOscillator).toHaveBeenCalledTimes(2);
    // Each note schedules its own stop at creation; stopChime adds one
    // more stop per still-ringing oscillator.
    expect(oscs[0].stop).toHaveBeenCalledTimes(1);
    expect(oscs[1].stop).toHaveBeenCalledTimes(1);
    stopChime();
    expect(oscs[0].stop).toHaveBeenCalledTimes(2);
    expect(oscs[1].stop).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(createOscillator).toHaveBeenCalledTimes(2);
  });

  it("a second playChime resets the chain: no ring at the old 30s, rings at 12s/30s from the new arrival", () => {
    // Pass 36: the 30s arm is the same pending queue as the 12s arm, so a
    // new arrival must cancel the old second repeat, not let it fire
    // alongside the new chain. Timeline: chime at 0, 12s repeat at 12s,
    // second chime at 20s, repeats at 32s and 50s, then silent.
    const oscs: { stop: ReturnType<typeof vi.fn> }[] = [];
    const makeOsc = () => {
      const o = {
        type: "",
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscs.push(o);
      return o;
    };
    const gain = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    };
    const createOscillator = vi.fn(makeOsc);
    const createGain = vi.fn(() => gain);
    class MockAudioContext {
      state = "running";
      currentTime = 10;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = createOscillator;
      createGain = createGain;
    }
    vi.stubGlobal("AudioContext", MockAudioContext);

    unlockChime();
    playChime(true);
    expect(createOscillator).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(20_000); // 12s repeat fires at 12s
    expect(createOscillator).toHaveBeenCalledTimes(4);
    playChime(true); // second arrival at 20s: resets the chain
    expect(createOscillator).toHaveBeenCalledTimes(6);
    vi.advanceTimersByTime(10_000); // 30s absolute: the OLD second repeat must not fire
    expect(createOscillator).toHaveBeenCalledTimes(6);
    vi.advanceTimersByTime(2_000); // 32s absolute: new 12s repeat
    expect(createOscillator).toHaveBeenCalledTimes(8);
    vi.advanceTimersByTime(18_000); // 50s absolute: new 30s repeat
    expect(createOscillator).toHaveBeenCalledTimes(10);
    vi.advanceTimersByTime(60_000); // then silent
    expect(createOscillator).toHaveBeenCalledTimes(10);
  });

  it("stopChime after the 12s repeat silences the 30s repeat", () => {
    // Pass 36: dismissing (or any gesture) between the repeats must kill
    // the second arm, not just the first. The existing stop test stops
    // before any repeat; this one stops between them.
    const createOscillator = vi.fn(() => ({
      type: "",
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }));
    const gain = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    };
    const createGain = vi.fn(() => gain);
    class MockAudioContext {
      state = "running";
      currentTime = 10;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = createOscillator;
      createGain = createGain;
    }
    vi.stubGlobal("AudioContext", MockAudioContext);

    unlockChime();
    playChime(true);
    vi.advanceTimersByTime(12_000); // first repeat fires
    expect(createOscillator).toHaveBeenCalledTimes(4);
    stopChime(); // dismiss between the repeats
    vi.advanceTimersByTime(60_000); // past the 30s arm and beyond
    expect(createOscillator).toHaveBeenCalledTimes(4);
  });

  it("does not schedule notes into a suspended context", () => {
    const createOscillator = vi.fn();
    class MockAudioContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = createOscillator;
      createGain = vi.fn();
    }
    vi.stubGlobal("AudioContext", MockAudioContext);
    unlockChime();
    playChime(true);
    expect(createOscillator).not.toHaveBeenCalled();
  });

});
