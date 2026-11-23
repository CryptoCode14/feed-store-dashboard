'use client';

import { useEffect, useState } from "react";
import { Settings, Tv, Tablet, Smartphone, Clock, DollarSign, Mic, Info, Save } from "lucide-react";
import { useStore } from "../lib/store";
import { voiceServiceConnected } from "../lib/voice";

type RoleKey = "tv" | "front" | "phone";
type RoleLabel = "TV board" | "Front tablet" | "Phone remote";
type RoleIcon = typeof Tv | typeof Tablet | typeof Smartphone;

const ROLE_CONFIG: Record<RoleKey, { label: RoleLabel; Icon: RoleIcon }> = {
  tv: { label: "TV board", Icon: Tv },
  front: { label: "Front tablet", Icon: Tablet },
  phone: { label: "Phone remote", Icon: Smartphone },
};

export default function SettingsPanel() {
  const {
    settings,
    updateSettings,
    feeds,
    updateFeedPrice,
  } = useStore();
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSavedMessage(null), 2000);
    return () => clearTimeout(timer);
  }, [savedMessage]);

  const handleRoleChange = (key: string) => {
    const roleKey = key as RoleKey;
    if (roleKey in ROLE_CONFIG) {
      updateSettings({ role: roleKey });
      setSavedMessage(`Saved — this device is now the ${ROLE_CONFIG[roleKey].label}.`);
    }
  };

  const handleTimeChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    updateSettings({ tuesdayShowTime: event.target.value as typeof settings.tuesdayShowTime });
  };

  const handlePriceChange = (feedNumber: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseFloat(event.target.value);
    if (!isNaN(value)) {
      updateFeedPrice(feedNumber, value);
    }
  };

  const handleSoundToggle = () => {
    updateSettings({ soundOn: !settings.soundOn });
  };

  const connected = voiceServiceConnected();

  return (
    <>
      <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 24px" }}>Settings</h2>

      {/* 1. This device */}
      <div style={{ borderTop: "1px solid var(--color-line)", paddingTop: 24, paddingBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Settings className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>This device</h3>
        </div>
        <div className="seg" style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          {Object.entries(ROLE_CONFIG).map(([key, config]) => {
            const isActive = settings.role === key;
            return (
              <button
                key={key}
                className={`seg-btn ${isActive ? "active" : ""}`}
                style={{ flex: 1, minWidth: 0, height: 56, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                onClick={() => handleRoleChange(key)}
              >
                <config.Icon className={`w-5 h-5 ${isActive ? "text-white" : "text-ink-soft"}`} />
                <span className={`font-medium ${isActive ? "text-white" : "text-ink"}`}>{config.label}</span>
              </button>
            );
          })}
        </div>
        {savedMessage && (
          <p className="text-success" style={{ fontSize: 14, marginBottom: 8, display: "inline-flex", alignItems: "center", gap: 4 }}>
            {savedMessage} <Save className="w-4 h-4" />
          </p>
        )}
        <p style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>Tip: add ?role=tv to a kiosk link to lock the role.</p>
      </div>

      {/* 2. Tuesday deliveries */}
      <div style={{ borderTop: "1px solid var(--color-line)", paddingTop: 24, paddingBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Clock className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Tuesday deliveries</h3>
        </div>
        <label className="field-label">What time do Tuesday deliveries show on the board?</label>
        <select className="select"
          value={settings.tuesdayShowTime}
          onChange={handleTimeChange}
        >
          {["7:00 AM", "7:30 AM", "8:00 AM", "8:30 AM", "9:00 AM", "9:30 AM", "10:00 AM"].map((time) => (
            <option key={time} value={time}>{time}</option>
          ))}
        </select>
        <p style={{ marginTop: 8, fontSize: 13, color: "var(--color-ink-soft)" }}>Change it once here — every Tuesday delivery shows at the new time.</p>
      </div>

      {/* 3. Feed list and prices */}
      <div style={{ borderTop: "1px solid var(--color-line)", paddingTop: 24, paddingBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <DollarSign className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Feed list and prices</h3>
        </div>
        <p style={{ marginBottom: 16, fontSize: 14, fontWeight: 600, color: "var(--color-ink)" }}>No real price list exists yet. These prices are placeholders — change them here and they update everywhere.</p>
        <p style={{ marginBottom: 16, fontSize: 13, color: "var(--color-ink-soft)" }}>Any price you change here is used for every new order from now on.</p>
        <table style={{ width: "100%", textAlign: "left", borderCollapse: "collapse", marginBottom: 4 }}>
          <thead>
            <tr>
              <th className="font-label" style={{ paddingBottom: 8, fontSize: 12, fontWeight: 600, color: "var(--color-ink-soft)", textTransform: "uppercase" }}>Feed</th>
              <th className="font-label" style={{ paddingBottom: 8, fontSize: 12, fontWeight: 600, color: "var(--color-ink-soft)", textAlign: "right", textTransform: "uppercase" }}>Price per lb</th>
            </tr>
          </thead>
          <tbody>
            {feeds.map((feed) => (
              <tr key={feed.feedNumber} style={{ borderBottom: "1px solid var(--color-line)" }}>
                <td style={{ padding: 12, fontSize: 16, fontWeight: 600, color: "var(--color-ink)" }}>Feed {feed.feedNumber} · {feed.feedName}</td>
                <td style={{ padding: 12, textAlign: "right" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, justifyContent: "flex-end" }}>
                    <span style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>$</span>
                    <input className="input"
                      type="number"
                      step="0.01"
                      min="0"
                      style={{ width: 110, height: 48 }}
                      value={feed.pricePerLb.toFixed(2)}
                      onChange={(e) => handlePriceChange(feed.feedNumber, e)}
                    />
                    <span style={{ fontSize: 13, color: "var(--color-ink-soft)" }}> / lb</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label className="switch">
            <input type="checkbox" checked={settings.soundOn} onChange={handleSoundToggle} />
            <span className="switch-track"><span className="switch-knob" /></span>
          </label>
          <span style={{ fontSize: 14, color: "var(--color-ink)", marginLeft: 8 }}>New-order chime</span>
        </div>
      </div>

      {/* 4. Voice service */}
      <div style={{ borderTop: "1px solid var(--color-line)", paddingTop: 24, paddingBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Mic className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Voice service</h3>
        </div>
        <p style={{ fontSize: 14, color: connected ? "var(--color-success)" : "var(--color-ink)" }}>
          {connected ? "Voice service: connected" : "Voice service: not connected yet. The Pi Whisper endpoint is not set up — typed entry works today, voice starts when the Pi is plugged in."}
        </p>
      </div>

      {/* 5. About */}
      <div style={{ borderTop: "1px solid var(--color-line)", paddingTop: 24, paddingBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Info className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>About this app</h3>
        </div>
        <p style={{ fontSize: 14, color: "var(--color-ink)" }}>v2 · Next.js · mock data — Supabase is not connected yet</p>
        <p style={{ marginTop: 4, fontSize: 14, color: "var(--color-ink)" }}>The board keeps working if the internet drops: it shows the last board it loaded.</p>
      </div>
    </>
  );
}
