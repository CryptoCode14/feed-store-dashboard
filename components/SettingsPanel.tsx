'use client';

import { useEffect, useState } from "react";
import { Settings, Tv, Tablet, Smartphone, Clock, DollarSign, Save } from "lucide-react";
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
    <section className="max-w-4xl mx-auto space-y-4 p-4" style={{ backgroundColor: "#FAF7F2", color: "#2B2622" }}>
      <h1 className="text-2xl font-bold ink">Settings</h1>

      {/* 1. This device */}
      <div className="bg-white border border-E3DCD6 rounded-8 p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Settings className="w-5 h-5 ink-soft" />
          <h2 className="font-semibold ink">This device</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(ROLE_CONFIG).map(([key, config]) => {
            const isActive = settings.role === key;
            return (
              <button
                key={key}
                onClick={() => handleRoleChange(key)}
                className={`flex items-center gap-2 min-w-[150px] h-[56px] rounded-6 px-4 text-base transition-colors ${isActive ? "bg-maroon text-white border maroon" : "bg-white text-ink border border-E3DCD6 hover:bg-F5F0EA"}`}
                style={{ borderColor: "#862835" }}
              >
                <config.Icon className={`w-5 h-5 ${isActive ? "text-white" : "text-ink-soft"}`} />
                <span className={`font-medium ${isActive ? "text-white" : "text-ink"}`}>{config.label}</span>
              </button>
            );
          })}
        </div>
        {savedMessage && (
          <p className="mt-2 text-sm text-2E7D32">{savedMessage} <Save className="inline w-3 h-3 align-middle" /></p>
        )}
        <p className="mt-3 text-xs text-ink-soft">Tip: add ?role=tv to a kiosk link to lock the role.</p>
      </div>

      {/* 2. Tuesday deliveries */}
      <div className="bg-white border border-E3DCD6 rounded-8 p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Clock className="w-5 h-5 ink-soft" />
          <h2 className="font-semibold ink">Tuesday deliveries</h2>
        </div>
        <label className="block text-sm font-medium mb-1">What time do Tuesday deliveries show on the board?</label>
        <select
          value={settings.tuesdayShowTime}
          onChange={handleTimeChange}
          className="w-full h-[48px] rounded-6 border border-E3DCD6 bg-white text-ink px-3 focus:ring-2 focus:ring-maroon outline-none"
        >
          {["7:00 AM", "7:30 AM", "8:00 AM", "8:30 AM", "9:00 AM", "9:30 AM", "10:00 AM"].map((time) => (
            <option key={time} value={time}>{time}</option>
          ))}
        </select>
        <p className="mt-2 text-xs text-ink-soft">Change it once here — every Tuesday delivery shows at the new time.</p>
      </div>

      {/* 3. Feed list and prices */}
      <div className="bg-white border border-E3DCD6 rounded-8 p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <DollarSign className="w-5 h-5 ink-soft" />
          <h2 className="font-semibold ink">Feed list and prices — placeholders</h2>
        </div>
        <p className="mb-4 font-medium text-ink">No real price list exists yet. These prices are placeholders — change them here and they update everywhere.</p>
        <table className="w-full text-left border-collapse mb-4">
          <thead>
            <tr className="border-b border-E3DCD6">
              <th className="pb-2 text-xs text-ink-soft font-normal">Feed</th>
              <th className="pb-2 text-xs text-ink-soft font-normal text-right">Price per lb</th>
            </tr>
          </thead>
          <tbody>
            {feeds.map((feed) => (
              <tr key={feed.feedNumber} className="border-b border-E3DCD6">
                <td className="py-3 text-sm text-ink">Feed {feed.feedNumber} · {feed.feedName}</td>
                <td className="py-3 text-sm">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={feed.pricePerLb.toFixed(2)}
                      onChange={(e) => handlePriceChange(feed.feedNumber, e)}
                      className="w-[100px] h-[48px] rounded-6 border border-E3DCD6 bg-white text-ink px-2 focus:ring-2 focus:ring-maroon outline-none"
                    />
                    <span className="text-xs text-ink-soft">${feed.pricePerLb.toFixed(2)} / lb</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-center gap-2">
          <button
            onClick={handleSoundToggle}
            className={`flex items-center gap-1.5 h-[48px] rounded-6 px-4 text-sm font-medium border transition-colors ${settings.soundOn ? "bg-maroon text-white border maroon" : "bg-white text-ink border border-E3DCD6 hover:bg-F5F0EA"}`}
            style={{ borderColor: "#862835" }}
          >
            {settings.soundOn ? "On" : "Off"}
          </button>
          <span className="text-sm text-ink">New-order chime</span>
        </div>
      </div>

      {/* 4. Voice service */}
      <div className="bg-white border border-E3DCD6 rounded-8 p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Settings className="w-5 h-5 ink-soft" />
          <h2 className="font-semibold ink">Voice service</h2>
        </div>
        <p className={`text-sm ${connected ? "text-2E7D32" : "text-ink"}`}>
          {connected ? "Voice service: connected" : "Voice service: not connected yet. The Pi Whisper endpoint is not set up — typed entry works today, voice starts when the Pi is plugged in."}
        </p>
      </div>

      {/* 5. About */}
      <div className="bg-white border border-E3DCD6 rounded-8 p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Settings className="w-5 h-5 ink-soft" />
          <h2 className="font-semibold ink">About this app</h2>
        </div>
        <p className="text-sm text-ink">v2 · Next.js · mock data — Supabase is not connected yet</p>
        <p className="mt-1 text-sm text-ink">The board keeps working if the internet drops: it shows the last board it loaded.</p>
      </div>
    </section>
  );
}