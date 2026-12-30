import Link from "next/link";
import { FACEBOOK_URL, INSTAGRAM_URL } from "./business";

const icon = {
  width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
};
const newTab = { target: "_blank", rel: "noopener noreferrer" };

// Navera's Facebook and Instagram, then the small links that sit beside the FSSAI line on every customer-facing
// page, so the policies and the delete-account page can be found from
// anywhere. Plain links, no JavaScript of their own. They wrap onto a second
// line on a narrow phone; each stays a 44px tap target (see .legal-links).
export default function FooterLinks() {
  return (
    <>
      <nav className="social-links" aria-label="Follow Navera">
        <span>Follow us</span>
        <a href={FACEBOOK_URL} {...newTab}>
          <svg {...icon}><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" /></svg>
          Facebook<span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a href={INSTAGRAM_URL} {...newTab}>
          <svg {...icon}><rect x="2" y="2" width="20" height="20" rx="5" /><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" /><path d="M17.5 6.5h.01" /></svg>
          Instagram<span className="sr-only"> (opens in a new tab)</span>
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
