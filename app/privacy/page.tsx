import Link from 'next/link'

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-white text-ink font-sans flex flex-col">
      {/* Pass 87 (§101): the page was a bare column of text on white —
          the only screen in the app with no site identity. It now
          opens with the store logo and closes with the same footer
          line the TV, front, and phone screens carry, so a customer
          arriving from the footer Privacy link still knows where
          they are. No new borders or rules — logo and type only. */}
      <header className="px-6 md:px-12 pt-6 md:pt-10">
        <img src="/brand-logo.png" alt="West Slope Farm & Ranch" style={{ height: 44, width: "auto", display: "block" }} />
      </header>

      <section className="max-w-2xl mx-auto px-6 md:px-12 py-10 flex-1 w-full">
        <h1 className="text-3xl font-display text-[#7a1f2b] mb-6">Privacy — West Slope Farm & Ranch Delta</h1>

        <p className="mb-4 leading-relaxed">
          West Slope Farm & Ranch Delta, 551 W 5th St, Delta, CO. Phone: (970) 874-7689.
        </p>

        <h2 className="text-xl font-display text-[#7a1f2b] mt-8 mb-3">What we keep</h2>
        <p className="mb-4 leading-relaxed">
          The dashboard stores customer names and customer numbers, orders, and weigh captures. That data stays on the store's own devices — it is local-first and does not leave the store.
        </p>

        <h2 className="text-xl font-display text-[#7a1f2b] mt-8 mb-3">Sharing and selling</h2>
        <p className="mb-4 leading-relaxed">
          Nothing is sold or shared with anyone without the store owner's say-so.
        </p>

        <h2 className="text-xl font-display text-[#7a1f2b] mt-8 mb-3">Feed names and prices</h2>
        <p className="mb-4 leading-relaxed">
          Feed names and prices in the app come from the store's own price list, set in Settings on the front tablet.
        </p>

        <p className="mt-10 text-sm text-ink-soft">
          Questions? Call (970) 874-7689 or stop by 551 W 5th St, Delta, CO.
        </p>

        <p className="mt-6">
          <Link href="/" className="text-[#7a1f2b] underline">Back to dashboard</Link>
        </p>
      </section>

      <footer style={{ padding: "12px 24px", fontSize: 12, color: "var(--color-ink-soft)", background: "var(--color-paper)" }}>
        (970) 874-7689 · 551 W 5th St, Delta, CO · © 2026 West Slope Farm &amp; Ranch Delta · Developed by Kropf Technologies
      </footer>
    </main>
  )
}
