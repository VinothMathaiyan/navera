import Shell from "../blog/Shell";
import "../blog/blog.css";

// Plain text, no database calls: the page is built once and served static.
// The WhatsApp number is written here rather than read from settings for that
// reason; it is the same number settings.whatsapp_number holds.
const WA_NUMBER = "916385911104";
const ASK_HREF =
  "https://wa.me/916385911104?text=Please%20delete%20my%20Navera%20Fresh%20account.";

export const metadata = {
  title: "Delete your account | Navera Fresh Paneer",
  description:
    "How to delete your Navera Fresh account: in the app, or by asking us on WhatsApp or email.",
};

export default function DeleteAccountPage() {
  return (
    <Shell waNumber={WA_NUMBER}>
      <nav className="bl-top" aria-label="Back to ordering">
        <a className="bl-back" href="/">
          <span aria-hidden="true">←</span> Back to ordering
        </a>
      </nav>

      <article className="bl-article bl-legal">
        <header>
          <h1>Delete your Navera Fresh account</h1>
        </header>

        <section>
          <h2>Option 1: In the app</h2>
          <p>Open the Navera Fresh app → Account → Delete account.</p>
        </section>

        <section>
          <h2>Option 2: Ask us</h2>
          <p>
            Tap the button below to message us on WhatsApp from the mobile
            number on your account. We will delete your account within 7 days
            and confirm on WhatsApp.
          </p>
          <a
            className="bl-btn"
            href={ASK_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            Ask on WhatsApp
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <p className="bl-after-btn">
            Or email{" "}
            <a href="mailto:jesinth.nalini@gmail.com">jesinth.nalini@gmail.com</a>{" "}
            from any address and include your mobile number.
          </p>
        </section>

        <section>
          <h2>What gets deleted</h2>
          <p>
            Your name, flat, email, date of birth, weekly plan, ratings,
            requests, notification details, messages, the name on your UPI
            account if you gave it, and sign-in.
          </p>
        </section>

        <section>
          <h2>What we keep</h2>
          <p>
            Past order numbers, amounts and wallet records, without your name,
            for our accounts.
          </p>
        </section>

        <section>
          <h2>Before you delete</h2>
          <ul>
            <li>Any order still on its way must be delivered or cancelled first.</li>
            <li>Any amount due must be paid first.</li>
            <li>If you have money in your wallet, we will refund it first.</li>
            <li>If we are still checking a payment from you, we finish that first.</li>
          </ul>
        </section>
      </article>
    </Shell>
  );
}
