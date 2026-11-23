"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Truck, Undo2, Trash2, X } from "lucide-react";
import { useStore } from "../lib/store";
import { Order, money, feedName, feedPrice, CUSTOMER_16_CAPTURE } from "../lib/data";
import VoiceEntry from "./VoiceEntry";
import SettingsPanel from "./SettingsPanel";

export default function FrontApp() {
  const store = useStore();
  const [activeSection, setActiveSection] = useState<"orders" | "scheduled" | "settings" | "weighins">("orders");
  const searchParams = useSearchParams();

  // Deep link: ?section=scheduled|settings|orders (kiosk links, screenshots).
  // ?section=weigh is gone — the front cannot weigh.
  useEffect(() => {
    const s = searchParams.get("section");
    if (s === "orders" || s === "scheduled" || s === "settings") {
      setActiveSection(s);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Demo hook: ?demoWeigh=<customerNumber> replays that customer's captures
  // from the back as if they just arrived. DEMO/TEST ONLY — not a production
  // feature. Customer 16 captures per lib/data.ts terminology sheet.
  useEffect(() => {
    const demo = searchParams.get("demoWeigh");
    if (!demo) return;
    const cust = parseInt(demo, 10);
    if (!Number.isNaN(cust) && cust === CUSTOMER_16_CAPTURE.customerNumber) {
      store.receiveWeighResult(cust, CUSTOMER_16_CAPTURE.captures);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const [form, setForm] = useState({ customerNumber: "", customerName: "", delivery: false as boolean, lines: [{ feed: "", qty: "" }] });
  const [formError, setFormError] = useState<string | null>(null);
  const [sentCard, setSentCard] = useState<string | null>(null);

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

  const moveScheduled = (id: string) => store.moveScheduledToBoard(id);
  const startCancel = (index: number) => setConfirmCancel(index);
  const [confirmCancel, setConfirmCancel] = useState<number | null>(null);
  const doCancel = () => {
    if (confirmCancel === null) return;
    const scheduled = store.scheduled;
    store.cancelScheduled(scheduled[confirmCancel].id);
    setConfirmCancel(null);
  };

  const dismissNotification = (id: string) => store.dismissNotification(id);

  const orderForNotification = (customerNumber: number) => store.orders.find((o) => o.customerNumber === customerNumber);

  const notificationName = (customerNumber: number): string => {
    const order = orderForNotification(customerNumber);
    const name = order?.customerName;
    if (name && name !== `Customer ${customerNumber}`) {
      return `${name} #${customerNumber}`;
    }
    return `Customer ${customerNumber}`;
  };

  return (
    <div className="min-h-screen bg-paper text-ink font-sans antialiased">
      <header className="bg-night text-paper" style={{ padding: "16px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <img src="/brand-logo.png" alt="West Slope Farm & Ranch" style={{ height: 56, width: "auto", display: "block" }} />
          <span className="tag" style={{ borderColor: "currentColor", background: "transparent", color: "#D6CEC3", fontSize: "13px", padding: "2px 10px", border: "2px solid #B3ABA9" }}>FRONT COUNTER</span>
        </div>
        <div className="font-label tnum text-[16px]">
          {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </div>
        {store.lastDone && (
          <button
            className="btn btn-ghost"
            style={{ color: "#ffffff", border: "2px solid #3A332D", height: 48, borderRadius: 8 }}
            onClick={() => store.undoLastDone()}
          >
            <Undo2 size={16} strokeWidth={2} /> Undo last done
          </button>
        )}
      </header>

      {/* Incoming weigh notification — impossible to miss, never blocks the next order. */}
      {store.notifications.length > 0 && (
        <div style={{ position: "sticky", top: 0, zIndex: 1000, display: "flex", flexDirection: "column", gap: 10 }}>
          {store.notifications.map((n) => {
            const order = orderForNotification(n.customerNumber);
            return (
              <div key={n.id} className="card" style={{ padding: 20, borderLeft: "6px solid #862835", background: "#FAF7F2", boxShadow: "0 10px 25px rgba(0,0,0,0.15)", margin: "12px 16px 0 16px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "var(--color-ink)" }}>
                    Weigh-in ready — {notificationName(n.customerNumber)}
                  </div>
                  <button
                    className="icon-btn"
                    aria-label="Dismiss notification"
                    onClick={() => dismissNotification(n.id)}
                    style={{ padding: 4 }}
                  >
                    <X size={18} strokeWidth={2} />
                  </button>
                </div>
                <div style={{ marginTop: 10, fontSize: 15, color: "var(--color-ink-soft)" }}>
                  {n.lines.map((line) => (
                    <div key={`${n.id}-${line.feedNumber}`} style={{ marginBottom: 6 }}>
                      {feedName(line.feedNumber)} — {line.netLb} lbs
                    </div>
                  ))}
                  {n.lines.length > 0 && (
                    <div style={{ marginTop: 6, fontWeight: 700, color: "var(--color-ink)" }}>
                      Total feed so far: {n.lines.reduce((s, l) => s + l.netLb, 0)} lbs
                    </div>
                  )}
                </div>
                {order && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: "2px solid var(--color-line)", fontSize: 13, color: "var(--color-ink-soft)" }}>
                    Captured lines are also on the Weigh-ins tab.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}


      <main className="max-w-[1180px] mx-auto" style={{ padding: 24, display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
        <div className="seg" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {["orders", "scheduled", "weighins", "settings"].map((key) => {
            const active = activeSection === key;
            const labels: Record<string, string> = { orders: "New order", scheduled: "Scheduled", weighins: "Weigh-ins", settings: "Settings" };
            return (
              <button
                key={key}
                className={`seg-btn ${active ? "active" : ""}`}
                style={{ flex: 1, minWidth: 0, height: 64 }}
                onClick={() => setActiveSection(key as any)}
              >
                {labels[key]}
              </button>
            );
          })}
        </div>

        {activeSection === "orders" && (
          <section className="card" style={{ padding: 24, borderLeft: "6px solid #862835" }}>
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
            <div style={{ background: "#FAF7F2", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 16 }}>
              <VoiceEntry onOrderReady={handleVoiceReady} />
            </div>
            {sentCard && (
              <div style={{ marginBottom: 16, padding: "12px 16px", background: "#ffffff", border: "2px solid var(--color-line)", borderLeft: "6px solid var(--color-success)", borderRadius: 8, color: "var(--color-success)", fontSize: 16 }}>
                {sentCard}
              </div>
            )}
            <div style={{ background: "#FAF7F2", border: "2px solid var(--color-line)", borderRadius: 8, padding: 16, marginBottom: 16 }}>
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

        {activeSection === "scheduled" && (
          <section className="card" style={{ padding: 24, borderLeft: "6px solid #862835" }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 16px" }}>Scheduled deliveries</h2>
            <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>Deliveries go out on Tuesday. They show on the board at {store.settings.tuesdayShowTime}.</p>
            {store.scheduled.length === 0 ? (
              <div className="empty-state">
                No deliveries scheduled for Tuesday yet.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {store.scheduled.map((order) => (
                  <div key={order.id} className="card" style={{ padding: 16, display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "start", borderLeft: "4px solid #862835" }}>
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

        {activeSection === "weighins" && (
          <section className="card" style={{ padding: 24, borderLeft: "6px solid #862835" }}>
            <h2 className="font-sans text-[24px] font-bold" style={{ margin: "0 0 16px" }}>Weigh-ins</h2>
            <p style={{ fontSize: 14, color: "var(--color-ink-soft)", margin: "0 0 16px" }}>Read-only view of captured weigh results per customer.</p>
            {store.orders.length === 0 ? (
              <div className="empty-state">
                No orders yet.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {store.orders.map((order) => {
                  // Captured lines live ON THE ORDER (receiveWeighResult writes
                  // them there), not in the notification: dismissing the banner
                  // must not wipe the per-customer view. An order counts as
                  // weighed when the back has sent a net for it.
                  const hasCapture = order.netLb !== undefined && order.netLb > 0;
                  const displayName = order.customerName === `Customer ${order.customerNumber}` ? `Customer ${order.customerNumber}` : `${order.customerName} #${order.customerNumber}`;
                  return (
                    <div key={order.id} className="card" style={{ padding: 16, display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "start", borderLeft: "4px solid #862835" }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                          <div style={{ fontWeight: 700, fontSize: 15, color: "var(--color-ink)" }}>{displayName}</div>
                          {hasCapture && <span className="tag" style={{ background: "#FAF7F2", border: "2px solid var(--color-line)", color: "#862835" }}>WEIGHED</span>}
                        </div>
                        <div style={{ marginTop: 10, fontSize: 13, color: "var(--color-ink-soft)" }}>
                          {order.lines.map((line) => (
                            <div key={`${line.feedNumber}`} style={{ marginBottom: 4 }}>
                              {feedName(line.feedNumber)} — {line.qtyLb} lbs
                            </div>
                          ))}
                          {hasCapture && (
                            <div style={{ marginTop: 6, fontWeight: 700, color: "var(--color-ink)" }}>
                              Total feed so far: {order.netLb} lbs
                            </div>
                          )}
                        </div>
                        {!hasCapture && (
                          <div style={{ marginTop: 10, fontSize: 13, color: "var(--color-ink-soft)" }}>
                            Waiting on the back - no weigh-in yet.
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeSection === "settings" && (
          <section className="card" style={{ padding: 24, borderLeft: "6px solid #862835" }}>
            <SettingsPanel />
          </section>
        )}
      </main>

      <footer style={{ padding: "16px 24px", fontSize: 12, color: "var(--color-ink-soft)", borderTop: "2px solid var(--color-line)", marginTop: 24, background: "#f4efea" }}>
        (970) 874-7689 · 551 W Fifth St, Delta, CO · Prices and feed names are placeholders · <a href="/privacy" style={{ color: "inherit", textDecoration: "underline" }}>Privacy</a>
      </footer>
    </div>
  );
}
