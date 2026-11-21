"use client";

import { useEffect, useState } from "react";
import { useStore } from "../lib/store";
import { Order, orderTotalLb, orderCost, money, isMissed } from "../lib/data";
import { Truck, Clock, CheckCircle2, AlertTriangle, Bell } from "lucide-react";

export default function TvBoard() {
  const store = useStore();
  const [now, setNow] = useState(new Date());
  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const orders = store.orders;
  const clock = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const date = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

  const byStatus = (status: Order["status"]) => orders.filter((o: Order) => o.status === status);
  const waiting = byStatus("incoming").length + byStatus("weighing").length;
  const readyCount = byStatus("ready").length;

  const feedTotals: Record<number, number> = {};
  orders.forEach((o: Order) => {
    if (o.status === "done") return;
    for (const line of o.lines) {
      feedTotals[line.feedNumber] = (feedTotals[line.feedNumber] ?? 0) + line.qtyLb;
    }
  });
  const aggregateLine =
    "Today so far: " +
    Object.entries(feedTotals)
      .map(([feed, lbs]) => `Feed ${feed} × ${lbs} lbs`)
      .join(" · ");

  const completed = orders
    .filter((o: Order) => o.status === "done")
    .slice(-10)
    .reverse();

  const statusColors: Record<string, string> = {
    incoming: "#B3ABA9",
    weighing: "#A63A44",
    ready: "#7BC47F",
  };

  return (
    <main
      style={{
        backgroundColor: "#141210",
        color: "#FAF7F2",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        padding: "16px 48px 16px",
        fontFamily: '"Roboto, system-ui, sans-serif"',
      }}
    >
      <div style={{ marginBottom: 12 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 24,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: "22px", color: "#B3ABA9" }}>
              WEST SLOPE FARM & RANCH — DELTA, CO
            </span>
            <h1
              style={{
                fontFamily: "'Roboto Slab', Georgia, serif",
                fontSize: "52px",
                fontWeight: 700,
                letterSpacing: "-0.02em",
                margin: 0,
                color: "#FAF7F2",
              }}
            >
              ORDERS — TODAY
            </h1>
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 24, flexWrap: "wrap", justifyContent: "flex-end" }}>
            <div style={{ textAlign: "right" }}>
              <div
                style={{
                  fontSize: "40px",
                  fontWeight: 700,
                  fontFamily: '"Roboto, system-ui, sans-serif"',
                  lineHeight: 1,
                }}
              >
                {clock}
              </div>
              <div style={{ fontSize: "28px", color: "#B3ABA9", marginTop: 4 }}>{date}</div>
            </div>
            <div
              style={{
                backgroundColor: "#211C19",
                border: "1px solid #3A332D",
                borderRadius: 8,
                padding: "10px 16px",
                fontSize: "22px",
                color: "#FAF7F2",
                display: "flex",
                gap: 10,
                alignItems: "center",
              }}
            >
              <span>{waiting} waiting</span> <span style={{ color: "#B3ABA9" }}>·</span> <span>{readyCount} ready</span>
            </div>
          </div>
        </div>
        {!online && (
          <div
            style={{
              marginTop: 16,
              backgroundColor: "#211C19",
              border: "1px solid #3A332D",
              borderRadius: 8,
              padding: "10px 16px",
              fontSize: "22px",
              color: "#E57373",
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <AlertTriangle size={20} strokeWidth={2} />
            OFFLINE — showing last known board
          </div>
        )}
      </div>

      <div style={{ display: "flex", gap: 32, flexWrap: "nowrap", flex: "1 1 auto", minHeight: 0, overflow: "hidden" }}>
        {(
          [
            { title: "TO PULL", status: "incoming", color: "#B3ABA9" },
            { title: "FILLING NOW", status: "weighing", color: "#A63A44" },
            { title: "READY", status: "ready", color: "#7BC47F" },
          ] as { title: string; status: Order["status"]; color: string }[]
        ).map((col) => {
          const colOrders = byStatus(col.status);
          return (
            <section key={col.status} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h2
                  style={{
                    fontFamily: '"Montserrat, Roboto, sans-serif"',
                    fontSize: "28px",
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    margin: 0,
                    color: "#FAF7F2",
                  }}
                >
                  {col.title}
                </h2>
                <span
                  style={{
                    backgroundColor: "#5F1D26",
                    color: "#FAF7F2",
                    fontSize: "22px",
                    fontWeight: 700,
                    padding: "2px 10px",
                    borderRadius: 6,
                  }}
                >
                  {colOrders.length}
                </span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 16, minHeight: 0 }}>
                {colOrders.map((o: Order) => (
                  <article
                    key={o.id}
                    style={{
                      backgroundColor: "#211C19",
                      border: "1px solid #3A332D",
                      borderLeft: `6px solid ${col.color}`,
                      borderRadius: 8,
                      padding: 16,
                      display: "flex",
                      flexDirection: "column",
                      gap: 12,
                      minWidth: 0,
                      animation: o.acknowledged === false ? "flashPulse 1.2s ease-in-out 2 forwards" : "none",
                    }}
                    className={o.acknowledged === false ? "new-flash" : undefined}
                  >
                    {o.delivery && (
                      <div
                        style={{
                          backgroundColor: "#E4B95B",
                          color: "#2B2622",
                          fontSize: "22px",
                          fontWeight: 700,
                          padding: "8px 12px",
                          borderRadius: 6,
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          width: "fit-content",
                        }}
                      >
                        <Truck size={20} strokeWidth={2} /> DELIVERY
                      </div>
                    )}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                      <div style={{ fontSize: "40px", fontWeight: 700, color: "#FAF7F2" }}>
                        Customer {o.customerNumber}
                      </div>
                      {o.status === "ready" && (
                        <span
                          style={{
                            backgroundColor: "#7BC47F",
                            color: "#141210",
                            fontSize: "22px",
                            fontWeight: 700,
                            padding: "2px 10px",
                            borderRadius: 6,
                          }}
                        >
                          READY
                        </span>
                      )}
                    </div>
                    {o.lines.map((line) => (
                      <div key={line.feedNumber} style={{ fontSize: "28px", fontWeight: 500, color: "#FAF7F2" }}>
                        Feed {line.feedNumber} · {line.feedName} — {line.qtyLb} lbs
                      </div>
                    ))}
                    {o.fullWeightLb && (
                      <div style={{ fontSize: "52px", fontWeight: 700, color: "#FAF7F2", display: "flex", alignItems: "baseline", gap: 8 }}>
                        Full Weight <span>{o.fullWeightLb}</span> <span style={{ fontSize: "28px", fontWeight: 500, color: "#B3ABA9" }}>lbs</span>
                      </div>
                    )}
                    <div style={{ fontSize: "22px", color: "#B3ABA9", display: "flex", gap: 16, flexWrap: "wrap" }}>
                      <span>in {o.ageMin} min</span>
                      <span>{money(orderCost(o))}</span>
                    </div>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                      {isMissed(o) && (
                        <span
                          style={{
                            backgroundColor: "#E3B341",
                            color: "#2B2622",
                            fontSize: "22px",
                            fontWeight: 700,
                            padding: "2px 10px",
                            borderRadius: 6,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <AlertTriangle size={16} strokeWidth={2} /> MISSED — {o.ageMin ?? 0} min
                        </span>
                      )}
                      {o.acknowledged === false && (
                        <>
                          <span
                            style={{
                              backgroundColor: "#A63A44",
                              color: "#FAF7F2",
                              fontSize: "22px",
                              fontWeight: 700,
                              padding: "2px 10px",
                              borderRadius: 6,
                            }}
                          >
                            NEW
                          </span>
                          <span style={{ fontSize: "22px", color: "#B3ABA9" }}>Tap Acknowledge on the front tablet</span>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10, flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: "22px", color: "#B3ABA9" }}>
          <CheckCircle2 size={18} strokeWidth={2} /> COMPLETED — tap to bring back on the phone remote
        </div>
        <div
          style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            alignItems: "center",
            color: "#B3ABA9",
            fontSize: "22px",
          }}
        >
          {completed.map((o: Order) => (
            <span
              key={o.id}
              style={{
                backgroundColor: "#211C19",
                border: "1px solid #3A332D",
                borderRadius: 6,
                padding: "4px 10px",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              Customer {o.customerNumber} · {orderTotalLb(o)} lbs · done {o.doneMinAgo ?? 0} min ago
            </span>
          ))}
        </div>
      </div>

      <div style={{ marginTop: 16, fontSize: "22px", color: "#B3ABA9" }}>
        {aggregateLine}
      </div>

      <footer style={{ marginTop: 48, fontSize: "22px", color: "#B3ABA9" }}>
        (970) 874-7689 · 551 W Fifth St, Delta, CO
      </footer>

      <style>
        {`
          @keyframes flashPulse {
            0% { border-color: #A63A44; box-shadow: 0 0 0 0 rgba(166, 58, 68, 0.6); }
            50% { border-color: #5F1D26; box-shadow: 0 0 0 6px rgba(166, 58, 68, 0.35); }
            100% { border-color: #A63A44; box-shadow: 0 0 0 0 rgba(166, 58, 68, 0); }
          }
          .new-flash { animation: flashPulse 1.2s ease-in-out 2 forwards; }
          @media (prefers-reduced-motion: reduce) {
            .new-flash { animation: none; }
          }
        `}
      </style>
    </main>
  );
}