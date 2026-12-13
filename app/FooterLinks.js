import Link from "next/link";

// The two small links that sit beside the FSSAI line on every customer-facing
// page, so the privacy policy and the delete-account page can be found from
// anywhere. Plain links, no JavaScript of their own.
export default function FooterLinks() {
  return (
    <nav className="legal-links" aria-label="Privacy">
      <Link href="/privacy">Privacy</Link>
      <Link href="/delete-account">Delete account</Link>
    </nav>
  );
}
