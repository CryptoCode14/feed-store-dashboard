import type { NextConfig } from "next";
import withSerwist from "@serwist/next";

const nextConfig: NextConfig = {
  // Static export: the Pi fallback copy serves these files with no Node server.
  output: "export",
  // Pass 24 (§39): the Pi serves the export with plain python http.server,
  // which never resolves extensionless URLs — /privacy 404d there because
  // the export emitted privacy.html. trailingSlash emits privacy/index.html,
  // which the dumb server serves at /privacy/ (and redirects /privacy to).
  // Vercel serves the same clean URL unchanged.
  trailingSlash: true,
  images: { unoptimized: true },
};

export default withSerwist({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  reloadOnOnline: false,
  // Pass 46 (§61): reloadOnOnline defaults to true in @serwist/next, and
  // withSerwist injects a global `online` -> location.reload() listener
  // into the app bundle (sw-entry) whether or not the app uses the
  // SerwistProvider — the app registers the worker by hand in
  // app/layout.tsx, but the injected listener was live anyway. A spurious
  // `online` event during an offline navigation (measured: the worker
  // serves the navigation from cache, the listener reloads the
  // still-current board page, the reload wins the race and the privacy
  // navigation never commits) made the offline-privacy e2e test flake
  // ~1 in 3. It would also reload the front tablet mid-order-entry when
  // the Wi-Fi genuinely returns — the exact harm Pass 45 (§60) ruled out
  // when it declined to enable reloadOnOnline. Off.
})(nextConfig);
