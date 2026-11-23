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
  PackageCheck
} from 'lucide-react'

function formatMoney(cents: number): string {
  return money(cents)
}

function orderDisplayName(order: Order): string {
  const name = order.customerName
  if (name && name !== `Customer ${order.customerNumber}`) {
    return `${name} #${order.customerNumber}`
  }
  return `Customer ${order.customerNumber}`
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
    <div className="min-h-screen bg-paper text-ink font-sans antialiased">
      <div className="max-w-[430px] mx-auto px-4 pb-8">
        {/* Header */}
        <header className="flex items-center justify-between py-4 border-b-2 border-line">
          <div className="flex items-center gap-3">
            <img src="/brand-logo.png" alt="West Slope Farm & Ranch" width={120} className="h-auto" />
            <span className="tag tag-waiting">PHONE REMOTE</span>
          </div>
          <span className="text-xs font-medium text-ink">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </header>

        {/* Status summary */}
        <section className="mt-6">
          <div className="card" style={{ padding: 16, borderBottom: '3px solid var(--color-maroon)' }}>
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="tnum text-2xl font-bold text-ink">{waiting.length + ready.length}</span>
                <span className="text-[13px] font-label text-ink-soft uppercase">to pull</span>
              </div>
              <div className="w-[3px] h-12 bg-line mx-4" />
              <div className="flex flex-col">
                <span className="tnum text-2xl font-bold text-ink">{done.length}</span>
                <span className="text-[13px] font-label text-ink-soft uppercase">done</span>
              </div>
            </div>
            {store.lastDone && (
              <div className="mt-4 flex w-full">
                <button
                  onClick={handleUndo}
                  className="btn btn-secondary w-full"
                  style={{ height: 56, whiteSpace: "normal", textAlign: "left", borderWidth: '2px' }}
                >
                  <Undo2 className="w-4 h-4 text-ink" />
                  Undo: {orderDisplayName(store.lastDone)} marked done by mistake?
                </button>
              </div>
            )}
          </div>
        </section>

        {/* To Pull orders */}
        <section className="mt-6">
          <h2 className="text-lg font-bold text-ink mb-3">To Pull</h2>
          {waiting.length === 0 ? (
            <div className="empty-state" style={{ padding: 24, background: 'var(--color-cream-dark)', border: '2px solid var(--color-line)' }}>
              No orders to pull.
            </div>
          ) : (
            waiting.map(order => (
              <article key={order.id} className="card mb-3" style={{ padding: 16, borderBottom: '3px solid var(--color-maroon)', borderLeft: '6px solid var(--color-maroon)' }}>
                <div className="flex justify-between items-start mb-2">
                  <div>
                    <span className="text-[18px] font-bold text-ink">{orderDisplayName(order)}</span>
                  </div>
                </div>
                <p className="text-[15px] text-ink-soft mb-2">
                  Feed {order.lines.map((l) => `${l.feedNumber} · ${l.feedName}`).join(", ")} &mdash; {orderTotalLb(order)} lbs
                </p>
                <p className="tnum text-[14px] font-semibold text-ink mb-3">
                  {formatMoney(orderCost(order))}
                </p>
                {order.delivery || isMissed(order) ? (
                  <div className="flex gap-2 mb-3">
                    {order.delivery && (
                      <span className="tag tag-delivery">
                        <Truck className="w-3 h-3 mr-1" />
                        Delivery
                      </span>
                    )}
                    {isMissed(order) && (
                      <span className="tag tag-attention">
                        <Clock className="w-3 h-3 mr-1" />
                        Missed &mdash; {order.ageMin} min
                      </span>
                    )}
                  </div>
                ) : null}
                <button
                  onClick={() => handleMarkDone(order.id)}
                  disabled={order.status === 'done'}
                  className="btn btn-primary w-full"
                  style={{ height: 64, borderWidth: '2px' }}
                >
                  Mark done
                </button>
                {store.lastDone?.id === order.id && (
                  <div className="mt-3 card" style={{ borderLeft: '6px solid var(--color-success)', borderRadius: 8, padding: 16, borderBottom: '3px solid var(--color-success)' }}>
                    <p className="text-sm text-success">Marked done &mdash; {orderDisplayName(order)}. Undo?</p>
                    <button
                      onClick={handleUndo}
                      className="link-quiet"
                    >
                      Undo
                    </button>
                  </div>
                )}
              </article>
            ))
          )}
        </section>

        {/* Done orders */}
        <section className="mt-6">
          <h2 className="text-lg font-bold text-ink mb-3">Done</h2>
          {done.length === 0 ? (
            <div className="empty-state" style={{ padding: 24, background: 'var(--color-cream-dark)', border: '2px solid var(--color-line)' }}>
              Nothing done yet today.
            </div>
          ) : (
            done.map(order => (
              <article key={order.id} className="card mb-3" style={{ padding: 16, borderBottom: '3px solid var(--color-maroon)' }}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-success" />
                    <span className="text-ink">{orderDisplayName(order)} &middot; {orderTotalLb(order)} lbs &middot; done {order.doneMinAgo ?? 0} min ago</span>
                  </div>
                  <button
                    onClick={() => handleBringBack(order.id)}
                    className="btn-ghost"
                    style={{ height: 40, whiteSpace: "nowrap", flexShrink: 0, borderWidth: '2px' }}
                  >
                    Bring back
                  </button>
                </div>
              </article>
            ))
          )}
        </section>

        {/* Ready now */}
        <section className="mt-6">
          <h2 className="text-lg font-bold text-ink mb-3">Done</h2>
          {ready.length === 0 ? (
            <div className="empty-state" style={{ padding: 24, background: 'var(--color-cream-dark)', border: '2px solid var(--color-line)' }}>
              No orders ready.
            </div>
          ) : (
            ready.map(order => (
              <article key={order.id} className="card mb-3" style={{ padding: 16, borderLeft: '6px solid #2E7D32', borderBottom: '3px solid #2E7D32' }}>
                <div className="flex justify-between items-start mb-2">
                  <span className="text-[18px] font-bold text-ink">{orderDisplayName(order)}</span>
                  <PackageCheck className="w-4 h-4 text-success" />
                </div>
                <p className="text-[15px] text-ink-soft mb-3">
                  Feed {order.lines.map((l) => `${l.feedNumber} · ${l.feedName}`).join(", ")} &mdash; {orderTotalLb(order)} lbs
                </p>
                <button
                  onClick={() => handleMarkDone(order.id)}
                  className="btn btn-primary w-full"
                  style={{ height: 64, borderWidth: '2px' }}
                >
                  Mark done
                </button>
              </article>
            ))
          )}
        </section>

        {/* Bottom note */}
        <footer className="mt-8 text-center border-t-2 border-line pt-4">
          <p className="text-[12px] text-ink-soft mb-2">Changes here update the TV board right away.</p>
          <p className="text-[12px] text-ink">(970) 874-7689 &middot; 551 W Fifth St, Delta, CO</p>
          <p className="text-[12px] text-ink-soft mt-2"><a href="/privacy" className="link-quiet">Privacy</a></p>
        </footer>
      </div>
    </div>
  )
}
