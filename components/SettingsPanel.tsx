'use client';

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Settings, Tv, Tablet, Smartphone, Clock, DollarSign, Mic, Info, Bell } from "lucide-react";
import { useStore } from "../lib/store";
import { TabPill } from "./SlidingPill";
import { speechSupported } from "../lib/voice";
import { isBackendConfigured } from "../lib/backend";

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
    addFeed,
    renameFeed,
    removeFeed,
    loadTestOrders,
    clearTestOrders,
    authStatus,
    authEmail,
    signOut,
    // The role-switch notice lives in the store, not here: switching
    // the role unmounts this panel in the same commit, so a local
    // saved message could never paint (Pass 27, §42). The role router
    // renders it as a toast on the screen the device becomes.
    setRoleNotice,
  } = useStore();
  // Role change is two-tap: switching a kiosk's role by accident is
  // disruptive, so the first tap arms the button and the second confirms.
  const [confirmRole, setConfirmRole] = useState<RoleKey | null>(null);
  // §113: the sliding role pill is positioned from the active button's
  // measured box relative to this row (see SlidingPill.tsx).
  const roleNavRef = useRef<HTMLDivElement>(null);
  // An armed role change expires after 10s: a stale arm must never
  // switch the role on a tap minutes later.
  useEffect(() => {
    if (!confirmRole) return;
    const t = setTimeout(() => setConfirmRole(null), 10000);
    return () => clearTimeout(t);
  }, [confirmRole]);
  // Price validation: a negative price is never stored. The draft stays
  // so the clerk can fix it, and the row shows why it did not save.
  const [priceError, setPriceError] = useState<number | null>(null);
  // Add-a-feed draft (the list starts empty — the store fills it in
  // here). Same half-typed rules as the price cells: nothing commits
  // until the row is finished and valid.
  const [newFeedNumber, setNewFeedNumber] = useState("");
  const [newFeedName, setNewFeedName] = useState("");
  const [newFeedPrice, setNewFeedPrice] = useState("");
  const [addFeedError, setAddFeedError] = useState<string | null>(null);
  // Rename: which feed is being renamed inline, and the draft name.
  const [renamingFeed, setRenamingFeed] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  // Sign-out is two-tap, like the role switch and remove: signing a
  // kiosk out by accident drops it off the live board until someone
  // signs in again. An armed sign-out expires after 10s.
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  useEffect(() => {
    if (!confirmSignOut) return;
    const t = setTimeout(() => setConfirmSignOut(false), 10000);
    return () => clearTimeout(t);
  }, [confirmSignOut]);
  // Remove is two-tap, like the role switch: the first tap arms the
  // button, the second confirms. An armed remove expires after 10s.
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  useEffect(() => {
    if (confirmRemove === null) return;
    const t = setTimeout(() => setConfirmRemove(null), 10000);
    return () => clearTimeout(t);
  }, [confirmRemove]);
  // Bulk import: one feed per line, "number,name,price".
  const [importText, setImportText] = useState("");
  const [importResult, setImportResult] = useState<string | null>(null);
  // Test mode (§114): the confirmation from the last load or clear.
  // Local state, not the store: unlike the role notice this panel
  // stays mounted when the buttons are tapped, so a local message
  // paints fine here.
  const [testMessage, setTestMessage] = useState<string | null>(null);

  const saveRename = (feedNumber: number) => {
    const name = renameDraft.trim();
    if (!name) {
      setRenameError("Enter a feed name.");
      return;
    }
    setRenameError(null);
    renameFeed(feedNumber, name);
    setRenamingFeed(null);
    setRenameDraft("");
  };

  const handleRemove = (feedNumber: number) => {
    if (confirmRemove !== feedNumber) {
      setConfirmRemove(feedNumber);
      setRemoveError(null);
      return;
    }
    setConfirmRemove(null);
    // removeFeed returns the blocking reason, or null on success.
    // A feed on an open order cannot go: the order would point at a
    // feed that no longer exists. Done orders and sales are fine —
    // they freeze their own names and prices.
    const reason = removeFeed(feedNumber);
    setRemoveError(reason);
  };

  const handleImport = () => {
    // One feed per line: "number,name,price", comma or semicolon
    // separated. Validated per line; a bad line never blocks the good
    // ones. An existing number is SKIPPED, never re-priced or
    // renamed — the list entry is the store's own record, and a bulk
    // paste must not silently overwrite it.
    const seen = new Set(feeds.map((f) => f.feedNumber));
    let added = 0;
    const skipped: string[] = [];
    for (const rawLine of importText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const parts = line.split(/[,;]/).map((p) => p.trim());
      if (parts.length !== 3) {
        skipped.push(`"${line}": needs number, name, price.`);
        continue;
      }
      const num = parseInt(parts[0], 10);
      if (Number.isNaN(num) || num <= 0 || String(num) !== parts[0]) {
        skipped.push(`"${line}": feed number must be a whole number over 0.`);
        continue;
      }
      if (seen.has(num)) {
        skipped.push(`Feed ${num}: already on the list, skipped.`);
        continue;
      }
      if (!parts[1]) {
        skipped.push(`"${line}": feed name is empty.`);
        continue;
      }
      const price = parseFloat(parts[2]);
      if (Number.isNaN(price) || price <= 0) {
        skipped.push(`"${line}": price must be over $0.00 per lb.`);
        continue;
      }
      addFeed({ feedNumber: num, feedName: parts[1], pricePerLb: price });
      seen.add(num);
      added++;
    }
    setImportResult(
      `Imported ${added} feed${added === 1 ? "" : "s"}.` +
        (skipped.length > 0 ? ` Skipped ${skipped.length}: ${skipped.join(" ")}` : "")
    );
    if (added > 0) setImportText("");
  };

  const handleAddFeed = () => {
    const num = parseInt(newFeedNumber, 10);
    if (newFeedNumber.trim() === "" || Number.isNaN(num) || num <= 0 || String(num) !== newFeedNumber.trim()) {
      setAddFeedError("Enter a whole feed number over 0.");
      return;
    }
    if (feeds.some((f) => f.feedNumber === num)) {
      setAddFeedError(`Feed ${num} is already on the list.`);
      return;
    }
    const name = newFeedName.trim();
    if (!name) {
      setAddFeedError("Enter a feed name.");
      return;
    }
    const price = parseFloat(newFeedPrice);
    if (newFeedPrice.trim() === "" || Number.isNaN(price) || price <= 0) {
      setAddFeedError("Enter a price over $0.00 per lb.");
      return;
    }
    setAddFeedError(null);
    addFeed({ feedNumber: num, feedName: name, pricePerLb: price });
    setNewFeedNumber("");
    setNewFeedName("");
    setNewFeedPrice("");
  };
  // Draft price strings, keyed by feed: typing "0." must not get clobbered
  // back to "0.00" mid-keystroke by the stored price. The draft is what
  // the input shows; the stored price commits on blur (Pass 37, §52 —
  // never while typing, see handlePriceChange), and the draft
  // normalizes back on blur.
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});

  const priceDraft = (feedNumber: number, pricePerLb: number) =>
    priceDrafts[feedNumber] ?? pricePerLb.toFixed(2);

  const handleRoleChange = (key: string) => {
    const roleKey = key as RoleKey;
    if (!(roleKey in ROLE_CONFIG)) return;
    if (confirmRole !== roleKey) {
      setConfirmRole(roleKey);
      return;
    }
    setConfirmRole(null);
    updateSettings({ role: roleKey });
    setRoleNotice(`Saved — this device is now the ${ROLE_CONFIG[roleKey].label}.`);
  };

  const handleTimeChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    updateSettings({ tuesdayShowTime: event.target.value as typeof settings.tuesdayShowTime });
  };

  // Commit a finished draft. The guards are Pass 34's (§49), unchanged:
  // empty / half-typed leaves the stored price alone with no error, a
  // negative never stores and explains why, and a trailing dot or a
  // bare zero is half-typed, not a price.
  const commitPrice = (feedNumber: number, raw: string) => {
    const value = parseFloat(raw);
    if (raw === "" || isNaN(value)) {
      // Empty / half-typed: leave the stored price alone, no error.
      setPriceError((prev) => (prev === feedNumber ? null : prev));
      return;
    }
    if (value < 0) {
      // A negative price must never reach the ring-up math.
      setPriceError(feedNumber);
      return;
    }
    if (value === 0 || raw.endsWith(".")) {
      // Pass 34 (§49): "0." is half-typed, not a price. parseFloat
      // reads it as 0, so before this guard the keystroke that starts
      // "0.45" committed $0.00 — the stored price was gone, the input
      // snapped back to 0.00 on blur, and the feed rang up free until
      // someone noticed. A $0 price is never a real price (feed is
      // never free), so 0 is half-typed like empty: leave the stored
      // price alone, no error. Same for a trailing dot ("1." while
      // aiming for "1.25"): the number is not finished yet. A
      // deliberate $0.00 cannot be stored — that is the trade, and
      // there is no feed that sells for free.
      setPriceError((prev) => (prev === feedNumber ? null : prev));
      return;
    }
    setPriceError((prev) => (prev === feedNumber ? null : prev));
    updateFeedPrice(feedNumber, value);
  };

  const handlePriceChange = (feedNumber: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    setPriceDrafts((prev) => ({ ...prev, [feedNumber]: raw }));
    // Pass 37 (§52): the draft is validated live — a negative shows the
    // error at once — but NOTHING commits while typing. Commit-on-change
    // could not tell "1" (a finished $1.00) from "1" (the first
    // keystroke of "1.25"): typing "1." committed $1.00 the moment the
    // "1" landed, so an abandoned "1." edit silently re-priced the feed
    // to $1.00/lb, and the live-price weigh surfaces re-priced every
    // open weigh-in with it (the banner read a much higher total in
    // the Pass 37 probe). The price commits on blur — or Enter, which blurs — when
    // the value is finished or abandoned, and the guards in commitPrice
    // leave the stored price alone for a half-typed draft.
    const value = parseFloat(raw);
    if (raw !== "" && !isNaN(value) && value < 0) {
      setPriceError(feedNumber);
    } else {
      setPriceError((prev) => (prev === feedNumber ? null : prev));
    }
  };

  const handlePriceBlur = (feedNumber: number) => {
    // Commit the finished draft first, then clear it. Pass 34 (§49):
    // the error clears with the draft. Before that, typing -1 then
    // blurring left the input showing the stored price (0.28) with the
    // red "cannot be below $0.00" still sitting under it — a stale
    // error on a valid field. Once the draft is gone the error has
    // nothing to explain anymore. A half-typed draft commits nothing
    // (commitPrice guards it) and the input snaps back to the stored
    // price when the draft clears.
    commitPrice(feedNumber, priceDrafts[feedNumber] ?? "");
    setPriceError((prev) => (prev === feedNumber ? null : prev));
    setPriceDrafts((prev) => {
      const next = { ...prev };
      delete next[feedNumber];
      return next;
    });
  };

  const handlePriceKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter finishes the edit: blur, and the blur commits.
    if (event.key === "Enter") {
      (event.target as HTMLInputElement).blur();
    }
  };

  const handleSoundToggle = () => {
    updateSettings({ soundOn: !settings.soundOn });
  };

  // §115: talk-to-text runs on this device when the browser exposes
  // Web Speech. The strip names the state, never a connection.
  const voiceOnDevice = speechSupported();

  return (
    <>
      <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 4px" }}>Settings</h2>
      <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>
        How this device behaves. Changes save right away.
      </p>

      {/* Summary strip: the current setup at a glance, no digging. */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          background: "var(--color-paper)",
          border: "2px solid var(--color-line)",
          borderRadius: 8,
          padding: 12,
          marginBottom: 16,
        }}
      >
        <span className="tag" style={{ background: "var(--color-white)", border: "1px solid var(--color-line)", color: "var(--color-ink)" }}>
          {ROLE_CONFIG[settings.role].label}
        </span>
        <span className="tag" style={{ background: "var(--color-white)", border: "1px solid var(--color-line)", color: "var(--color-ink)" }}>
          Chime {settings.soundOn ? "on" : "off"}
        </span>
        <span className="tag" style={{ background: "var(--color-white)", border: "1px solid var(--color-line)", color: "var(--color-ink)" }}>
          Tuesday {settings.tuesdayShowTime}
        </span>
        <span className={voiceOnDevice ? "tag tag-success" : "tag tag-waiting"}>
          Voice {voiceOnDevice ? "on this device" : "typing only"}
        </span>
      </div>

      {/* 1. This device */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Settings className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>This device</h3>
        </div>
        <div ref={roleNavRef} className="seg" style={{ display: "flex", gap: 8, marginBottom: 12, position: "relative" }}>
          {/* §113: the same travelling pill as the front and phone navs,
              positioned from the active button's measured box (see
              SlidingPill.tsx). Icon and label fade their color over
              the same beat the pill travels, so neither is ever
              white-on-bone mid-slide. */}
          <TabPill containerRef={roleNavRef} activeKey={settings.role} />
          {Object.entries(ROLE_CONFIG).map(([key, config]) => {
            const isActive = settings.role === key;
            const armed = confirmRole === key;
            return (
              <button
                key={key}
                data-pill-key={key}
                className={`seg-btn ${isActive ? "active" : ""}`}
                style={{ flex: 1, minWidth: 0, height: 56, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                onClick={() => handleRoleChange(key)}
              >
                <config.Icon className={`w-5 h-5 ${isActive ? "text-white" : "text-ink-soft"}`} style={{ transition: "color 200ms ease-out" }} />
                <span className={`font-medium ${isActive ? "text-white" : "text-ink"}`} style={{ transition: "color 200ms ease-out" }}>
                  {/* Pass 69 (§84): the confirm label shows on the
                      armed role even when it is the ACTIVE one. Before,
                      `armed && !isActive` meant tapping the already-
                      active role armed silently — the button kept its
                      label and the only clue was the helper line below.
                      A second tap confirms (a no-op role change plus
                      the saved notice), so showing the label is safe.
                      Pass 70 (§85): the label was "Tap again to
                      confirm" — at 390px it wrapped to 4 lines in
                      the fixed 56px button and clipped to "again /
                      to" (the outer words fell outside the pill,
                      white on white). "Tap again" fits everywhere —
                      one line at 1180/1920, two at most at 390 —
                      and the armed helper line below already says
                      the rest. */}
                  {armed ? "Tap again" : config.label}
                </span>
              </button>
            );
          })}
        </div>
        <p style={{ fontSize: 13, color: "var(--color-ink-soft)", margin: 0 }}>
          {confirmRole
            ? "Tap the same role again to switch this device. Tap another tab to leave it as is."
            : "Tip: add ?role=tv to a kiosk link to lock the role."}
        </p>
      </div>

      {/* 2. Tuesday deliveries */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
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
        <p style={{ marginTop: 8, fontSize: 13, color: "var(--color-ink-soft)" }}>Change it once here, every Tuesday delivery shows at the new time.</p>
      </div>

      {/* 3. Feed list and prices */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <DollarSign className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Feed list and prices</h3>
        </div>
        {feeds.length === 0 ? (
          <p style={{ marginBottom: 16, fontSize: 14, fontWeight: 600, color: "var(--color-ink)" }}>No feeds in the list yet. Add the store's feeds below, with each feed's number, name, and price per pound.</p>
        ) : (
          <p style={{ marginBottom: 16, fontSize: 13, color: "var(--color-ink-soft)" }}>Any price you change here is used for every new order from now on.</p>
        )}
        {feeds.length > 0 && (
        <table style={{ width: "100%", textAlign: "left", borderCollapse: "collapse", marginBottom: 4, background: "var(--color-white)", borderRadius: 8 }}>
          <thead>
            <tr>
              <th className="font-label" style={{ padding: "12px", fontSize: 12, fontWeight: 600, color: "var(--color-ink-soft)", textTransform: "uppercase" }}>Feed</th>
              <th className="font-label" style={{ padding: "12px", fontSize: 12, fontWeight: 600, color: "var(--color-ink-soft)", textAlign: "right", textTransform: "uppercase" }}>Price per lb</th>
              <th className="font-label" style={{ padding: "12px", fontSize: 12, fontWeight: 600, color: "var(--color-ink-soft)", textAlign: "right", textTransform: "uppercase" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {/* §113: rows fade in and out (opacity only — a transform on
                a table row breaks border-collapse rendering).
                initial={false}: opening Settings never replays the
                list; only a feed that is added or removed animates. */}
            <AnimatePresence initial={false}>
            {feeds.map((feed) => (
              <motion.tr key={feed.feedNumber} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} style={{ borderTop: "1px solid var(--color-line)" }}>
                <td style={{ padding: 12, fontSize: 16, fontWeight: 600, color: "var(--color-ink)" }}>
                  {renamingFeed === feed.feedNumber ? (
                    <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ whiteSpace: "nowrap" }}>Feed {feed.feedNumber} ·</span>
                      <input className="input"
                        aria-label={`New name for Feed ${feed.feedNumber}`}
                        style={{ width: 170, height: 40 }}
                        value={renameDraft}
                        onChange={(e) => { setRenameDraft(e.target.value); setRenameError(null); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveRename(feed.feedNumber);
                          if (e.key === "Escape") { setRenamingFeed(null); setRenameDraft(""); setRenameError(null); }
                        }}
                      />
                      <button className="btn btn-secondary" type="button" style={{ height: 40 }} onClick={() => saveRename(feed.feedNumber)}>
                        Save
                      </button>
                      <button className="btn btn-ghost" type="button" style={{ height: 40 }} onClick={() => { setRenamingFeed(null); setRenameDraft(""); setRenameError(null); }}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <>Feed {feed.feedNumber} · {feed.feedName}</>
                  )}
                  {renameError && renamingFeed === feed.feedNumber && (
                    <div style={{ fontSize: 13, color: "var(--color-danger)", marginTop: 4, fontWeight: 400 }}>
                      {renameError}
                    </div>
                  )}
                </td>
                <td style={{ padding: 12, textAlign: "right" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, justifyContent: "flex-end" }}>
                    <span style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>$</span>
                    <input className="input"
                      // Pass 37 (§52): type="text" with inputMode="decimal",
                      // NOT type="number". Chrome's number input swallows a
                      // trailing dot from the DOM value: typing "1." fires
                      // an input event whose value reads "1", so the Pass 34
                      // endsWith(".") guard could never fire and the draft
                      // at blur was "1" — a finished $1.00. The probe
                      // proved it live (stored $1.00 after typing "1." and
                      // blurring, on a plain number input with no React
                      // involved). A text input reports exactly what the
                      // clerk typed, so "1." stays "1." and the half-typed
                      // guards see it. inputMode="decimal" keeps the
                      // decimal keypad on tablets; validation lives in
                      // commitPrice, not in the input type.
                      type="text"
                      inputMode="decimal"
                      aria-label={`Price per lb for Feed ${feed.feedNumber} ${feed.feedName}`}
                      style={{ width: 110, height: 48, borderColor: priceError === feed.feedNumber ? "var(--color-danger)" : undefined }}
                      value={priceDraft(feed.feedNumber, feed.pricePerLb)}
                      onChange={(e) => handlePriceChange(feed.feedNumber, e)}
                      onBlur={() => handlePriceBlur(feed.feedNumber)}
                      onKeyDown={handlePriceKeyDown}
                    />
                    <span style={{ fontSize: 13, color: "var(--color-ink-soft)" }}> / lb</span>
                  </div>
                  {priceError === feed.feedNumber && (
                    <div style={{ fontSize: 13, color: "var(--color-danger)", marginTop: 4 }}>
                      A price cannot be below $0.00 — the old price is still in use.
                    </div>
                  )}
                </td>
                <td style={{ padding: 12, textAlign: "right" }}>
                  <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <button className="btn btn-secondary" type="button" style={{ height: 40 }}
                      aria-label={`Rename Feed ${feed.feedNumber}`}
                      onClick={() => { setRenamingFeed(feed.feedNumber); setRenameDraft(feed.feedName); setRenameError(null); }}>
                      Rename
                    </button>
                    <button className="btn btn-danger-ghost" type="button" style={{ height: 40 }}
                      aria-label={`Remove Feed ${feed.feedNumber}`}
                      onClick={() => handleRemove(feed.feedNumber)}>
                      {confirmRemove === feed.feedNumber ? "Tap again" : "Remove"}
                    </button>
                  </div>
                </td>
              </motion.tr>
            ))}
            </AnimatePresence>
          </tbody>
        </table>
        )}
        {removeError && (
          <div style={{ fontSize: 13, color: "var(--color-danger)", marginTop: 8 }}>
            {removeError}
          </div>
        )}
        {/* Add a feed — the list starts empty, and this is how it gets
            filled in. Number is the feed's identity (the same number
            the scale and voice entry use); name and price ride with it.
            No new card: the form sits in this panel, same paper, same
            inputs as the price cells above. */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end", marginTop: feeds.length > 0 ? 12 : 0 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label className="field-label" htmlFor="new-feed-number">Feed number</label>
            <input className="input" id="new-feed-number" type="text" inputMode="numeric"
              aria-label="New feed number"
              style={{ width: 90, height: 48 }}
              value={newFeedNumber}
              onChange={(e) => { setNewFeedNumber(e.target.value); setAddFeedError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") handleAddFeed(); }}
              placeholder="7" />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1, minWidth: 140 }}>
            <label className="field-label" htmlFor="new-feed-name">Feed name</label>
            <input className="input" id="new-feed-name" type="text"
              aria-label="New feed name"
              style={{ height: 48 }}
              value={newFeedName}
              onChange={(e) => { setNewFeedName(e.target.value); setAddFeedError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") handleAddFeed(); }}
              placeholder="Feed name" />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label className="field-label" htmlFor="new-feed-price">Price per lb</label>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <span style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>$</span>
              <input className="input" id="new-feed-price" type="text" inputMode="decimal"
                aria-label="New feed price per lb"
                style={{ width: 110, height: 48 }}
                value={newFeedPrice}
                onChange={(e) => { setNewFeedPrice(e.target.value); setAddFeedError(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") handleAddFeed(); }}
                placeholder="0.00" />
              <span style={{ fontSize: 13, color: "var(--color-ink-soft)" }}> / lb</span>
            </div>
          </div>
          <button className="btn btn-secondary" type="button" onClick={handleAddFeed} style={{ height: 48 }}>
            Add feed
          </button>
        </div>
        {addFeedError && (
          <div style={{ fontSize: 13, color: "var(--color-danger)", marginTop: 8 }}>
            {addFeedError}
          </div>
        )}
        {/* Bulk import (§112): paste the store's list, one feed per
            line — "number,name,price", comma or semicolon. Each line
            is validated on its own; a bad line never blocks the good
            ones, and a number already on the list is skipped, never
            re-priced or renamed. Nothing here invents a feed: every
            line comes from the paste. */}
        <div style={{ marginTop: 16 }}>
          <label className="field-label" htmlFor="bulk-import">Bulk import — one feed per line: number, name, price</label>
          <textarea className="input" id="bulk-import"
            aria-label="Bulk import feed list"
            rows={3}
            style={{ width: "100%", height: "auto", minHeight: 84, resize: "vertical", padding: "10px 12px" }}
            value={importText}
            onChange={(e) => { setImportText(e.target.value); setImportResult(null); }}
            placeholder="One feed per line: number, name, price"
          />
          <button className="btn btn-secondary" type="button" onClick={handleImport} style={{ height: 48, marginTop: 8 }}>
            Import feeds
          </button>
          {importResult && (
            <div style={{ fontSize: 13, color: "var(--color-ink)", marginTop: 8 }}>
              {importResult}
            </div>
          )}
        </div>
      </div>

      {/* 4. Test orders (§114) */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Test orders</h3>
        </div>
        <p style={{ fontSize: 14, color: "var(--color-ink)", margin: "0 0 16px" }}>
          Practice the full flow: load three test orders, try them on the TV, front, and phone, then clear them. Nothing here touches real orders.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-secondary" type="button" style={{ height: 48 }} onClick={() => setTestMessage(loadTestOrders())}>
            Load test orders
          </button>
          <button className="btn btn-secondary" type="button" style={{ height: 48 }} onClick={() => setTestMessage(clearTestOrders())}>
            Clear test orders
          </button>
        </div>
        {testMessage && (
          <div role="status" style={{ fontSize: 14, color: "var(--color-ink)", marginTop: 12 }}>
            {testMessage}
          </div>
        )}
      </div>

      {/* 5. Alerts */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Bell className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Alerts</h3>
        </div>
        <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>
          The TV chimes when a new order arrives and the front counter chimes when a weigh-in lands. Sound never plays until someone has tapped the screen once.
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label className="switch">
            <input type="checkbox" checked={settings.soundOn} onChange={handleSoundToggle} />
            <span className="switch-track"><span className="switch-knob" /></span>
          </label>
          <span style={{ fontSize: 14, color: "var(--color-ink)", marginLeft: 8 }}>New-order chime</span>
        </div>
      </div>

      {/* 6. Voice */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          <Mic className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Voice</h3>
          <span className={voiceOnDevice ? "tag tag-success" : "tag tag-waiting"} style={{ marginLeft: 4 }}>
            {voiceOnDevice ? "ON THIS DEVICE" : "TYPING ONLY"}
          </span>
        </div>
        <p style={{ fontSize: 14, color: "var(--color-ink)", margin: 0 }}>
          {voiceOnDevice
            ? "Talk works on this device. Tap the mic, say the order, check it, then send it. It needs network, a tap, and mic permission."
            : "Talk is not available in this browser. Type the order in the front counter and it works the same way."}
        </p>
      </div>

      {/* 7. About */}
      <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Info className="w-5 h-5 text-ink-soft" />
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>About this app</h3>
        </div>
        <p style={{ fontSize: 14, color: "var(--color-ink)" }}>v2 · Next.js · Local-first — {isBackendConfigured() ? "Supabase is connected" : "Supabase is not set up yet"}</p>
        {!isBackendConfigured() && (
          <p style={{ marginTop: 4, fontSize: 14, color: "var(--color-ink)" }}>To connect it, set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in Vercel (see README). Until then the board keeps working from this device alone, and sales, customers, and feeds wait in its sync outbox.</p>
        )}
        <p style={{ marginTop: 4, fontSize: 14, color: "var(--color-ink)" }}>The board keeps working if the internet drops: it shows the last board it loaded.</p>
      </div>

      {/* 8. Store sign-in (§116.14) — only when a live board is
          configured. With no backend there is nothing to sign out of.
          Sign-out drops this device off the live board; the board
          keeps working locally from what it already has, and nothing
          on it is wiped. */}
      {isBackendConfigured() && (
        <div style={{ background: "var(--color-paper)", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginTop: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
            <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: "var(--color-ink)" }}>Store sign-in</h3>
          </div>
          <p style={{ fontSize: 14, color: "var(--color-ink)", margin: "0 0 16px" }}>
            {authStatus === "signed-in"
              ? `Signed in as ${authEmail ?? "the store login"} — this screen shares the live board with the TV and the phone.`
              : "Not signed in — this screen is working from its own copy of the board only."}
          </p>
          {authStatus === "signed-in" && (
            <button
              className="btn btn-secondary"
              type="button"
              style={{ height: 48 }}
              data-testid="signout-button"
              onClick={() => {
                if (!confirmSignOut) {
                  setConfirmSignOut(true);
                  return;
                }
                setConfirmSignOut(false);
                void signOut();
              }}
            >
              {confirmSignOut ? "Tap again to sign out" : "Sign out"}
            </button>
          )}
        </div>
      )}
    </>
  );
}
