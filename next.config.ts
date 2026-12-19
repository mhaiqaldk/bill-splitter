import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

/**
 * Only our own files may run or be contacted, and no other site may show Patungan in a frame.
 * Inline scripts stay allowed because Next puts its page data in them (pages are static, so no nonces).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Lets a phone on the same Wi-Fi load the dev server (dev only, ignored in production).
  allowedDevOrigins: ["10.100.11.0"],
  cacheComponents: true,
  // Tells the browser whether live links are set up (a yes/no only; the keys stay on the server).
  env: {
    NEXT_PUBLIC_LIVE_ENABLED: process.env.DATABASE_URL ? "1" : "",
  },
  partialPrefetching: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "microphone=(), geolocation=()" },
        ],
      },
      {
        // The service worker must never be cached, so app updates reach phones.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
