"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Truck, Undo2, Trash2 } from "lucide-react";
import { useStore } from "../lib/store";
import { Order, money, feedName, feedPrice } from "../lib/data";
import { netWeight, validateFullWeight } from "../lib/voice";
import VoiceEntry from "./VoiceEntry";
import SettingsPanel from "./SettingsPanel";

export default function FrontApp() {
  const store = useStore();
  const [activeSection, setActiveSection] = useState<"orders" | "weigh" | "scheduled" | "settings">("orders");
  const searchParams = useSearchParams();

  // Deep link: ?section=weigh|scheduled|settings (kiosk links, screenshots).
  useEffect(() => {
    const s = searchParams.get("section");
    if (s === "weigh" || s === "scheduled" || s === "settings" || s === "orders") {
      setActiveSection(s);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
  const [form, setForm] = useState({ customerNumber: "", customerName: "", delivery: false as boolean, lines: [{ feed: "", qty: "" }] });
  const [formError, setFormError] = useState<string | null>(null);
  const [sentCard, setSentCard] = useState<string | null>(null);

  const [weigh, setWeigh] = useState({ customerNumber: "", feedNumber: "", handWeight: "", scaleWeight: "210" });
  const [weighError, setWeighError] = useState<string | null>(null);
  // tareLb is the empty-pallet weight the nets are chained from — it must
  // survive undos and deletes, so it lives on the record, not in a field
  // that captures overwrite. lines are never mutated in place: every
  // capture/undo/delete builds a new array, so React sees the change.
  const [weighRecords, setWeighRecords] = useState<Record<number, { tareLb: number; lastWeight: number; lines: { feed: number; full: number; net: number }[] }>>({});
  const [exampleQueue, setExampleQueue] = useState<{ feed: number; full: number }[]>([]);

  const confirmCancelIndex = useState<number | null>(null);
  const [confirmCancel, setConfirmCancel] = confirmCancelIndex;

  const currentRecord = weigh.customerNumber ? weighRecords[parseInt(weigh.customerNumber, 10)] : undefined;

  const priceForFeed = (feedNumber: number): number => {
    const stored = store.feeds.find((f) => f.feedNumber === feedNumber);
    return stored ? stored.pricePerLb : feedPrice(feedNumber);
  };

  const addLine = () => setForm((prev) => ({ ...prev, lines: [...prev.lines, { feed: "", qty: "" }] }));
  const removeLine = (index: number) => setForm((prev) => ({ ...prev, lines: prev.lines.filter((_, i) => i !== index) }));

  const handleSendOrder = () => {
    if (!form.customerNumber) {
      setFormError("Which customer? Enter the customer number.");
      return;
    }
    setFormError(null);
    const lines = form.lines
      .filter((line) => line.feed !== "")
      .map((line) => {
        const feedNumber = parseInt(line.feed, 10);
        return { feedNumber, feedName: feedName(feedNumber), qtyLb: parseFloat(line.qty) || 0, pricePerLb: priceForFeed(feedNumber) };
      });
    const totalLb = lines.reduce((sum, l) => sum + l.qtyLb, 0);
    const order: Order = {
      id: crypto.randomUUID(),
      customerNumber: parseInt(form.customerNumber, 10),
      customerName: form.customerName || `Customer ${form.customerNumber}`,
      status: "incoming",
      ageMin: 0,
      acknowledged: true,
      lines,
      delivery: form.delivery,
      scheduled: false,
    };
    store.addOrder(order);
    setSentCard(`Order sent — Customer ${form.customerNumber}, ${totalLb} lbs.`);
    setForm({ customerNumber: "", customerName: "", delivery: false, lines: [{ feed: "", qty: "" }] });
  };

  const handleVoiceReady = (draft: { customerNumber: number; feedNumber?: number; quantityLb?: number; delivery: boolean }) => {
    setForm((prev) => ({
      ...prev,
      customerNumber: String(draft.customerNumber),
      lines: draft.feedNumber !== undefined
        ? [{ feed: String(draft.feedNumber), qty: draft.quantityLb !== undefined ? String(draft.quantityLb) : "" }]
        : prev.lines,
      delivery: draft.delivery,
    }));
    setSentCard("Filled in from what you said — check it, then send it.");
    setTimeout(() => setSentCard(null), 4000);
  };

  // Re-chain nets from the tare after a line is removed: Net = Full -
  // the previous line's Full (or the tare for the first line).
  const rechained = (tareLb: number, lines: { feed: number; full: number; net: number }[]) => {
    let last = tareLb;
    return lines.map((l) => {
      const net = netWeight(l.full, last);
      last = l.full;
      return { ...l, net };
    });
  };

  const saveTare = () => {
    const cust = parseInt(weigh.customerNumber, 10);
    if (!weigh.customerNumber) { setWeighError("Which customer?"); return; }
    if (!weigh.scaleWeight) { setWeighError("Enter a weight first."); return; }
    setWeighError(null);
    const tare = parseFloat(weigh.scaleWeight);
    // A fresh tare starts a fresh chain — old lines were netted against
    // the old tare and would be wrong now.
    setWeighRecords((prev) => ({
      ...prev,
      [cust]: { tareLb: tare, lastWeight: tare, lines: [] },
    }));
  };

  const captureFull = () => {
    const cust = parseInt(weigh.customerNumber, 10);
    if (!weigh.customerNumber) { setWeighError("Which customer?"); return; }
    if (!weigh.feedNumber) { setWeighError("Which feed?"); return; }
    const record = weighRecords[cust];
    if (!record) { setWeighError("Save the tare first — put the empty pallet on the scale."); return; }
    const full = parseFloat(weigh.handWeight || weigh.scaleWeight);
    if (!full) { setWeighError("Enter a full weight first."); return; }
    setWeighError(null);
    const gate = validateFullWeight(full, record.lastWeight);
    if (gate) { setWeighError(gate); return; }
    const net = netWeight(full, record.lastWeight);
    setWeighRecords((prev) => {
      const rec = prev[cust];
      if (!rec) return prev;
      return {
        ...prev,
        [cust]: {
          ...rec,
          lines: [...rec.lines, { feed: parseInt(weigh.feedNumber, 10), full, net }],
          lastWeight: full,
        },
      };
    });
    setWeigh((prev) => ({ ...prev, handWeight: "" }));
    if (exampleQueue.length > 0) {
      const nextQueue = exampleQueue.slice(1);
      setExampleQueue(nextQueue);
      if (nextQueue.length > 0) setWeigh((prev) => ({ ...prev, feedNumber: String(nextQueue[0].feed), handWeight: String(nextQueue[0].full) }));
    }
  };

  const undoCapture = () => {
    const cust = parseInt(weigh.customerNumber, 10);
    const record = weighRecords[cust];
    if (!record || record.lines.length === 0) return;
    setWeighRecords((prev) => {
      const rec = prev[cust];
      if (!rec || rec.lines.length === 0) return prev;
      const lines = rec.lines.slice(0, -1);
      return {
        ...prev,
        [cust]: {
          ...rec,
          lines,
          lastWeight: lines.length > 0 ? lines[lines.length - 1].full : rec.tareLb,
        },
      };
    });
  };

  const runCustomer16Example = () => {
    setWeigh((prev) => ({ ...prev, customerNumber: "16", feedNumber: "7", handWeight: "340", scaleWeight: "210" }));
    setWeighRecords((prev) => ({ ...prev, 16: { tareLb: 210, lastWeight: 210, lines: [] } }));
    // Terminology sheet: Feed 7 → 340, Feed 8 → 485, Feed 9 → 610.
    // The queue carries the feed with the weight so each capture
    // advances to the right feed instead of repeating Feed 7.
    setExampleQueue([
      { feed: 7, full: 340 },
      { feed: 8, full: 485 },
      { feed: 9, full: 610 },
    ]);
  };

  const totalWeighLb = currentRecord ? currentRecord.lines.reduce((sum, line) => sum + line.net, 0) : 0;

  const moveScheduled = (id: string) => store.moveScheduledToBoard(id);
  const startCancel = (index: number) => setConfirmCancel(index);
  const doCancel = () => {
    if (confirmCancel === null) return;
    const scheduled = store.scheduled;
    store.cancelScheduled(scheduled[confirmCancel].id);
    setConfirmCancel(null);
  };

  const weighStep = currentRecord ? (currentRecord.lines.length > 0 ? 3 : 2) : 1;

  return (
    <div className="min-h-screen bg-paper text-ink font-sans antialiased">
      <header className="bg-night text-paper" style={{ padding: "16px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <img src="/brand-logo.png" alt="West Slope Farm & Ranch" style={{ height: 56, width: "auto", display: "block" }} />
          <span className="tag" style={{ borderColor: "currentColor", background: "transparent", color: "#D6CEC3", fontSize: "13px", padding: "2px 10px", border: "1px solid #B3ABA9" }}>FRONT COUNTER</span>
        </div>
        <div className="font-label tnum text-[16px]">
          {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </div>
        {store.lastDone && (
          <button
            className="btn btn-ghost"
            style={{ color: "#ffffff", border: "1px solid #3A332D", height: 40, borderRadius: 6 }}
            onClick={() => store.undoLastDone()}
          >
            <Undo2 size={16} strokeWidth={2} /> Undo last done
          </button>
        )}
      </header>

      <main className="max-w-[1180px] mx-auto" style={{ padding: 24, display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
        <div className="seg" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {["orders", "weigh", "scheduled", "settings"].map((key) => {
            const active = activeSection === key;
            const labels: Record<string, string> = { orders: "New order", weigh: "Weigh it", scheduled: "Scheduled", settings: "Settings" };
            return (
              <button
                key={key}
                className={`seg-btn ${active ? "active" : ""}`}
                style={{ flex: 1, minWidth: 0, height: 56 }}
                onClick={() => setActiveSection(key as any)}
              >
                {labels[key]}
              </button>
            );
          })}
        </div>

        {activeSection === "orders" && (
          <section className="card" style={{ padding: 24 }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 16px" }}>New order</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
              <div>
                <label className="field-label">Customer number</label>
                <input
                  className="input"
                  type="number"
                  value={form.customerNumber}
                  onChange={(e) => setForm((prev) => ({ ...prev, customerNumber: e.target.value }))}
                />
                {formError && !form.customerNumber && <p className="text-danger" style={{ fontSize: 13, marginTop: 6 }}>Which customer? Enter the customer number.</p>}
              </div>
              <div>
                <label className="field-label">Customer name</label>
                <input
                  className="input"
                  type="text"
                  value={form.customerName}
                  onChange={(e) => setForm((prev) => ({ ...prev, customerName: e.target.value }))}
                />
              </div>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label className="field-label">Feed lines</label>
              {form.lines.map((line, index) => (
                <div key={index} style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 8 }}>
                  <select className="select" style={{ flex: 1 }}
                    value={line.feed}
                    onChange={(e) => setForm((prev) => { const next = [...prev.lines]; next[index].feed = e.target.value; return { ...prev, lines: next }; })}
                  >
                    <option value="">Pick a feed</option>
                    {store.feeds.map((f) => (
                      <option key={f.feedNumber} value={String(f.feedNumber)}>Feed {f.feedNumber} · {f.feedName}</option>
                    ))}
                  </select>
                  <input className="input"
                    type="number"
                    value={line.qty}
                    onChange={(e) => setForm((prev) => { const next = [...prev.lines]; next[index].qty = e.target.value; return { ...prev, lines: next }; })}
                    placeholder="lbs"
                    style={{ width: 90 }}
                  />
                  <button
                    className="icon-btn"
                    onClick={() => removeLine(index)}
                    disabled={form.lines.length === 1}
                    style={{ color: "var(--color-danger)" }}
                  >
                    <Trash2 size={16} strokeWidth={2} />
                  </button>
                </div>
              ))}
              <button className="btn btn-secondary" type="button" onClick={addLine} style={{ height: 56, marginTop: 8 }}>
                <Plus size={16} strokeWidth={2} /> Add another feed
              </button>
            </div>
            <div style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 12 }}>
              <label className="switch">
                <input type="checkbox" checked={form.delivery} onChange={() => setForm((prev) => ({ ...prev, delivery: !prev.delivery }))} />
                <span className="switch-track"><span className="switch-knob" /></span>
              </label>
              <span className="font-label" style={{ fontSize: 16 }}>Delivery</span>
              {form.delivery && <span className="tag tag-delivery" style={{ marginLeft: 8 }}>Delivery</span>}
            </div>
            <div style={{ background: "#FAF7F2", border: "1px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 16 }}>
              <VoiceEntry onOrderReady={handleVoiceReady} />
            </div>
            {sentCard && (
              <div style={{ marginBottom: 16, padding: "12px 16px", background: "#ffffff", border: "1px solid var(--color-line)", borderLeft: "6px solid var(--color-success)", borderRadius: 8, color: "var(--color-success)", fontSize: 16 }}>
                {sentCard}
              </div>
            )}
            <div style={{ background: "#FAF7F2", border: "1px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 16 }}>
              <div style={{ display: "flex", gap: 12, marginBottom: 12 }}>
                {form.lines.map((line, index) => {
                  const feedNumber = parseInt(line.feed, 10);
                  const qty = parseFloat(line.qty) || 0;
                  const price = priceForFeed(feedNumber);
                  return (
                    <div key={index} style={{ flex: 1, fontSize: 14, color: "var(--color-ink-soft)" }}>
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>Feed {line.feed || "—"}</div>
                      <div style={{ fontSize: 14, color: "var(--color-ink)" }}>{qty.toFixed(0)} lbs</div>
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)" }}>{money(price)} / lb</div>
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 20, fontWeight: 700, color: "var(--color-ink)" }}>
                <span>Total</span>
                <span className="tnum">{money(form.lines.reduce((sum, l) => sum + (parseFloat(l.qty) || 0) * priceForFeed(parseInt(l.feed, 10) || 0), 0))}</span>
              </div>
            </div>
            <button
              className="btn btn-primary btn-lg"
              onClick={handleSendOrder}
              style={{ width: "100%", height: 64 }}
            >
              Send order
            </button>
            <p style={{ marginTop: 8, fontSize: 13, color: "var(--color-ink-soft)" }}>
              (prices are placeholders — the real price list is not in yet)
            </p>
          </section>
        )}

        {activeSection === "weigh" && (
          <section className="card" style={{ padding: 24 }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 16px" }}>Weigh it</h2>
            <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
              {[1, 2, 3].map((step) => (
                <div key={step} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 28, height: 28, borderRadius: 14, background: weighStep >= step ? "#862835" : "#E3DCD6", color: "#ffffff", fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{step}</span>
                  <span style={{ fontSize: 13, color: weighStep >= step ? "#2B2622" : "#5A534C", fontWeight: weighStep >= step ? 600 : 400 }}>
                    {step === 1 ? "Customer + feed" : step === 2 ? "Save tare" : "Capture full weights"}
                  </span>
                </div>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
              <div>
                <label className="field-label">Customer number</label>
                <input className="input"
                  type="number"
                  value={weigh.customerNumber}
                  onChange={(e) => setWeigh((prev) => ({ ...prev, customerNumber: e.target.value }))}
                />
              </div>
              <div>
                <label className="field-label">Feed number</label>
                <input className="input"
                  type="number"
                  value={weigh.feedNumber}
                  onChange={(e) => setWeigh((prev) => ({ ...prev, feedNumber: e.target.value }))}
                />
              </div>
            </div>
            <div style={{ marginBottom: 16, background: "#FAF7F2", border: "1px solid var(--color-line)", borderRadius: 8, padding: "24px", textAlign: "center" }}>
              <label className="field-label" style={{ display: "block", textAlign: "center", fontSize: 14, color: "var(--color-ink-soft)", marginBottom: 8 }}>Live weight</label>
              <span style={{ fontSize: 96, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "var(--color-ink)", fontFamily: "Roboto Slab, serif" }}>{weigh.scaleWeight}</span>
              <span style={{ fontSize: 32, fontWeight: 500, color: "var(--color-taupe)", marginLeft: 8 }}>lbs</span>
              <p style={{ marginTop: 10, fontSize: 13, color: "var(--color-ink-soft)" }}>From the scale — or type it by hand below</p>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label className="field-label">Enter weight by hand</label>
              <input className="input"
                type="number"
                value={weigh.handWeight}
                onChange={(e) => setWeigh((prev) => ({ ...prev, handWeight: e.target.value }))}
              />
            </div>
            {weighError && <p style={{ color: "var(--color-danger)", fontSize: 13, marginBottom: 12 }}>{weighError}</p>}
            <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
              <button
                className="btn btn-secondary btn-lg"
                onClick={saveTare}
                disabled={!weigh.customerNumber}
                style={{ flex: 1, height: 64 }}
              >
                Save tare
              </button>
              <button
                className="btn btn-primary btn-lg"
                onClick={captureFull}
                disabled={!currentRecord}
                style={{ flex: 1, height: 64, opacity: currentRecord ? 1 : 0.5 }}
              >
                Capture full weight
              </button>
            </div>
            {!currentRecord && <p style={{ fontSize: 13, color: "var(--color-ink-soft)", marginBottom: 16 }}>Save the tare first — put the empty pallet on the scale.</p>}
            <button
              className="link-quiet"
              onClick={runCustomer16Example}
              style={{ marginBottom: 16 }}
            >
              → Try the Customer 16 example
            </button>
            {currentRecord && currentRecord.lines.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <h3 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 8px", color: "var(--color-ink)" }}>Captured for customer {weigh.customerNumber}</h3>
                {currentRecord.lines.map((line, index) => (
                  <div key={index} style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", fontSize: 15, color: "var(--color-ink)", borderBottom: "1px solid var(--color-line)" }}>
                    <div style={{ fontSize: 14, color: "var(--color-ink-soft)" }}>Feed {line.feed}</div>
                    <span className="tnum" style={{ fontSize: 14, color: "var(--color-ink-soft)" }}>Full Weight {line.full} lbs, Net {line.net} lbs</span>
                    <button
                      className="icon-btn"
                      aria-label={`Delete Feed ${line.feed} capture`}
                      style={{ color: "var(--color-danger)" }}
                      onClick={() => {
                        const cust = parseInt(weigh.customerNumber, 10);
                        setWeighRecords((prev) => {
                          const rec = prev[cust];
                          if (!rec) return prev;
                          // Never mutate in place: drop the line, re-chain
                          // the nets from the tare, and point lastWeight at
                          // the new last capture (or the tare, if none left).
                          const lines = rechained(rec.tareLb, rec.lines.filter((_, i) => i !== index));
                          return {
                            ...prev,
                            [cust]: {
                              ...rec,
                              lines,
                              lastWeight: lines.length > 0 ? lines[lines.length - 1].full : rec.tareLb,
                            },
                          };
                        });
                      }}
                    >
                      <Trash2 size={14} strokeWidth={2} />
                    </button>
                  </div>
                ))}
                <button className="link-quiet" onClick={undoCapture} style={{ marginTop: 8 }}>
                  <Undo2 size={14} strokeWidth={2} /> Undo last capture
                </button>
              </div>
            )}
            <div className="summary-row" style={{ paddingTop: 12, borderTop: "1px solid var(--color-line)", fontSize: 17, fontWeight: 700, color: "var(--color-ink)" }}>
              <span>Total feed so far</span>
              <span className="tnum">{totalWeighLb} lbs</span>
            </div>
            <p style={{ marginTop: 12, fontSize: 13, color: "var(--color-ink-soft)" }}>Scale not connected in this demo — type the weight by hand. On the Pi it reads from the scale.</p>
          </section>
        )}

        {activeSection === "scheduled" && (
          <section className="card" style={{ padding: 24 }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 16px" }}>Scheduled deliveries</h2>
            <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>Deliveries go out on Tuesday. They show on the board at {store.settings.tuesdayShowTime}.</p>
            {store.scheduled.length === 0 ? (
              <div className="empty-state">
                No deliveries scheduled for Tuesday yet.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {store.scheduled.map((order) => (
                  <div key={order.id} className="card" style={{ padding: 16, display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "start" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                        <div style={{ fontWeight: 700, fontSize: 15, color: "var(--color-ink)" }}>Customer {order.customerNumber} — {order.customerName}</div>
                        <span className="tag tag-delivery">DELIVERY</span>
                      </div>
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)", marginTop: 4 }}>{order.lines.map((l) => feedName(l.feedNumber) + " " + l.qtyLb + " lbs").join(", ")}</div>
                      <div style={{ fontSize: 13, color: "var(--color-ink-soft)", marginTop: 4 }}>Tuesday at {store.settings.tuesdayShowTime}</div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <button
                        className="btn btn-primary"
                        onClick={() => moveScheduled(order.id)}
                        style={{ height: 56 }}
                      >
                        Move to board now
                      </button>
                      <button
                        className="btn btn-danger-ghost"
                        onClick={() => {
                          const idx = store.scheduled.findIndex((o) => o.id === order.id);
                          if (confirmCancel === idx) doCancel(); else startCancel(idx);
                        }}
                      >
                        {confirmCancel === store.scheduled.findIndex((o) => o.id === order.id) ? "Tap again to cancel" : "Cancel"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeSection === "settings" && (
          <section className="card" style={{ padding: 24 }}>
            <SettingsPanel />
          </section>
        )}
      </main>

      <footer style={{ padding: "16px 24px", fontSize: 12, color: "var(--color-ink-soft)", borderTop: "1px solid var(--color-line)", marginTop: 24, background: "#f4efea" }}>
        (970) 874-7689 · 551 W Fifth St, Delta, CO · Prices and feed names are placeholders
      </footer>
    </div>
  );
}
