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
})(nextConfig);
