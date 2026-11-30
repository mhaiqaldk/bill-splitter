import type { NextConfig } from "next";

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
