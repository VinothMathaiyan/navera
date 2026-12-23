import Link from "next/link";
import Shell from "../blog/Shell";
import {
  WA_NUMBER, PHONE_DISPLAY, EMAIL, LEGAL_NAME, BRAND, PROPRIETOR, ADDRESS_LINES, FSSAI,
} from "../business";
import "../blog/blog.css";

// Plain text, no database calls: built once and served static. The cutoff,
// delivery days and prices live in settings/products and are deliberately not
// quoted here, so this page cannot go stale when they change.

export const metadata = {
  title: "Terms of use | Navera Fresh Paneer",
  description:
    "The terms for ordering fresh paneer from Navera Fresh through our website or app.",
};

export default function TermsPage() {
  return (
    <Shell waNumber={WA_NUMBER}>
      <nav className="bl-top" aria-label="Back to ordering">
        <a className="bl-back" href="/">
          <span aria-hidden="true">←</span> Back to ordering
        </a>
      </nav>

      <article className="bl-article bl-legal">
        <header>
          <h1>Terms of use</h1>
          <p className="bl-updated">Last updated: 22 December 2026</p>
          <p className="bl-intro">
            These are the terms for ordering from {BRAND} through our website
            or app. We have kept them short and plain. By placing an order, you
            agree to them.
          </p>
        </header>

        <section>
          <h2>Who we are</h2>
          <p>
            {BRAND} is a brand of {LEGAL_NAME}, a sole proprietorship owned by{" "}
            {PROPRIETOR}.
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
          <p>
            You can reach us on WhatsApp or phone at {PHONE_DISPLAY}, or by
            email at <a href={`mailto:${EMAIL}`}>{EMAIL}</a>. More on our{" "}
            <Link href="/contact">contact page</Link>.
          </p>
        </section>

        <section>
          <h2>What we sell</h2>
          <p>
            Fresh paneer, prepared after your order is placed. We do not keep
            stock. It is made from milk and fresh lemon only: no vinegar, no
            preservatives, no additives.
          </p>
          <p>
            The packs and prices on offer are the ones shown when you order.
            The price you see in your order summary is the price you pay.
          </p>
        </section>

        <section>
          <h2>Placing an order</h2>
          <ul>
            <li>
              Choose your packs, a delivery day and your delivery address, then
              place the order. You will get an order number starting with NAV.
            </li>
            <li>
              Orders must be placed before the cutoff shown when you order. The
              cutoff and the delivery days can change, so please check them each
              time.
            </li>
            <li>
              We may message you on WhatsApp to confirm your order or your
              address.
            </li>
            <li>
              Please give a correct name, mobile number and address. We use them
              only to prepare and deliver your order (see our{" "}
              <Link href="/privacy">privacy policy</Link>).
            </li>
          </ul>
        </section>

        <section>
          <h2>Your account</h2>
          <p>
            Your mobile number is your account. Keep your sign-in code and any
            private order link we give you to yourself, as anyone who has them
            can see your orders.
          </p>
        </section>

        <section>
          <h2>Paying</h2>
          <ul>
            <li>Pay after delivery, by UPI or cash, or</li>
            <li>pay in the app by UPI, when the app offers it, or</li>
            <li>pay from your Navera wallet in the app.</li>
          </ul>
          <p>
            An order is paid once we receive the money. If you pay to our UPI
            ID and tap &ldquo;I&rsquo;ve paid&rdquo;, we check it and then mark
            the order paid.
          </p>
          <p>
            Navera wallet money can only be used for Navera products. It cannot
            be transferred to another person or withdrawn as cash. If you want
            your unused balance back, message us on WhatsApp and we will refund
            it within 7 days. Details are on our{" "}
            <Link href="/refunds">refund and cancellation policy</Link>.
          </p>
        </section>

        <section>
          <h2>Refer &amp; Earn</h2>
          <ul>
            <li>
              You and your friend each get the reward shown in the app after
              your friend&apos;s first order is delivered and paid.
            </li>
            <li>
              The reward comes off an order placed in the app or on this
              website. It does not apply to orders placed on WhatsApp.
            </li>
            <li>It cannot be exchanged for cash.</li>
          </ul>
        </section>

        <section>
          <h2>Cancelling, refunds and delivery</h2>
          <p>
            How to cancel, how refunds work and what happens if something goes
            wrong are on our{" "}
            <Link href="/refunds">refund and cancellation policy</Link>. Where
            and when we deliver is on our{" "}
            <Link href="/delivery">delivery policy</Link>.
          </p>
        </section>

        <section>
          <h2>Deleting your account</h2>
          <p>
            In the app: Account → Delete account. Or ask us on WhatsApp, and we
            will do it within 7 days. See{" "}
            <Link href="/delete-account">how to delete your account</Link>.
          </p>
        </section>

        <section>
          <h2>Your rights</h2>
          <p>
            Nothing in these terms takes away any right you have under Indian
            consumer law.
          </p>
        </section>

        <section>
          <h2>Law and disputes</h2>
          <p>
            These terms are governed by the laws of India. If we have a
            disagreement, please talk to us first on WhatsApp. If it cannot be
            settled, it will be heard by the courts in
            Villupuram, Tamil Nadu.
          </p>
        </section>

        <section>
          <h2>Changes</h2>
          <p>
            If we change these terms, we will update this page and the date
            above. The terms on this page when you place an order are the ones
            that apply to that order.
          </p>
        </section>
      </article>
    </Shell>
  );
}
