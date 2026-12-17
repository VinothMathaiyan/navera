import Link from "next/link";
import Shell from "../blog/Shell";
import Decide from "../Decide";
import { WA_NUMBER, PHONE_DISPLAY, EMAIL, BRAND } from "../business";
import "../blog/blog.css";

// Plain text, no database calls: built once and served static. Communities,
// delivery days, the cutoff and any delivery charge all live in the database
// and are deliberately not quoted here, so this page cannot go stale. No
// delivery time is promised: the time is agreed on WhatsApp (see CLAUDE.md,
// "Delivery time: no fixed window is promised to customers").

export const metadata = {
  title: "Delivery policy | Navera Fresh Paneer",
  description:
    "Where and when Navera Fresh delivers fresh paneer in Chennai, and what happens if you are not home.",
};

export default function DeliveryPage() {
  return (
    <Shell waNumber={WA_NUMBER}>
      <nav className="bl-top" aria-label="Back to ordering">
        <Link className="bl-back" href="/">
          <span aria-hidden="true">←</span> Back to ordering
        </Link>
      </nav>

      <article className="bl-article bl-legal">
        <header>
          <h1>Delivery policy</h1>
          <p className="bl-updated">Last updated: 17 December 2026</p>
          <p className="bl-intro">
            {BRAND} paneer is prepared after your order is placed, from milk
            and fresh lemon only, and brought to your door in Chennai.
          </p>
        </header>

        <section>
          <h2>Where we deliver</h2>
          <ul>
            <li>
              To the apartment communities in Chennai listed when you order.
            </li>
            <li>
              If your address is not on the list, choose &ldquo;Other&rdquo;
              and give your address. We will confirm on WhatsApp whether we can
              deliver there.
            </li>
          </ul>
        </section>

        <section>
          <h2>When we deliver</h2>
          <ul>
            <li>
              We deliver on the delivery days shown when you order. You pick
              the day.
            </li>
            <li>
              Orders must be placed before the cutoff shown when you order.
            </li>
            <li>
              The delivery days and the cutoff can change, so please check them
              each time you order.
            </li>
            <li>
              We will confirm the delivery time with you on WhatsApp.
            </li>
          </ul>
        </section>

        <section>
          <h2>Delivery charge</h2>
          <p>
            If there is a delivery charge, it is shown in your order summary
            before you place the order.
          </p>
        </section>

        <section>
          <h2>If you are not home</h2>
          <p>
            We will call or message you on the number you gave us.{" "}
            <Decide>
              do we try again later or another day, and is the order still
              charged?
            </Decide>
          </p>
        </section>

        <section>
          <h2>If something is wrong</h2>
          <p>
            If your paneer arrives damaged, spoiled or is not what you ordered,
            see our{" "}
            <Link href="/refunds">refund and cancellation policy</Link>.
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
