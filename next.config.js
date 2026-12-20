const fs = require("fs");
const path = require("path");

// The customer app (public/app/, copied from navera-app by `npm run sync-app`) is the home page.
// "/" serves public/app/index.html with the address staying "/". The app asks for its files at the
// root (/config.js, /wallet.js, /vendor/…, /icon-192.png …), so each top-level entry of public/app is
// also served from the root. Those are `fallback` rewrites: they only apply when no page or file of
// this site has that path, so /admin, /my/<token>, /order, /terms, /blog/* and the rest are untouched.
const APP_DIR = path.join(__dirname, "public", "app");
const appEntries = fs.existsSync(APP_DIR)
  ? fs.readdirSync(APP_DIR, { withFileTypes: true }).filter((e) => e.name !== "index.html")
  : [];
// config.js is written at build time (scripts/app-config.mjs), so it may not exist yet when this runs
if (!appEntries.some((e) => e.name === "config.js")) appEntries.push({ name: "config.js", isDirectory: () => false });

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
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
