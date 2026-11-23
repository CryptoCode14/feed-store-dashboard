import Link from 'next/link'

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[#fdf8f4] text-slate-900 font-sans p-6 md:p-12">
      <section className="max-w-2xl mx-auto">
        <h1 className="text-3xl font-display text-[#862835] mb-6">Privacy — West Slope Farm & Ranch Delta</h1>

        <p className="mb-4 leading-relaxed">
          West Slope Farm & Ranch Delta, 551 W Fifth St, Delta, CO. Phone: (970) 874-7689.
        </p>

        <h2 className="text-xl font-display text-[#862835] mt-8 mb-3">What we keep</h2>
        <p className="mb-4 leading-relaxed">
          The dashboard stores customer names and customer numbers, orders, and weigh captures. That data stays on the store's own devices — it is local-first and does not leave the store.
        </p>

        <h2 className="text-xl font-display text-[#862835] mt-8 mb-3">Sharing and selling</h2>
        <p className="mb-4 leading-relaxed">
          Nothing is sold or shared with anyone without the store owner's say-so.
        </p>

        <h2 className="text-xl font-display text-[#862835] mt-8 mb-3">Feed names and prices</h2>
        <p className="mb-4 leading-relaxed">
          Feed names and prices shown in the app are placeholders only.
        </p>

        <p className="mt-10 text-sm text-slate-600">
          Questions? Call (970) 874-7689 or stop by 551 W Fifth St, Delta, CO.
        </p>

        <p className="mt-6">
          <Link href="/" className="text-[#862835] underline">Back to dashboard</Link>
        </p>
      </section>
    </main>
  )
}
