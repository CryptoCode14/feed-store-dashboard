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
  const openOrders = [...byStatus("incoming"), ...byStatus("weighing"), ...byStatus("ready")].sort((a, b) => b.ageMin - a.ageMin);
  const doneOrders = byStatus("done");

  const customerLabel = (o: Order) =>
    o.customerName === `Customer ${o.customerNumber}` ? `Customer ${o.customerNumber}` : `${o.customerName} #${o.customerNumber}`;

  return (
    <main className="bg-night text-paper font-sans flex flex-col h-screen overflow-hidden px-12 py-1">
      <header className="flex items-center justify-between gap-8 mb-3 border-b-4 border-b-oxblood pb-2">
        <div className="flex items-center gap-6">
          <img
            src="/brand-logo.png"
            alt="West Slope Farm & Ranch"
            width={120}
            height={66}
            className="block h-auto"
          />
          <h1 className="text-[48px] font-display font-black tracking-tight text-[#FAF7F2] leading-none">
            ORDERS — TODAY
          </h1>
        </div>
        <div className="flex items-baseline gap-8">
          <div className="text-right">
            <div className="text-[60px] font-black tnum leading-none">{clock}</div>
            <div className="mt-1 text-[24px] text-taupe">{date}</div>
          </div>
        </div>
      </header>

      <div className="flex gap-8 flex-nowrap flex-1 min-w-0 overflow-hidden">
        <section className="flex flex-1 flex-col gap-3 min-w-0">
          <div className="flex items-center gap-3 border-b-4 border-b-oxblood pb-1">
            <div className="w-6 h-[6px] rounded-t-sm" style={{ backgroundColor: "#B3ABA9" }} />
            <h2 className="text-[40px] font-label font-black tracking-wide uppercase text-paper">TO PULL</h2>
            <span className="rounded-full px-4 py-1 tnum text-[32px] font-label font-bold text-[#141210]" style={{ backgroundColor: "#B3ABA9" }}>
              {openOrders.length}
            </span>
          </div>
          <div className="flex flex-col gap-2 min-h-0 overflow-y-auto">
            {openOrders.map((o: Order) => (
              <article
                key={o.id}
                className="card-tv flex flex-col gap-1 border-b-4 border-b-night"
                style={{ borderLeft: `6px solid ${o.status === "ready" ? "#7BC47F" : "#B3ABA9"}`, padding: "9px 16px" }}
              >
                <div className="flex items-baseline gap-3">
                  <div className="text-[52px] font-black tnum text-paper leading-none truncate flex-1 min-w-0">
                    {customerLabel(o)}
                  </div>
                  {o.delivery && (
                    <span className="tag tag-delivery flex items-center gap-2 shrink-0 border-2 border-oxblood" style={{ fontSize: 24, padding: "4px 12px" }}>
                      <Truck size={20} strokeWidth={2} />
                      DELIVERY
                    </span>
                  )}
                  {isMissed(o) && (
                    <span className="tag tag-attention text-tnum flex items-center gap-2 font-label shrink-0 border-2 border-oxblood" style={{ fontSize: 24, padding: "4px 12px" }}>
                      <AlertTriangle size={20} strokeWidth={2} />
                      MISSED
                    </span>
                  )}
                </div>
                {o.lines.map((line, i) => (
                  <div key={line.feedNumber} className="text-[32px] font-medium text-paper leading-none">
                    {line.feedName} — <span className="tnum">{line.qtyLb}</span> lbs{i === o.lines.length - 1 && o.lines.length > 1 ? ` · Total ${orderTotalLb(o)} lbs` : ""}
                  </div>
                ))}
                <div className="flex gap-6 flex-wrap text-[22px] text-taupe">
                  <span>in {o.ageMin} min</span>
                </div>
              </article>
            ))}
            {openOrders.length === 0 && (
              <div className="empty-state tv flex h-full flex-col items-center justify-center gap-2 text-taupe font-sans">
                No orders waiting
              </div>
            )}
          </div>
        </section>

        <section className="flex flex-1 flex-col gap-3 min-w-0">
          <div className="flex items-center gap-3 border-b-4 border-b-oxblood pb-1">
            <div className="w-6 h-[6px] rounded-t-sm" style={{ backgroundColor: "#7BC47F" }} />
            <h2 className="text-[40px] font-label font-black tracking-wide uppercase text-paper">DONE</h2>
            <span className="rounded-full px-4 py-1 tnum text-[32px] font-label font-bold text-[#141210]" style={{ backgroundColor: "#7BC47F" }}>
              {doneOrders.length}
            </span>
          </div>
          <div className="flex flex-col gap-3 min-h-0 overflow-y-auto">
            {doneOrders.map((o: Order) => (
              <article
                key={o.id}
                className="card-tv flex flex-col gap-1 border-b-4 border-b-night"
                style={{ borderLeft: "6px solid #7BC47F", padding: "12px 16px" }}
              >
                <div className="flex justify-between items-baseline gap-3 flex-wrap">
                  <div className="text-[40px] font-black tnum text-paper leading-none truncate w-full">
                    {customerLabel(o)}
                  </div>
                </div>
                <div className="text-[32px] font-medium text-paper leading-none">
                  {o.lines.map((line) => (
                    <span key={line.feedNumber}>{line.feedName} — <span className="tnum">{line.qtyLb}</span> lbs</span>
                  ))}
                </div>
                <div className="text-[28px] text-taupe">
                  done {o.doneMinAgo ?? 0} min ago
                </div>
              </article>
            ))}
            {doneOrders.length === 0 && (
              <div className="empty-state tv flex h-full flex-col items-center justify-center gap-2 text-taupe font-sans">
                No orders done
              </div>
            )}
          </div>
        </section>
      </div>

      <footer className="mt-1 text-[20px] text-taupe font-sans tnum border-t-4 border-t-oxblood pt-1">
        (970) 874-7689 · 551 W Fifth St, Delta, CO
      </footer>
    </main>
  );
}
