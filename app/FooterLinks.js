import Link from "next/link";
import { FACEBOOK_URL, INSTAGRAM_URL } from "./business";

const icon = { width: 28, height: 28, viewBox: "0 0 24 24", "aria-hidden": true };
const newTab = { target: "_blank", rel: "noopener noreferrer" };

// Navera's Facebook and Instagram, then the small links that sit beside the FSSAI line on every customer-facing
// page, so the policies and the delete-account page can be found from
// anywhere. Plain links, no JavaScript of their own. They wrap onto a second
// line on a narrow phone; each stays a 44px tap target (see .legal-links).
export default function FooterLinks() {
  return (
    <>
      <nav className="social-links" aria-label="Follow Navera">
        <a href={FACEBOOK_URL} aria-label="Navera on Facebook (opens in a new tab)" {...newTab}>
          <svg {...icon}><circle cx="12" cy="12" r="11" fill="#fff"/><path fill="#0866FF" d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>
        </a>
        <a href={INSTAGRAM_URL} aria-label="Navera on Instagram (opens in a new tab)" {...newTab}>
          <svg {...icon}><defs><radialGradient id="nv-ig" cx="0.27" cy="1.07" r="1.2"><stop offset="0" stopColor="#FFDD55"/><stop offset="0.12" stopColor="#FFDD55"/><stop offset="0.42" stopColor="#FF543E"/><stop offset="0.68" stopColor="#C837AB"/><stop offset="1" stopColor="#5B51D8"/></radialGradient></defs><rect width="24" height="24" rx="6" fill="url(#nv-ig)"/><rect x="4.6" y="4.6" width="14.8" height="14.8" rx="4.4" fill="none" stroke="#fff" strokeWidth="1.7"/><circle cx="12" cy="12" r="3.5" fill="none" stroke="#fff" strokeWidth="1.7"/><circle cx="16.3" cy="7.7" r="1.05" fill="#fff"/></svg>
        </a>
      </nav>
      <nav className="legal-links" aria-label="Policies">
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/refunds">Refunds</Link>
        <Link href="/delivery">Delivery</Link>
        <Link href="/contact">Contact</Link>
        <Link href="/delete-account">Delete account</Link>
      </nav>
    </>
  );
}
