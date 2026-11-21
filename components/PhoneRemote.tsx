'use client'

import { useStore } from '../lib/store'
import {
  Order,
  orderTotalLb,
  orderCost,
  money,
  isMissed
} from '../lib/data'
import {
  CheckCircle2,
  Undo2,
  Truck,
  Clock,
  Bell,
  PackageCheck
} from 'lucide-react'

function formatMoney(cents: number): string {
  return money(cents)
}

function minutesAgo(ts: number): number {
  return Math.floor((Date.now() - ts) / 60000)
}

export default function PhoneRemote() {
  const store = useStore()

  const waiting = store.orders.filter(o => o.status === 'incoming' || o.status === 'weighing')
  const ready = store.orders.filter(o => o.status === 'ready')
  const done = store.orders.filter(o => o.status === 'done')

  const handleMarkDone = (id: string) => {
    store.setStatus(id, 'done')
  }

  const handleBringBack = (id: string) => {
    store.setStatus(id, 'ready')
  }

  const handleUndo = () => {
    store.undoLastDone()
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#2B2622] font-sans antialiased">
      <div className="max-w-[430px] mx-auto px-16 pb-16">
        {/* Header */}
        <header className="flex items-center justify-between py-12 px-4">
          <div>
            <h1 className="text-xl font-bold text-[#2B2622] tracking-tight">WEST SLOPE</h1>
            <span className="inline-block mt-1 text-xs font-medium uppercase tracking-wider text-[#5A534C] bg-[#E3DCD6] px-3 py-0.5 rounded-full">Phone Remote</span>
          </div>
          <div className="flex items-center gap-4">
            <Bell className="w-5 h-5 text-[#5A534C]" />
            <span className="text-xs font-medium text-[#2B2622]">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
        </header>

        {/* Status summary */}
        <section className="mt-16">
          <div className="rounded-8 border border-[#E3DCD6] bg-white p-4 shadow-sm">
            <p className="text-sm font-semibold text-[#2B2622]">
              {waiting.length} waiting &middot; {ready.length} ready
            </p>
            {store.lastDone && (
              <div className="mt-4 flex items-center gap-2">
                <Undo2 className="w-4 h-4 text-[#862835]" />
                <button
                  onClick={handleUndo}
                  className="flex items-center gap-2 rounded-6 border border-[#E3DCD6] bg-white px-3 py-1.5 text-xs font-semibold text-[#862835] hover:bg-[#F8F4EF] transition-colors"
                >
                  Undo: Customer {store.lastDone.customerNumber} marked done by mistake?
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Incoming orders */}
        <section className="mt-12">
          <h2 className="text-sm font-semibold text-[#2B2622] mb-4">Incoming orders</h2>
          {waiting.length === 0 ? (
            <p className="text-sm text-[#5A534C]">No incoming orders.</p>
          ) : (
            waiting.map(order => (
              <article key={order.id} className="rounded-8 border border-[#E3DCD6] bg-white p-4 shadow-sm mb-3">
                <div className="flex justify-between items-start mb-1">
                  <span className="text-lg font-bold text-[#2B2622]">Customer {order.customerNumber}</span>
                  {order.delivery && (
                    <span className="inline-flex items-center gap-1 rounded-6 border border-[#D9A441] bg-[#FDF7EC] px-2.5 py-0.5 text-[10px] font-bold text-[#8C5E1E] uppercase tracking-tighter">
                      <Truck className="w-3 h-3" />
                      Delivery
                    </span>
                  )}
                </div>
                <p className="text-sm text-[#5A534C] mb-2">
                  Feed {order.lines.map((l) => `${l.feedNumber} · ${l.feedName}`).join(", ")} &mdash; {orderTotalLb(order)} lbs
                </p>
                <p className="text-xs text-[#5A534C] mb-3">
                  {formatMoney(orderCost(order))}
                </p>
                {isMissed(order) && (
                  <span className="inline-flex items-center gap-1 rounded-6 border border-[#B7791F] bg-[#FDF6E7] px-2.5 py-0.5 text-[10px] font-bold text-[#7C5215] uppercase tracking-tighter">
                    <Clock className="w-3 h-3" />
                    Missed &mdash; {order.ageMin} min
                  </span>
                )}
                <button
                  onClick={() => handleMarkDone(order.id)}
                  disabled={order.status === 'done'}
                  className="w-full rounded-6 border border-transparent bg-[#862835] px-4 py-[20px] text-center text-[17px] font-semibold text-white hover:bg-[#70222D] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {order.status === 'weighing' ? 'Mark weighed & done' : 'Mark done'}
                </button>
                {store.lastDone?.id === order.id && (
                  <div className="mt-3 rounded-6 border border-[#2E7D32] bg-[#F0F7F0] px-3 py-2 text-xs font-medium text-[#2E7D32]">
                    Marked done &mdash; Customer {order.customerNumber}. Undo?
                    <button
                      onClick={handleUndo}
                      className="ml-2 underline underline-offset-2 font-bold text-[#2E7D32]"
                    >
                      Undo
                    </button>
                  </div>
                )}
              </article>
            ))
          )}
        </section>

        {/* Completed orders */}
        <section className="mt-12">
          <h2 className="text-sm font-semibold text-[#2B2622] mb-4">Completed</h2>
          {done.length === 0 ? (
            <p className="text-sm text-[#5A534C]">Nothing done yet today.</p>
          ) : (
            done.map(order => (
              <article key={order.id} className="flex items-center justify-between rounded-8 border border-[#E3DCD6] bg-[#F8F4EF] px-3 py-2.5 mb-3 opacity-80">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-3 h-3 text-[#2E7D32]" />
                  <span className="text-sm text-[#2B2622]">Customer {order.customerNumber} &middot; {orderTotalLb(order)} lbs &middot; done {order.doneMinAgo ?? 0} min ago</span>
                </div>
                <button
                  onClick={() => handleBringBack(order.id)}
                  className="rounded-6 border border-[#E3DCD6] bg-white px-2.5 py-1 text-xs font-semibold text-[#5A534C] hover:bg-[#F8F4EF] transition-colors"
                >
                  Bring back
                </button>
              </article>
            ))
          )}
        </section>

        {/* Ready now */}
        <section className="mt-12">
          <h2 className="text-sm font-semibold text-[#2B2622] mb-4">Ready now</h2>
          {ready.length === 0 ? (
            <p className="text-sm text-[#5A534C]">No orders ready.</p>
          ) : (
            ready.map(order => (
              <article key={order.id} className="rounded-8 border border-[#E3DCD6] bg-white p-4 shadow-sm mb-3">
                <div className="flex justify-between items-start mb-1">
                  <span className="text-lg font-bold text-[#2B2622]">Customer {order.customerNumber}</span>
                  <PackageCheck className="w-4 h-4 text-[#2E7D32]" />
                </div>
                <p className="text-sm text-[#5A534C] mb-3">
                  Feed {order.lines.map((l) => `${l.feedNumber} · ${l.feedName}`).join(", ")} &mdash; {orderTotalLb(order)} lbs
                </p>
                <button
                  onClick={() => handleMarkDone(order.id)}
                  className="w-full rounded-6 border border-transparent bg-[#862835] px-4 py-[20px] text-center text-[17px] font-semibold text-white hover:bg-[#70222D] transition-colors"
                >
                  Mark done
                </button>
              </article>
            ))
          )}
        </section>

        {/* Bottom note */}
        <footer className="mt-20 text-center">
          <p className="text-xs text-[#5A534C] mb-2">Changes here update the TV board right away.</p>
          <p className="text-xs text-[#2B2622]">(970) 874-7689 &middot; 551 W Fifth St, Delta, CO</p>
        </footer>
      </div>
    </div>
  )
}