import Link from "next/link";
import Shell from "../blog/Shell";
import {
  WA_NUMBER, PHONE_DISPLAY, PHONE_TEL, EMAIL, LEGAL_NAME, BRAND, PROPRIETOR, ADDRESS_LINES, FSSAI,
} from "../business";
import "../blog/blog.css";

// Plain text, no database calls: built once and served static.

const ASK_HREF = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
  "Hi Navera, I have a question."
)}`;

export const metadata = {
  title: "Contact us | Navera Fresh Paneer",
  description:
    "How to reach Navera Fresh: WhatsApp, phone, email and our address.",
};

export default function ContactPage() {
  return (
    <Shell waNumber={WA_NUMBER}>
      <nav className="bl-top" aria-label="Back to ordering">
        <Link className="bl-back" href="/">
          <span aria-hidden="true">←</span> Back to ordering
        </Link>
      </nav>

      <article className="bl-article bl-legal">
        <header>
          <h1>Contact us</h1>
          <p className="bl-intro">
            The quickest way to reach us is WhatsApp. For an order, please
            include your order number (it starts with NAV).
          </p>
        </header>

        <section>
          <h2>WhatsApp and phone</h2>
          <p>
            <a href={`tel:${PHONE_TEL}`}>{PHONE_DISPLAY}</a>
          </p>
          <a
            className="bl-btn"
            href={ASK_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            Message us on WhatsApp
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </section>

        <section>
          <h2>Email</h2>
          <p>
            <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
          </p>
        </section>

        <section>
          <h2>Address</h2>
          <p>
            {LEGAL_NAME} ({BRAND})
            <br />
            Proprietor: {PROPRIETOR}
          </p>
          <address className="bl-address">
            {ADDRESS_LINES.map((line) => (
              <span key={line}>
                {line}
                <br />
              </span>
            ))}
          </address>
          <p>FSSAI Lic. No. {FSSAI}</p>
        </section>

        <section>
          <h2>Our policies</h2>
          <ul>
            <li><Link href="/terms">Terms of use</Link></li>
            <li><Link href="/refunds">Refund and cancellation policy</Link></li>
            <li><Link href="/delivery">Delivery policy</Link></li>
            <li><Link href="/privacy">Privacy policy</Link></li>
            <li><Link href="/delete-account">Delete your account</Link></li>
          </ul>
        </section>
      </article>
    </Shell>
  );
}
