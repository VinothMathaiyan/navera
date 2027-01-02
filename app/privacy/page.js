import Link from "next/link";
import Shell from "../blog/Shell";
import "../blog/blog.css";

// Plain text, no database calls: the page is built once and served static.
// The WhatsApp number is written here rather than read from settings for that
// reason; it is the same number settings.whatsapp_number holds.
const WA_NUMBER = "916385911104";

export const metadata = {
  title: "Privacy policy | Navera Fresh Paneer",
  description:
    "What Navera Fresh collects when you order, why, who can see it, and how to delete your account.",
};

export default function PrivacyPage() {
  return (
    <Shell waNumber={WA_NUMBER}>
      <nav className="bl-top" aria-label="Back to ordering">
        <a className="bl-back" href="/">
          <span aria-hidden="true">←</span> Back to ordering
        </a>
      </nav>

      <article className="bl-article bl-legal">
        <header>
          <h1>Privacy policy</h1>
          <p className="bl-updated">Last updated: 2 January 2027</p>
          <p className="bl-intro">
            Navera Fresh makes fresh paneer to order and delivers it to
            apartment communities in Chennai. This page explains what we
            collect when you order through our website or app, why, and what
            you can do about it.
          </p>
        </header>

        <section>
          <h2>Who we are</h2>
          <p>
            Navera Fresh, Koliyanur, Viluppuram, Tamil Nadu. FSSAI Lic. No.
            22426358000260.
          </p>
          <p>
            Contact: WhatsApp{" "}
            <a
              href={`https://wa.me/${WA_NUMBER}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              +91 63859 11104
              <span className="sr-only"> (opens in a new tab)</span>
            </a>{" "}
            · Email:{" "}
            <a href="mailto:jesinth.nalini@gmail.com">jesinth.nalini@gmail.com</a>
          </p>
        </section>

        <section>
          <h2>What we collect</h2>
          <ul>
            <li>Your name and mobile number.</li>
            <li>
              Your apartment community, block and flat number, and any delivery
              note you add.
            </li>
            <li>If you choose to give them: email, date of birth and family size.</li>
            <li>
              Your orders, weekly plan, and how each order was paid (cash, UPI
              or wallet). We never see your card, bank or UPI PIN details. You
              pay in your own UPI app.
            </li>
            <li>Your Navera wallet history (money added, spent and refunded).</li>
            <li>Ratings and comments you give us.</li>
            <li>Your reminder and offer settings.</li>
            <li>
              If you allow notifications in the Android app, a code that
              identifies your phone so we can send them.
            </li>
          </ul>
        </section>

        <section>
          <h2>Why we use it</h2>
          <ul>
            <li>To prepare and deliver your orders.</li>
            <li>To contact you about your orders, plans and payments.</li>
            <li>To run your weekly plan and wallet.</li>
            <li>To send reminders or offers, only if you have them switched on.</li>
            <li>To keep basic records for our accounts.</li>
          </ul>
        </section>

        <section>
          <h2>Who can see it</h2>
          <ul>
            <li>The Navera team, to prepare and deliver your orders.</li>
            <li>
              Services that run our website and app for us: Supabase (our
              database and sign-in, with servers in Mumbai, India), Vercel
              (website hosting), and Meta (WhatsApp), which sends your sign-in
              code.
            </li>
            <li>
              Cashfree, which handles the payment if you pay online for an
              order or add money to your wallet.
            </li>
            <li>
              Google Firebase, which delivers notifications if you allow them
              in the Android app.
            </li>
            <li>WhatsApp, for messages you choose to send us there.</li>
          </ul>
          <p>
            We do not sell your information. We do not use advertising
            trackers.
          </p>
        </section>

        <section>
          <h2>Forms on Facebook and Instagram</h2>
          <p>
            If you leave your details on a Navera form on Facebook or
            Instagram, we receive your name, mobile number and answers through
            Meta. We use them only to contact you about Navera paneer. If you
            do not order, we delete them within 90 days. You can ask us on
            WhatsApp to delete them sooner.
          </p>
        </section>

        <section>
          <h2>How long we keep it</h2>
          <p>
            We keep your details while you have an account. If you delete your
            account, we remove your name, flat, email, date of birth, weekly
            plan, ratings, sign-in, notification details and messages. We keep
            past order numbers, amounts and wallet records, without your name,
            because we need them for our accounts.
          </p>
        </section>

        <section>
          <h2>Your wallet</h2>
          <p>
            Navera wallet money can only be used to buy Navera products. It
            cannot be withdrawn as cash or sent to another person. If you want
            your unused balance back, message us on WhatsApp and we will refund
            it within 7 days.
          </p>
        </section>

        <section>
          <h2>Deleting your account</h2>
          <p>In the app: Account → Delete account.</p>
          <p>
            Or ask us here:{" "}
            <Link href="/delete-account">naverafresh.in/delete-account</Link>
          </p>
        </section>

        <section>
          <h2>Changes</h2>
          <p>
            If we change this policy, we will update this page and the date
            above.
          </p>
        </section>
      </article>
    </Shell>
  );
}
