'use client';

import { MotionConfig } from 'motion/react';

// One MotionConfig for the whole app (§113): reducedMotion="user"
// means every Motion animation follows the device's
// prefers-reduced-motion setting automatically — a user who asks for
// reduced motion gets instant state changes instead of travel, with
// no per-component branching. The CSS media query in globals.css
// covers the hand-rolled keyframes the same way. Test determinism
// (§113): animations are transform/opacity only and tests assert DOM
// presence, never visibility — except the banner stack, which is
// enter-only by design (see the FrontApp stack comment) because
// motion-dom captures the real requestAnimationFrame at import time
// and vitest's fake timers replace it after, so no Motion frame ever
// runs under test and an AnimatePresence exit would linger forever.
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
