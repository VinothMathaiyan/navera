import AdminDashboard from "./AdminDashboard";
import "./admin.css";

export const dynamic = "force-dynamic";

// "Add to Home screen" (round 3, 2026-12-11). The manifest and icons live in
// public/admin-app/ and are linked from THIS page only, so the customer pages
// are not installable and keep their own theme colour. start_url and scope are
// /admin; display is standalone, so the home-screen icon opens full screen.
// The icons are the existing logo centred on its own cream (#F8F6F0), rendered
// from public/Logo.png without altering that file.
export const metadata = {
  title: "Navera Admin",
  // Nothing here should ever be indexed, even though it's behind a login.
  robots: { index: false, follow: false },
  manifest: "/admin-app/manifest.webmanifest",
  applicationName: "Navera Admin",
  appleWebApp: { capable: true, title: "Navera Admin", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/admin-app/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/admin-app/apple-touch-icon.png", sizes: "180x180" }],
  },
};

// The admin header's green (--green), not the customer page's cream.
export const viewport = {
  themeColor: "#123D28",
  width: "device-width",
  initialScale: 1,
};

export default function Page() {
  return <AdminDashboard />;
}
