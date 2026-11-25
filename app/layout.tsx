import type { Metadata, Viewport } from "next";
import { Roboto, Roboto_Slab, Montserrat } from "next/font/google";
import "./globals.css";
import { StoreProvider } from "../lib/store";

const roboto = Roboto({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-roboto" });
const robotoSlab = Roboto_Slab({ subsets: ["latin"], weight: ["700"], variable: "--font-roboto-slab" });
const montserrat = Montserrat({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-montserrat" });

export const metadata: Metadata = {
  title: "West Slope Farm & Ranch — Order Board",
  description:
    "Delta County's feed & supply store. Order board and scale capture for the front counter, back room TV, and phone remote.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Feed Board",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#7a1f2b",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${roboto.variable} ${robotoSlab.variable} ${montserrat.variable}`}>
      <head>
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/icon-180.png" />
        <link rel="apple-touch-icon" sizes="152x152" href="/icons/icon-152.png" />
        <link rel="apple-touch-icon" sizes="167x167" href="/icons/icon-167.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Feed Board" />
      </head>
      <body>
        <StoreProvider>{children}</StoreProvider>
        {/* Pass 45 (§60): warm the runtime cache on the first visit only.
            The first navigation happens before the worker controls the page,
            so it is never runtime-cached; without the warm-up fetch, an
            offline reload after a single visit loses the board and serves
            offline.html even though the worker is installed and every asset
            is precached. The controller check is read at parse time, not
            after registration resolves: by then the worker may already have
            activated and claimed the page, which would wrongly skip the
            warm-up. The fetch waits for control, not just for ready:
            navigator.serviceWorker.ready resolves when the worker is active,
            but the claim lands after that (measured: the first warm-up fired
            with no controller in place and sailed straight past the worker,
            served from the HTTP cache, nothing cached). controllerchange is
            the signal that this page is actually controlled. On later visits
            a controller already exists, so the navigation itself went through
            the worker and warmed the cache. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `if ('serviceWorker' in navigator) { var swFirstVisit = !navigator.serviceWorker.controller; window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').then(function () { if (swFirstVisit) { var warm = function () { fetch(window.location.href).catch(function () {}); }; if (navigator.serviceWorker.controller) { warm(); } else { navigator.serviceWorker.addEventListener('controllerchange', function onChange() { navigator.serviceWorker.removeEventListener('controllerchange', onChange); warm(); }); } } }).catch(function () {}); }); }`,
          }}
        />
      </body>
    </html>
  );
}
