import "./globals.css";

const TITLE = "Navera Fresh Paneer — Prepared after your order";
const DESCRIPTION =
  "From free-roaming cared cows, around 150 km away from Chennai. Milk and fresh lemon, nothing else. Prepared after your order and delivered fresh to your door.";

// The link preview (WhatsApp, Facebook, X and others) for every page of this site. A page with its own
// title or description still shows this image. The home page is the app's index.html, which gets the
// same tags from scripts/sync-app.mjs. public/og-image.png: the logo on its cream, 1200 x 630.
export const metadata = {
  metadataBase: new URL("https://naverafresh.in"),
  icons: { icon: "/favicon.ico", apple: "/apple-touch-icon.png" },
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Navera Fresh",
    url: "https://naverafresh.in",
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Navera Fresh Paneer logo" }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/og-image.png"],
  },
};

export const viewport = {
  // Matches the masthead, which is now the logo's cream rather than the old
  // dark green — a green browser bar above a cream page reads as a mistake.
  themeColor: "#F8F6F0",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600;1,9..144,500&family=Instrument+Sans:wght@400;500;600;700&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
