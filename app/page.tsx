"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "../lib/store";
import TvBoard from "../components/TvBoard";
import FrontApp from "../components/FrontApp";
import PhoneRemote from "../components/PhoneRemote";

type Role = "tv" | "front" | "phone";

function RoleRouter() {
  const params = useSearchParams();
  const { settings, updateSettings } = useStore();
  const [role, setRole] = useState<Role | null>(null);
  // ?role= is an initial value (kiosk links, screenshots), not a lock:
  // apply it once on load, then follow the persisted Settings role so
  // switching roles in Settings actually takes effect.
  const urlRoleConsumed = useRef(false);

  useEffect(() => {
    const q = params.get("role");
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
    return (
      <main className="min-h-screen bg-[#FAF7F2] p-8">
        <p className="text-[#5A534C]">Loading the board…</p>
      </main>
    );
  }
  if (role === "tv") return <TvBoard />;
  if (role === "phone") return <PhoneRemote />;
  return <FrontApp />;
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#FAF7F2] p-8">
          <p className="text-[#5A534C]">Loading the board…</p>
        </main>
      }
    >
      <RoleRouter />
    </Suspense>
  );
}
