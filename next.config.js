const fs = require("fs");
const path = require("path");

// The customer app (public/app/, copied from navera-app by `npm run sync-app`) is the home page.
// "/" serves public/app/index.html with the address staying "/". The app asks for its files at the
// root (/config.js, /wallet.js, /vendor/…, /icon-192.png …), so each top-level entry of public/app is
// also served from the root. Those are `fallback` rewrites: they only apply when no page or file of
// this site has that path, so /admin, /my/<token>, /terms, /blog/* and the rest are untouched.
const APP_DIR = path.join(__dirname, "public", "app");
const appEntries = fs.existsSync(APP_DIR)
  ? fs.readdirSync(APP_DIR, { withFileTypes: true }).filter((e) => e.name !== "index.html")
  : [];
// config.js is written at build time (scripts/app-config.mjs), so it may not exist yet when this runs
if (!appEntries.some((e) => e.name === "config.js")) appEntries.push({ name: "config.js", isDirectory: () => false });

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  // The old order form at /order closed on 2026-12-22. Old links land on the home page (the app); Next
  // carries the query string across, so /order?ref=ABC opens /?ref=ABC and the referral code is kept.
  // Not permanent, so browsers don't remember it if /order is ever used again.
  async redirects() {
    return [{ source: "/order", destination: "/", permanent: false }];
  },
  // Basic headers on every page and file. frame-ancestors 'self' stops other sites framing the pages
  // (the admin and the app included); nothing else is restricted by the CSP yet.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [{ source: "/", destination: "/app/index.html" }],
      afterFiles: [],
      fallback: appEntries.map((e) =>
        e.isDirectory()
          ? { source: `/${e.name}/:path*`, destination: `/app/${e.name}/:path*` }
          : { source: `/${e.name}`, destination: `/app/${e.name}` }
      ),
    };
  },
};
