// lib/chime.ts
// Synthesized two-note WebAudio chime (no audio files) with 12s / 30s reminder
// repeats. Every export is a safe no-op on the server, in jsdom, or before the
// first user gesture has unlocked the AudioContext.
// Drafted by Apinex free/glm-5.3; repeat timing corrected to absolute 12s
// and 30s after the first chime (the draft fired the second repeat 30s
// after the first repeat, i.e. 42s absolute).

type AudioCtor = new () => AudioContext;

// Delays between rings: first repeat 12s after the chime, second 18s
// after that, so the rings land at 12s and 30s absolute. Then silent.
const REPEAT_MS = [12_000, 18_000] as const;

let ctx: AudioContext | null = null;
let unlocked = false;
let pending: number[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let armedAt = 0;
let paused = false;
let listening = false;
// Generation counter: a repeat callback already queued when stopChime()
// runs would otherwise re-arm after the stop. Each callback captures the
// generation it was armed under and no-ops if it has since changed.
let generation = 0;
// Oscillators currently ringing, so stopChime() can silence a note that
// has already started (a 0.18s note cannot be un-rung by clearing timers).
const activeOsc = new Set<OscillatorNode>();

function getCtor(): AudioCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: AudioCtor;
    webkitAudioContext?: AudioCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Call from the first user gesture. Idempotent; also safe to call at mount. */
export function unlockChime(): void {
  const Ctor = getCtor();
  if (!Ctor) return;
  try {
    const c = ctx ?? new Ctor();
    ctx = c;
    if (c.state !== "running") void c.resume().catch(() => {});
    unlocked = true;
  } catch {
    ctx = null;
    unlocked = false;
  }
}

function tone(c: AudioContext, freq: number, at: number, dur: number): void {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, at);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.14, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(at);
  osc.stop(at + dur + 0.03);
  activeOsc.add(osc);
  osc.onended = () => activeOsc.delete(osc);
}

function playNotes(): void {
  const c = ctx;
  // Suspended (iOS interruption, autoplay policy): do not schedule tones
  // into a muted context where they are lost. A resume was requested by
  // unlockChime()/playChime; the next trigger will sound.
  if (!c || !unlocked || c.state !== "running") return;
  const t = c.currentTime + 0.02;
  tone(c, 880, t, 0.18); // A5
  tone(c, 1318.51, t + 0.16, 0.18); // E6
}

function onGesture(): void {
  stopChime();
}

function onVisibility(): void {
  if (pending.length === 0) return;
  if (document.visibilityState === "hidden") {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
      pending[0] = Math.max(0, (pending[0] ?? 0) - (Date.now() - armedAt));
    }
    paused = true;
    return;
  }
  if (!paused) return;
  paused = false;
  armNext();
}

function attach(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pointerdown", onGesture, true);
  window.addEventListener("keydown", onGesture, true);
  document.addEventListener("visibilitychange", onVisibility);
}

function detach(): void {
  if (!listening || typeof window === "undefined") return;
  listening = false;
  window.removeEventListener("pointerdown", onGesture, true);
  window.removeEventListener("keydown", onGesture, true);
  document.removeEventListener("visibilitychange", onVisibility);
}

function armNext(): void {
  if (paused || timer !== null || pending.length === 0) return;
  const g = generation;
  armedAt = Date.now();
  timer = setTimeout(() => {
    // Generation changed since arming (stopChime ran): this callback was
    // already queued and must not re-arm or play.
    if (g !== generation) return;
    onRepeat();
  }, Math.max(0, pending[0] ?? 0));
}

function onRepeat(): void {
  timer = null;
  pending.shift();
  try {
    playNotes();
  } catch {
    /* ignore audio failures */
  }
  if (pending.length === 0) {
    detach();
    return;
  }
  armNext();
}

/** Cancels pending repeats and removes the stop listeners. */
export function stopChime(): void {
  generation++;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  pending = [];
  paused = false;
  // Silence notes that have already started.
  activeOsc.forEach((osc) => {
    try {
      osc.stop();
    } catch {
      /* already stopped */
    }
  });
  activeOsc.clear();
  detach();
}

/** Test-only reset: drops the singleton AudioContext so each test can
 * stub its own. Never call this from app code. */
export function __resetChimeForTests(): void {
  stopChime();
  ctx = null;
  unlocked = false;
}

/** Plays the chime now and schedules repeats at 12s and 30s only. */
export function playChime(soundOn: boolean): void {
  // Toggling sound off mid-ring silences what is already ringing.
  if (!soundOn) {
    stopChime();
    return;
  }
  if (!unlocked || !ctx) return;
  // Context suspended since unlock (iOS interruption): ask for a resume;
  // playNotes skips scheduling into a muted context, the next trigger
  // will sound instead of this one being lost silently.
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  stopChime(); // singleton guard: StrictMode double-calls cannot stack chimes (also bumps the generation)
  try {
    playNotes();
  } catch {
    return;
  }
  pending = [...REPEAT_MS];
  attach();
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    paused = true;
    return;
  }
  armNext();
}
