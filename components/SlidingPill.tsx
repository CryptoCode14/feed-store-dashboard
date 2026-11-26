'use client';

import { useCallback, useEffect, useState, type RefObject } from 'react';
import { motion } from 'motion/react';

import { pillSpring } from '../lib/motion';

// The sliding tab pill (§113, rewritten): ONE motion.span per tab set,
// rendered as the first child of the tab container (not inside a
// button) and positioned from the ACTIVE button's measured box
// (getBoundingClientRect relative to the container), animated with the
// pill spring on x / y / width / height.
//
// Why not layoutId: the first version used Motion's shared-element
// layoutId pill, and it travelled beautifully between tabs — but
// Motion's projection system also animates the pill to a new position
// whenever the page layout shifts for ANY reason. Proved by probe
// (§113): when a weigh-in banner lands above the front nav, the nav
// jumps down ~220px and the pill carries a -193px Y correction
// transform, lagging ~30px behind its own label for ~400ms while the
// label jumps instantly — a floating pill. layout={false} does NOT
// stop the correction for layoutId elements. A pill positioned
// relative to its container moves WITH the container on any layout
// shift (no projection, no lag) and still genuinely travels on tab
// switches, because only its x / y / width / height animate.
//
// Each button in the set carries data-pill-key={key}; the pill reads
// data-active-key={activeKey} so tests can assert the handoff without
// a layout engine (jsdom rects are all zero; the real geometry is
// proven by the Playwright mid-slide screenshots in shot.mjs).
export type PillBox = { x: number; y: number; width: number; height: number };

export function TabPill({
  containerRef,
  activeKey,
}: {
  containerRef: RefObject<HTMLElement | null>;
  activeKey: string;
}) {
  const [box, setBox] = useState<PillBox | null>(null);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const btn = container.querySelector(`[data-pill-key="${CSS.escape(activeKey)}"]`);
    if (!(btn instanceof HTMLElement)) return;
    const c = container.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const next: PillBox = {
      x: b.left - c.left,
      y: b.top - c.top,
      width: b.width,
      height: b.height,
    };
    setBox((prev) =>
      prev &&
      Math.abs(prev.x - next.x) < 0.5 &&
      Math.abs(prev.y - next.y) < 0.5 &&
      Math.abs(prev.width - next.width) < 0.5 &&
      Math.abs(prev.height - next.height) < 0.5
        ? prev
        : next
    );
  }, [activeKey, containerRef]);

  // Re-measure whenever the layout can change: the active tab, content
  // changes (a badge appearing changes a button's width), resize, font
  // load. The no-deps effect runs after every commit; setBox is a
  // no-op when the box is unchanged, so it settles in one pass.
  useEffect(() => {
    measure();
  });
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // ResizeObserver is guarded: jsdom (vitest) has none, and the
    // no-deps measure effect above already re-measures after every
    // commit, so tests lose nothing without it.
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(() => measure()).catch(() => {});
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, containerRef]);

  if (!box) return null;
  return (
    <motion.span
      aria-hidden="true"
      data-active-key={activeKey}
      // initial={false}: the pill appears at the active button on first
      // mount, it never slides in from (0, 0). Every later box change
      // (tab switch, resize) springs through pillSpring.
      initial={false}
      animate={{ x: box.x, y: box.y, width: box.width, height: box.height }}
      transition={pillSpring}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        borderRadius: 999,
        background: 'var(--color-maroon)',
        zIndex: 0,
        pointerEvents: 'none',
      }}
    />
  );
}
