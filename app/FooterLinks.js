import Link from "next/link";

// The small links that sit beside the FSSAI line on every customer-facing
// page, so the policies and the delete-account page can be found from
// anywhere. Plain links, no JavaScript of their own. They wrap onto a second
// line on a narrow phone; each stays a 44px tap target (see .legal-links).
export default function FooterLinks() {
  return (
    <nav className="legal-links" aria-label="Policies">
      <Link href="/privacy">Privacy</Link>
      <Link href="/terms">Terms</Link>
      <Link href="/refunds">Refunds</Link>
      <Link href="/delivery">Delivery</Link>
      <Link href="/contact">Contact</Link>
      <Link href="/delete-account">Delete account</Link>
    </nav>
  );
}
