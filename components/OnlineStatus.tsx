// Shared Online/Offline dot + word, one source of truth for all three screens.
// Pass 56 (§71): the TV had this since Pass 45, but the front counter and
// the phone remote had NO offline indicator at all — an offline reload
// rendered the full board with no signal the tablet was offline, so a clerk
// could not tell the board was a cached copy. The dot + word now render in
// every header, same pattern on all three: green Online / red Offline,
// same tokens, same aria-label with seconds since the status changed.
// Props size it to the header it sits in (TV 20/22, front 14/16, phone 11/12);
// `now` is the screen's own ticking clock, so the aria-label seconds stay
// fresh without this component running its own interval.
// Pass 71 (§86, Westin 11:55 MST): the phone's dot and word sat 13px
// apart (gap-3) and read as two separate facts, not one status. `gap`
// closes it per header — phone passes 6, TV/front keep the 12 default.
"use client";

import { useEffect, useState } from "react";

export default function OnlineStatus({
  now,
  dotSize = 20,
  fontSize = 22,
  gap = 12,
}: {
  now: Date;
  dotSize?: number;
  fontSize?: number;
  gap?: number;
}) {
  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  const [lastStatusChange, setLastStatusChange] = useState(() => Date.now());

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      setLastStatusChange(Date.now());
    };
    const onOffline = () => {
      setOnline(false);
      setLastStatusChange(Date.now());
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const seconds = Math.max(0, Math.round((now.getTime() - lastStatusChange) / 1000));
  return (
    <div
      className="flex items-center"
      role="status"
      style={{ gap }}
      aria-label={
        online
          ? `Online, connection status last changed ${seconds} seconds ago`
          : `Offline, connection status last changed ${seconds} seconds ago`
      }
    >
      <span
        aria-hidden="true"
        className="inline-block rounded-full"
        style={{ width: dotSize, height: dotSize, backgroundColor: online ? "var(--color-success)" : "var(--color-danger)" }}
      />
      <span style={{ fontSize, color: "var(--color-ink-soft)" }}>{online ? "Online" : "Offline"}</span>
    </div>
  );
}
