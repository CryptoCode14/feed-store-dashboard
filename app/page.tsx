"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "../lib/store";
import TvBoard from "../components/TvBoard";
import FrontApp from "../components/FrontApp";
import PhoneRemote from "../components/PhoneRemote";

type Role = "tv" | "front" | "phone";

// Pass 24 (§39): the loading state was a bare grey sentence at the
// top-left of an empty white screen, duplicated verbatim in the two
// fallbacks below. The first paint of the app carries the brand now:
// logo, store name, the same line — one component, both fallbacks.
function LoadingBoard() {
  return (
    <main className="min-h-screen bg-white flex flex-col items-center justify-center gap-4 p-8">
      <img src="/brand-logo.png" alt="West Slope Farm & Ranch" width={190} height={105} className="block h-auto" />
      <p className="text-[20px] font-display font-bold text-ink">West Slope Farm &amp; Ranch Delta</p>
      <p className="text-ink-soft">Loading the board…</p>
    </main>
  );
}

function RoleRouter() {
  const params = useSearchParams();
  const { settings, updateSettings } = useStore();
  const [role, setRole] = useState<Role | null>(null);
  // ?role= is an initial value (kiosk links, screenshots), not a lock:
  // apply it once on load, then follow the persisted Settings role so
  // switching roles in Settings actually takes effect.
  const urlRoleConsumed = useRef(false);

  useEffect(() => {
    // Pass 24 (§39): the match was case-sensitive, so ?role=TV silently
    // showed the front counter on the TV — the URL said TV, the screen
    // said FRONT COUNTER. Lowercase (and trim) before matching. An
    // invalid value still falls back to front, the safe default.
    const q = params.get("role")?.trim().toLowerCase();
    if ((q === "tv" || q === "front" || q === "phone") && !urlRoleConsumed.current) {
      urlRoleConsumed.current = true;
      setRole(q);
      updateSettings({ role: q });
    } else if (!urlRoleConsumed.current) {
      urlRoleConsumed.current = true;
      setRole(settings.role);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // Keep in sync when the role changes in Settings.
  useEffect(() => {
    if (role === null || !urlRoleConsumed.current) return;
    setRole(settings.role);
  }, [settings.role, role]);

  if (role === null) {
    return <LoadingBoard />;
  }
  if (role === "tv") return <TvBoard />;
  if (role === "phone") return <PhoneRemote />;
  return <FrontApp />;
}

export default function Home() {
  return (
    <Suspense fallback={<LoadingBoard />}>
      <RoleRouter />
    </Suspense>
  );
}
