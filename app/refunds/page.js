import Link from "next/link";
import Shell from "../blog/Shell";
import { WA_NUMBER, PHONE_DISPLAY, EMAIL, BRAND } from "../business";
import "../blog/blog.css";

// Plain text, no database calls: built once and served static. The cutoff
// time lives in settings and is deliberately not quoted here.

const CANCEL_HREF = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
  "Hi Navera, I would like to cancel my order NAV-"
)}`;

export const metadata = {
  title: "Refund and cancellation policy | Navera Fresh Paneer",
  description:
    "How to cancel a Navera Fresh order, how a cancelled order is refunded (wallet, UPI or cash), how the Navera wallet works, and what to do if something is wrong with your paneer.",
};

export default function RefundsPage() {
  return (
    <Shell waNumber={WA_NUMBER}>
      <nav className="bl-top" aria-label="Back to ordering">
        <a className="bl-back" href="/">
          <span aria-hidden="true">←</span> Back to ordering
        </a>
      </nav>

      <article className="bl-article bl-legal">
        <header>
          <h1>Refund and cancellation policy</h1>
          <p className="bl-updated">Last updated: 22 December 2026</p>
          <p className="bl-intro">
            {BRAND} paneer is prepared after you order, so we buy the milk for
            your order once it is placed. This page explains when you can
            cancel and how refunds work.
          </p>
        </header>

        <section>
          <h2>Cancelling before the cutoff</h2>
          <p>
            Cancelling is free before the cutoff shown when you order. Message
            us on WhatsApp with your order number (it starts with NAV) and we
            will cancel it.
          </p>
          <a
            className="bl-btn"
            href={CANCEL_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            Cancel on WhatsApp
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </section>

        <section>
          <h2>Cancelling after the cutoff</h2>
          <p>
            After the cutoff, an order can no longer be cancelled, because the
            milk is already planned for your order. Message us on WhatsApp and
            we&apos;ll try to help.
          </p>
        </section>

        <section>
          <h2>Refunds for a cancelled order</h2>
          <ul>
            <li>If you had not paid yet, there is nothing to refund.</li>
            <li>
              If you paid from your Navera wallet, the money goes back to your
              wallet.
            </li>
            <li>
              If you paid by UPI or cash, message us on WhatsApp to cancel, and
              we&apos;ll refund you within 7 days.
            </li>
          </ul>
        </section>

        <section>
          <h2>If something is wrong with your paneer</h2>
          <p>
            If your paneer arrives damaged, spoiled, or is not what you
            ordered, please tell us on WhatsApp within 12 hours of delivery,
            with your order number and a photo.
          </p>
          <p>
            We will replace it at your next delivery or refund it to your
            Navera wallet, whichever you prefer.
          </p>
        </section>

        <section>
          <h2>Your Navera wallet</h2>
          <ul>
            <li>Wallet money can only be used for Navera products.</li>
            <li>
              It cannot be transferred to another person or withdrawn as cash.
            </li>
            <li>
              If you want your unused balance back, message us on WhatsApp and
              we will refund it to your bank within 7 working days of your
              request.
            </li>
          </ul>
        </section>

        <section>
          <h2>If you are not home</h2>
          <p>
            See <Link href="/delivery">our delivery policy</Link>.
          </p>
        </section>

        <section>
          <h2>Contact</h2>
          <p>
            WhatsApp or phone {PHONE_DISPLAY} · Email{" "}
            <a href={`mailto:${EMAIL}`}>{EMAIL}</a>. More on our{" "}
            <Link href="/contact">contact page</Link>.
          </p>
        </section>
      </article>
    </Shell>
  );
}
