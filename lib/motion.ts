// Motion system (§113, DESIGN.md): one easing family, one duration
// family, one library (Motion, `motion` package) for every animation in
// the app. Durations in seconds; they mirror the CSS tokens in
// app/globals.css (--duration-fast 150ms, --duration-base 300ms,
// --duration-slow 400ms) and DESIGN.md §1 (--motion-tap 150ms,
// --motion-enter 220ms, --motion-flash 300ms).
export const MOTION = {
  durations: {
    fast: 0.15,
    enter: 0.22,
    base: 0.25,
    slow: 0.35,
  },
} as const;

// The brand ease, everywhere: confident exponential ease-out.
export const EASE_BRAND: [number, number, number, number] = [0.22, 1, 0.36, 1];

// The sliding tab pill: a spring, not a tween, so the pill travels
// with weight and settles without overshoot.
export const pillSpring = { type: "spring", stiffness: 550, damping: 40, mass: 1 } as const;

// Section / tab content swap: a short fade-and-rise, never a wait.
export const fadeSlide = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.22, ease: EASE_BRAND },
} as const;

// Order cards entering / leaving a list.
export const cardEnter = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97 },
  transition: { duration: 0.2, ease: EASE_BRAND },
} as const;

// Weigh-in banner arrival on the front counter.
export const bannerEnter = {
  initial: { opacity: 0, y: -16, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.3, ease: EASE_BRAND },
} as const;
