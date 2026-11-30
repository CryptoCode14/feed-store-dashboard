"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Save } from "lucide-react";
import { useStore } from "../lib/store";
import { isBackendConfigured } from "../lib/backend";
import TvBoard from "../components/TvBoard";
import FrontApp from "../components/FrontApp";
import PhoneRemote from "../components/PhoneRemote";
import SignInScreen from "../components/SignInScreen";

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
  const { settings, updateSettings, roleNotice, setRoleNotice, authStatus, signIn } = useStore();
  const [role, setRole] = useState<Role | null>(null);
  // Pass 27 (§42): the role-switch notice clears itself after 2s.
  // The timer lives here, at app level — a setTimeout inside the
  // Settings panel would die with the panel on the switch, rebuilding
  // the dead message one level up (GLM 5.3). setRoleNotice is a stable
  // useCallback, so the effect only re-runs when the notice changes.
  useEffect(() => {
    if (!roleNotice) return;
    const t = setTimeout(() => setRoleNotice(null), 2000);
    return () => clearTimeout(t);
  }, [roleNotice, setRoleNotice]);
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
  // Shared store login (§116.14): when a backend is configured and
  // there is no session, the sign-in screen replaces the board on
  // every view (TV, front, phone) — the board must never be
  // world-writable. While the first session check is still running,
  // the loading board holds so a signed-in device never flashes the
  // sign-in screen. With NO backend configured there is never a
  // sign-in screen: local-only exactly as before.
  if (isBackendConfigured() && authStatus !== "signed-in") {
    if (authStatus === "unknown") return <LoadingBoard />;
    return <SignInScreen onSignIn={signIn} />;
  }
  // Pass 27 (§42): the role-switch notice is a toast over whichever
  // screen the device just became. It used to live in SettingsPanel,
  // where it could never paint — the switch unmounts the panel in the
  // same commit. Same box as the old in-panel message (white, 2px
  // line, success green, Save icon), plus a shadow so it reads as a
  // floating toast over the board instead of a panel row.
  const screen = role === "tv" ? <TvBoard /> : role === "phone" ? <PhoneRemote /> : <FrontApp />;
  return (
    <>
      {screen}
      {roleNotice && (
        <div aria-live="polite" role="status" style={{ position: "fixed", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 100, maxWidth: "calc(100vw - 24px)" }}>
          <div
            style={{
              padding: "12px 16px",
              background: "var(--color-white)",
              border: "2px solid var(--color-line)",
              borderRadius: 8,
              color: "var(--color-success)",
              fontSize: 15,
              display: "flex",
              alignItems: "center",
              gap: 6,
              boxShadow: "0 4px 16px rgba(26, 23, 20, 0.18)",
              // One line, not a stack: a fixed box anchored at left: 50%
              // shrink-to-fits against the remaining half-viewport, so
              // the sentence wrapped mid-phrase over the phone header
              // ("Saved — this device / is now the Phone / remote.").
              // nowrap keeps it one line; the translateX(-50%) centers
              // the whole line, and the outer max-width is the guard
              // for a viewport narrower than the sentence.
              whiteSpace: "nowrap",
            }}
          >
            {roleNotice} <Save className="w-4 h-4" />
          </div>
        </div>
      )}
    </>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<LoadingBoard />}>
      <RoleRouter />
    </Suspense>
  );
}
