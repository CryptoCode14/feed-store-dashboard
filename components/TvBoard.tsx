"use client";

import { useEffect, useState } from "react";
import { useStore } from "../lib/store";
import { Order, orderTotalLb, orderCost, money, isMissed } from "../lib/data";
import { Truck, CheckCircle2, AlertTriangle } from "lucide-react";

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

  const aggregateParts = Object.entries(feedTotals)
    .map(([feed, lbs]) => `Feed ${feed} × ${lbs} lbs`)
    .join(" · ");

  const completed = orders
    .filter((o: Order) => o.status === "done")
    .slice(-10)
    .reverse();

  return (
    <main className="bg-night text-paper font-sans flex flex-col h-screen overflow-hidden px-12 py-4">
      <div className="mb-3">
        <div className="flex items-center justify-between gap-8 flex-wrap">
          <div className="flex items-center gap-8">
            <img
              src="/brand-logo.png"
              alt="West Slope Farm & Ranch"
              width={200}
              height={110}
              className="block h-auto"
            />
            <h1 className="text-[64px] font-display font-bold tracking-tight text-[#FAF7F2] leading-none">
              ORDERS — TODAY
            </h1>
          </div>
          <div className="flex items-baseline gap-8 flex-wrap">
            <div className="text-right">
              <div className="text-[40px] font-bold tnum leading-none">{clock}</div>
              <div className="mt-1 text-[28px] text-taupe">{date}</div>
            </div>
            <div className="bg-night-card border border-night-line rounded-full px-4 py-2 flex items-center gap-4 tnum text-[22px] font-sans text-paper">
              <span>{waiting} waiting</span>
              <span className="text-taupe">·</span>
              <span>{readyCount} ready</span>
            </div>
          </div>
        </div>
        {!online && (
          <div className="mt-4 bg-night-card border border-night-line rounded-full px-8 py-3 flex items-center gap-2 text-[#E3B341] text-[22px] font-sans">
            <AlertTriangle size={18} strokeWidth={2} />
            OFFLINE — showing last known board
          </div>
        )}
      </div>

      <div className="flex gap-8 flex-nowrap flex-1 min-w-0 overflow-hidden">
        {(
          [
            { title: "TO PULL", status: "incoming", color: "#B3ABA9" },
            { title: "FILLING NOW", status: "weighing", color: "#A63A44" },
            { title: "READY", status: "ready", color: "#7BC47F" },
          ] as { title: string; status: Order["status"]; color: string }[]
        ).map((col) => {
          const colOrders = byStatus(col.status);
          return (
            <section key={col.status} className="flex flex-1 flex-col gap-6 min-w-0">
              <div className="flex items-center gap-3">
                <div className="w-6 h-[6px] rounded-t-sm" style={{ backgroundColor: col.color }} />
                <h2 className="text-[28px] font-label font-bold tracking-wide uppercase text-paper">{col.title}</h2>
                <span className="rounded-full px-3 py-1 tnum text-[22px] font-label font-bold text-[#141210]" style={{ backgroundColor: col.color }}>
                  {colOrders.length}
                </span>
              </div>
              <div className="flex flex-col gap-6 min-h-0">
                {colOrders.map((o: Order) => (
                  <article
                    key={o.id}
                    className={`card-tv flex flex-col gap-3 ${o.acknowledged === false ? "new-flash" : ""}`}
                    style={{ borderLeft: `6px solid ${col.color}` }}
                  >
                    {o.delivery && (
                      <div className="tag tag-tv tag-delivery flex items-center gap-2 w-fit">
                        <Truck size={18} strokeWidth={2} />
                        DELIVERY
                      </div>
                    )}
                    <div className="flex justify-between items-baseline gap-3 flex-wrap">
                      <div className="text-[40px] font-bold tnum text-paper">
                        Customer {o.customerNumber}
                      </div>
                      {o.status === "ready" && (
                        <span className="tag tag-tv tag-success text-tnum">READY</span>
                      )}
                    </div>
                    {o.lines.map((line) => (
                      <div key={line.feedNumber} className="text-[30px] font-medium text-paper">
                        Feed {line.feedNumber} · {line.feedName} — <span className="tnum">{line.qtyLb}</span> lbs
                      </div>
                    ))}
                    {o.fullWeightLb && (
                      <div className="flex flex-col gap-1">
                        <span className="font-label text-taupe uppercase text-[20px] tracking-wider">
                          Full Weight
                        </span>
                        <div className="flex items-baseline gap-2">
                          <span className="text-[64px] font-bold tnum text-paper">{o.fullWeightLb}</span>
                          <span className="text-[28px] font-medium text-taupe">lbs</span>
                        </div>
                      </div>
                    )}
                    <div className="mt-3 flex gap-6 flex-wrap text-[22px] text-taupe">
                      <span>in {o.ageMin} min</span>
                      <span className="tnum">{money(orderCost(o))}</span>
                    </div>
                    <div className="flex gap-3 flex-wrap mt-1">
                      {isMissed(o) && (
                        <span className="tag tag-tv tag-attention text-tnum flex items-center gap-2 font-label">
                          <AlertTriangle size={16} strokeWidth={2} />
                          MISSED — {o.ageMin ?? 0} min
                        </span>
                      )}
                      {o.acknowledged === false && (
                        <span className="text-[22px] text-taupe font-sans">
                          Tap Acknowledge on the front tablet
                        </span>
                      )}
                    </div>
                  </article>
                ))}
                {colOrders.length === 0 && (
                  <div className="empty-state tv flex h-full flex-col items-center justify-center gap-2 text-taupe font-sans">
                    No orders waiting
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <div className="mt-4 flex flex-col gap-4 flex-shrink-0">
        <div className="flex items-center gap-2 text-[22px] text-taupe font-sans">
          <CheckCircle2 size={18} strokeWidth={2} />
          COMPLETED — tap to bring back on the phone remote
        </div>
        <div className="flex gap-3 flex-wrap items-center text-[22px] text-taupe font-sans">
          {completed.map((o: Order) => (
            <article
              key={o.id}
              className="bg-night-card border border-night-line rounded-8 px-4 py-3 flex items-center gap-3"
            >
              <CheckCircle2 size={16} strokeWidth={2} className="text-[#7BC47F]" />
              <span className="tnum text-[#FAF7F2]">
                Customer {o.customerNumber} · {orderTotalLb(o)} lbs · done {o.doneMinAgo ?? 0} min ago
              </span>
            </article>
          ))}
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <div className="text-[20px] font-label font-semibold uppercase tracking-widest text-taupe">
          TODAY SO FAR
        </div>
        <div className="text-[28px] font-bold text-[#FAF7F2] tnum font-display">
          {aggregateParts}
        </div>
      </div>

      <footer className="mt-6 text-[22px] text-taupe font-sans tnum">
        (970) 874-7689 · 551 W Fifth St, Delta, CO
      </footer>
    </main>
  );
}
