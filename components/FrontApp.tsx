"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Scale, CalendarClock, Settings, Truck, Undo2, CheckCircle2, Trash2, ArrowRight, Clock } from "lucide-react";
import { useStore } from "../lib/store";
import { Order, money, feedName, feedPrice } from "../lib/data";
import { netWeight } from "../lib/voice";
import VoiceEntry from "./VoiceEntry";
import SettingsPanel from "./SettingsPanel";

const HEADER_BG = "#141210";
const BRAND = "#862835";
const BRAND_HOVER = "#6A1D22";
const INK = "#2B2622";
const INK_SOFT = "#5A534C";
const BORDER = "#E3DCD6";
const BG = "#FAF7F2";
const WHITE = "#ffffff";
const SUCCESS = "#2E7D32";
const WARNING = "#B7791F";
const DANGER = "#B3261E";
const GOLD = "#D9A441";
const TAUPE = "#8F8275";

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
  const [weighRecords, setWeighRecords] = useState<Record<number, { lastWeight: number; lines: { feed: number; full: number; net: number }[] }>>({});
  const [exampleQueue, setExampleQueue] = useState<number[]>([]);

  const confirmCancelIndex = useState<number | null>(null);
  const [confirmCancel, setConfirmCancel] = confirmCancelIndex;

  const currentRecord = weigh.customerNumber ? weighRecords[parseInt(weigh.customerNumber, 10)] : undefined;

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
        return { feedNumber, feedName: feedName(feedNumber), qtyLb: parseFloat(line.qty) || 0, pricePerLb: feedPrice(feedNumber) };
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

  const saveTare = () => {
    const cust = parseInt(weigh.customerNumber, 10);
    if (!weigh.customerNumber) { setWeighError("Which customer?"); return; }
    if (!weigh.scaleWeight) { setWeighError("Enter a weight first."); return; }
    setWeighError(null);
    setWeighRecords((prev) => ({
      ...prev,
      [cust]: { lastWeight: parseFloat(weigh.scaleWeight), lines: prev[cust]?.lines ?? [] },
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
    const net = netWeight(full, record.lastWeight);
    setWeighRecords((prev) => {
      const next = { ...prev[cust] };
      next.lines.push({ feed: parseInt(weigh.feedNumber, 10), full, net });
      next.lastWeight = full;
      return { ...prev, [cust]: next };
    });
    setWeigh((prev) => ({ ...prev, handWeight: "" }));
    if (exampleQueue.length > 0) {
      const nextQueue = exampleQueue.slice(1);
      setExampleQueue(nextQueue);
      if (nextQueue.length > 0) setWeigh((prev) => ({ ...prev, handWeight: String(nextQueue[0]) }));
    }
  };

  const undoCapture = () => {
    const cust = parseInt(weigh.customerNumber, 10);
    const record = weighRecords[cust];
    if (!record || record.lines.length === 0) return;
    const last = record.lines[record.lines.length - 1];
    setWeighRecords((prev) => {
      const next = { ...prev[cust] };
      next.lines.pop();
      next.lastWeight = prev[cust].lines.length > 1 ? prev[cust].lines[prev[cust].lines.length - 2].full : prev[cust].lastWeight;
      return { ...prev, [cust]: next };
    });
  };

  const runCustomer16Example = () => {
    setWeigh((prev) => ({ ...prev, customerNumber: "16", feedNumber: "7", handWeight: "340", scaleWeight: "210" }));
    setWeighRecords((prev) => ({ ...prev, 16: { lastWeight: 210, lines: [] } }));
    setExampleQueue([340, 485, 610]);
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

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#2B2622] font-sans antialiased" style={{ fontFamily: "Roboto, system-ui, sans-serif" }}>
      <header style={{ background: HEADER_BG, color: WHITE, padding: "16px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <div style={{ fontWeight: 700, fontSize: 18, letterSpacing: 0.5 }}>WEST SLOPE FARM &amp; RANCH</div>
          <span style={{ background: TAUPE, color: WHITE, borderRadius: 6, padding: "2px 10px", fontSize: 12, fontWeight: 600 }}>FRONT COUNTER</span>
        </div>
        <div style={{ fontSize: 16, fontFeatureSettings: '"tnum" on', fontVariantNumeric: "tabular-nums" }}>
          {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </div>
        {store.lastDone && (
          <button
            onClick={() => store.undoLastDone()}
            style={{ background: "transparent", color: WHITE, border: `1px solid ${BORDER}`, borderRadius: 6, padding: "8px 12px", fontSize: 14, cursor: "pointer", display: "flex", alignItems: "center", gap: "6" }}
          >
            <Undo2 size={16} strokeWidth={2} /> Undo last done
          </button>
        )}
      </header>

      <main style={{ padding: 24, maxWidth: 1180, margin: "0 auto", display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {["orders", "weigh", "scheduled", "settings"].map((key) => {
            const active = activeSection === key;
            const labels: Record<string, string> = { orders: "New order", weigh: "Weigh it", scheduled: "Scheduled", settings: "Settings" };
            return (
              <button
                key={key}
                onClick={() => setActiveSection(key as any)}
                style={{
                  background: active ? BRAND : WHITE,
                  color: active ? WHITE : INK,
                  border: `1px solid ${BORDER}`,
                  borderRadius: 8,
                  padding: "18px 26px",
                  fontSize: 17,
                  fontWeight: 600,
                  cursor: "pointer",
                  minWidth: 150,
                  textAlign: "left",
                  boxShadow: active ? "0 2px 6px rgba(0,0,0,0.10)" : "0 1px 3px rgba(0,0,0,0.06)",
                }}
              >
                {labels[key]}
              </button>
            );
          })}
        </div>

        <div style={{ marginTop: 8 }}>
          <button onClick={() => setActiveSection("orders")} style={{ display: "none" }}>Back to sections</button>
        </div>

        {activeSection === "orders" && (
          <section style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: 8, padding: 24 }}>
            <button onClick={() => setActiveSection("orders")} style={{ background: "none", border: "none", color: INK_SOFT, fontSize: 14, cursor: "pointer", marginBottom: 12, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ArrowRight size={14} strokeWidth={2} /> Back to sections
            </button>
            <h2 style={{ fontSize: 20, margin: "0 0 16px", fontWeight: 600 }}>New order</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
              <div>
                <label style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6, color: INK }}>Customer number</label>
                <input
                  type="number"
                  value={form.customerNumber}
                  onChange={(e) => setForm((prev) => ({ ...prev, customerNumber: e.target.value }))}
                  style={{ width: "100%", padding: "12px 14px", fontSize: 18, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                />
                {formError && !form.customerNumber && <p style={{ color: DANGER, fontSize: 13, marginTop: 6 }}>Which customer? Enter the customer number.</p>}
              </div>
              <div>
                <label style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6, color: INK }}>Customer name</label>
                <input
                  type="text"
                  value={form.customerName}
                  onChange={(e) => setForm((prev) => ({ ...prev, customerName: e.target.value }))}
                  style={{ width: "100%", padding: "12px 14px", fontSize: 18, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                />
              </div>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 8, color: INK }}>Feed lines</label>
              {form.lines.map((line, index) => (
                <div key={index} style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 8 }}>
                  <select
                    value={line.feed}
                    onChange={(e) => setForm((prev) => { const next = [...prev.lines]; next[index].feed = e.target.value; return { ...prev, lines: next }; })}
                    style={{ flex: 1, padding: "10px 12px", fontSize: 16, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                  >
                    <option value="">Pick a feed</option>
                    {store.feeds.map((f) => (
                      <option key={f.feedNumber} value={String(f.feedNumber)}>Feed {f.feedNumber} · {f.feedName}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    value={line.qty}
                    onChange={(e) => setForm((prev) => { const next = [...prev.lines]; next[index].qty = e.target.value; return { ...prev, lines: next }; })}
                    placeholder="lbs"
                    style={{ width: 90, padding: "10px 12px", fontSize: 16, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                  />
                  <button
                    onClick={() => removeLine(index)}
                    disabled={form.lines.length === 1}
                    style={{ background: "transparent", color: DANGER, border: `1px solid ${DANGER}`, borderRadius: 6, padding: "10px 12px", fontSize: 14, cursor: form.lines.length === 1 ? "default" : "pointer", opacity: form.lines.length === 1 ? 0.4 : 1 }}
                  >
                    <Trash2 size={16} strokeWidth={2} />
                  </button>
                </div>
              ))}
              <button type="button" onClick={addLine} style={{ background: "transparent", color: BRAND, border: `1px solid ${BRAND}`, borderRadius: 6, padding: "10px 14px", fontSize: 15, fontWeight: 600, cursor: "pointer", marginTop: 8 }}>
                <Plus size={16} strokeWidth={2} /> Add another feed
              </button>
            </div>
            <div style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 12 }}>
              <button
                onClick={() => setForm((prev) => ({ ...prev, delivery: !prev.delivery }))}
                style={{
                  background: form.delivery ? GOLD : WHITE,
                  color: form.delivery ? INK : INK,
                  border: `1px solid ${BORDER}`,
                  borderRadius: 6,
                  padding: "12px 16px",
                  fontSize: 16,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Delivery? {form.delivery ? "Yes" : "No"}
              </button>
            </div>
            <div style={{ marginBottom: 16, padding: 12, background: "#f6f2ec", borderRadius: 6, border: `1px solid ${BORDER}` }}>
              <VoiceEntry onOrderReady={handleVoiceReady} />
            </div>
            {sentCard && (
              <div style={{ marginBottom: 16, padding: 14, background: "#eaf4ec", color: SUCCESS, borderRadius: 6, border: "1px solid #bcd8c4" }}>
                {sentCard}
              </div>
            )}
            <button
              onClick={handleSendOrder}
              style={{
                width: "100%",
                background: BRAND,
                color: WHITE,
                border: "none",
                borderRadius: 6,
                padding: 0,
                height: 64,
                fontSize: 18,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Send order
            </button>
            <p style={{ marginTop: 12, fontSize: 13, color: INK_SOFT }}>
              Total: {money(form.lines.reduce((sum, l) => sum + (parseFloat(l.qty) || 0) * feedPrice(parseInt(l.feed, 10) || 0), 0))} (prices are placeholders — the real price list is not in yet)
            </p>
          </section>
        )}

        {activeSection === "weigh" && (
          <section style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: 8, padding: 24 }}>
            <button onClick={() => setActiveSection("weigh")} style={{ background: "none", border: "none", color: INK_SOFT, fontSize: 14, cursor: "pointer", marginBottom: 12, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ArrowRight size={14} strokeWidth={2} /> Back to sections
            </button>
            <h2 style={{ fontSize: 20, margin: "0 0 12px", fontWeight: 600 }}>Weigh it</h2>
            <p style={{ fontSize: 14, color: INK_SOFT, margin: "0 0 16px" }}>Tare once with the empty pallet. Then capture each full barrel — the next barrel uses the last weight automatically.</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16, alignItems: "end" }}>
              <div>
                <label style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6, color: INK }}>Customer number</label>
                <input
                  type="number"
                  value={weigh.customerNumber}
                  onChange={(e) => setWeigh((prev) => ({ ...prev, customerNumber: e.target.value }))}
                  style={{ width: "100%", padding: "12px 14px", fontSize: 18, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6, color: INK }}>Feed number</label>
                <input
                  type="number"
                  value={weigh.feedNumber}
                  onChange={(e) => setWeigh((prev) => ({ ...prev, feedNumber: e.target.value }))}
                  style={{ width: "100%", padding: "12px 14px", fontSize: 18, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ background: WHITE, border: `2px solid ${INK}`, borderRadius: 8, padding: 16, textAlign: "center" }}>
                  <span style={{ fontSize: 64, fontWeight: 700, fontFeatureSettings: '"tnum" on', fontVariantNumeric: "tabular-nums", color: INK }}>{weigh.scaleWeight} lbs</span>
                </div>
                <label style={{ fontSize: 13, fontWeight: 600, color: INK_SOFT }}>Enter weight by hand</label>
                <input
                  type="number"
                  value={weigh.handWeight}
                  onChange={(e) => setWeigh((prev) => ({ ...prev, handWeight: e.target.value }))}
                  style={{ width: "100%", padding: "10px 12px", fontSize: 16, border: `1px solid ${BORDER}`, borderRadius: 6, background: WHITE, color: INK }}
                />
              </div>
            </div>
            {weighError && <p style={{ color: DANGER, fontSize: 13, marginBottom: 12 }}>{weighError}</p>}
            <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
              <button
                onClick={saveTare}
                disabled={!weigh.customerNumber}
                style={{ background: "transparent", color: INK, border: `1px solid ${BORDER}`, borderRadius: 6, padding: "12px 18px", fontSize: 16, fontWeight: 600, cursor: !weigh.customerNumber ? "default" : "pointer", opacity: !weigh.customerNumber ? 0.5 : 1, flex: 1 }}
              >
                Save tare
              </button>
              <button
                onClick={captureFull}
                style={{ background: BRAND, color: WHITE, border: "none", borderRadius: 6, padding: 0, height: 64, fontSize: 18, fontWeight: 600, cursor: "pointer", flex: 1 }}
              >
                Capture full weight
              </button>
            </div>
            <button
              onClick={runCustomer16Example}
              style={{ background: "transparent", color: WARNING, border: `1px solid ${WARNING}`, borderRadius: 6, padding: "10px 14px", fontSize: 14, fontWeight: 600, cursor: "pointer", marginBottom: 16 }}
            >
              Try the Customer 16 example
            </button>
            {currentRecord && currentRecord.lines.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <h3 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 8px", color: INK }}>Captured for customer {weigh.customerNumber}</h3>
                {currentRecord.lines.map((line, index) => (
                  <div key={index} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 14, color: INK_SOFT, borderBottom: `1px solid ${BORDER}` }}>
                    <span>Feed {line.feed}</span>
                    <span>Full Weight {line.full} lbs, Net {line.net} lbs</span>
                    <button
                      onClick={() => {
                        const cust = parseInt(weigh.customerNumber, 10);
                        setWeighRecords((prev) => {
                          const next = { ...prev[cust] };
                          next.lines.splice(index, 1);
                          return { ...prev, [cust]: next };
                        });
                      }}
                      style={{ background: "transparent", border: "none", color: DANGER, cursor: "pointer", fontSize: 13 }}
                    >
                      <Trash2 size={14} strokeWidth={2} />
                    </button>
                  </div>
                ))}
                <button onClick={undoCapture} style={{ marginTop: 8, background: "transparent", border: "none", color: BRAND, fontSize: 13, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Undo2 size={14} strokeWidth={2} /> Undo last capture
                </button>
              </div>
            )}
            <div style={{ paddingTop: 12, borderTop: `1px solid ${BORDER}`, fontSize: 15, fontWeight: 600, color: INK }}>
              Total feed so far: {totalWeighLb} lbs
            </div>
            <p style={{ marginTop: 12, fontSize: 13, color: INK_SOFT }}>Scale not connected in this demo — type the weight by hand. On the Pi it reads from the scale.</p>
          </section>
        )}

        {activeSection === "scheduled" && (
          <section style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: 8, padding: 24 }}>
            <button onClick={() => setActiveSection("scheduled")} style={{ background: "none", border: "none", color: INK_SOFT, fontSize: 14, cursor: "pointer", marginBottom: 12, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ArrowRight size={14} strokeWidth={2} /> Back to sections
            </button>
            <h2 style={{ fontSize: 20, margin: "0 0 8px", fontWeight: 600 }}>Scheduled deliveries</h2>
            <p style={{ fontSize: 14, color: INK_SOFT, margin: "0 0 16px" }}>Deliveries go out on Tuesday. They show on the board at {store.settings.tuesdayShowTime}.</p>
            {store.scheduled.length === 0 ? (
              <p style={{ color: INK_SOFT }}>No deliveries scheduled for Tuesday yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {store.scheduled.map((order, index) => (
                  <div key={order.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 14, border: `1px solid ${BORDER}`, borderRadius: 8, background: "#fbf9f5" }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15, color: INK }}>Customer {order.customerNumber} — {order.customerName}</div>
                      <div style={{ fontSize: 13, color: INK_SOFT, marginTop: 4 }}>{order.lines.map((l) => feedName(l.feedNumber) + " " + l.qtyLb + " lbs").join(", ")}</div>
                      <div style={{ fontSize: 13, color: INK_SOFT, marginTop: 4 }}>Tuesday at {store.settings.tuesdayShowTime}</div>
                    </div>
                    <div style={{ background: GOLD, color: INK, borderRadius: 6, padding: "2px 10px", fontSize: 12, fontWeight: 700, marginLeft: 10 }}>DELIVERY</div>
                    <div style={{ display: "flex", gap: 8, marginLeft: 12 }}>
                      <button
                        onClick={() => moveScheduled(order.id)}
                        style={{ background: BRAND, color: WHITE, border: "none", borderRadius: 6, padding: "8px 14px", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
                      >
                        Move to board now
                      </button>
                      <button
                        onClick={() => startCancel(index)}
                        style={{
                          background: "transparent",
                          color: confirmCancel === index ? DANGER : INK,
                          border: `1px solid ${DANGER}`,
                          borderRadius: 6,
                          padding: "8px 14px",
                          fontSize: 14,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {confirmCancel === index ? "Tap again to cancel" : "Cancel"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {confirmCancel !== null && (
              <button onClick={doCancel} style={{ marginTop: 8, background: DANGER, color: WHITE, border: "none", borderRadius: 6, padding: "10px 16px", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
                Cancel delivery
              </button>
            )}
          </section>
        )}

        {activeSection === "settings" && (
          <section style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: 8, padding: 24 }}>
            <button onClick={() => setActiveSection("settings")} style={{ background: "none", border: "none", color: INK_SOFT, fontSize: 14, cursor: "pointer", marginBottom: 12, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ArrowRight size={14} strokeWidth={2} /> Back to sections
            </button>
            <SettingsPanel />
          </section>
        )}
      </main>

      <footer style={{ padding: "18px 24px", fontSize: 12, color: INK_SOFT, borderTop: `1px solid ${BORDER}`, marginTop: 24, background: "#f4efea" }}>
        (970) 874-7689 · 551 W Fifth St, Delta, CO · Prices and feed names are placeholders
      </footer>
    </div>
  );
}