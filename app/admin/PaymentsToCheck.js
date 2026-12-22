"use client";

// Deliver › "Payments to check" (2026-12-22): customers who paid in the app. The rules and texts are in
// ./order-payments.js. The list comes from admin_order_payments(); each button runs one database function, after
// asking once more, and then the dashboard reloads this list together with the order lists.
//   Received, mark paid  admin_review_payment(id, true): the orders become paid by UPI
//   Not found            admin_review_payment(id, false): the customer is told we couldn't find it
//   Sorted out / Done    admin_payment_settled(id): a Cashfree mismatch or money to give back was dealt with by hand
// Nothing here refunds money: that is done by UPI outside the app, or with the wallet adjustment in More.

import { useState } from "react";
import { adminRpc, SessionExpired } from "../../lib/admin";
import {
  actionText,
  ago,
  askNotFound,
  askReceived,
  changedOrders,
  changedText,
  methodLabel,
  needsAction,
  ordersLine,
  recentPayments,
  resultLabel,
  rupees,
  shortDate,
} from "./order-payments";

export default function PaymentsToCheck({ payments, onChanged, onExpired }) {
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);
  const [openRecent, setOpenRecent] = useState(false);
  const open = needsAction(payments);
  const recent = recentPayments(payments);

  async function run(p, ask, fn, args, done) {
    if (!window.confirm(ask)) return;
    setBusy(p.id);
    setMessage(null);
    try {
      await adminRpc(fn, args);
      setMessage(done);
      await onChanged();
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setMessage(e.message);
    } finally {
      setBusy(null);
    }
  }

  if (!open.length && !recent.length) return null;
  return (
    <>
      {open.length > 0 && (
        <section className="ad-pc" aria-labelledby="ad-pc-h">
          <h2 className="ad-pc-h" id="ad-pc-h">
            Payments to check <span className="ad-tab-badge">{open.length}</span>
          </h2>
          <ul className="ad-pc-list">
            {open.map((p) => {
              const name = p.customer?.name ?? "—";
              const changed = changedOrders(p);
              return (
                <li key={p.id} className="ad-pc-row">
                  <div className="ad-pc-top">
                    <strong>{name}</strong>
                    {p.customer?.phone && (
                      <a className="ad-pc-phone" href={`tel:${p.customer.phone}`}>{p.customer.phone}</a>
                    )}
                    <span className="ad-pc-amt">{rupees(p.amount)}</span>
                  </div>
                  <p className="ad-pc-what">{actionText(p)}</p>
                  <div className="ad-pc-meta">
                    {p.payer_name && <>Name on UPI: <strong>{p.payer_name}</strong> · </>}
                    {[ordersLine(p), methodLabel(p), ago(p.created_at), p.needs_action === "review" && p.provider_ref && `Ref ${p.provider_ref}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {p.needs_action === "confirm" && changed.length > 0 && (
                    <p className="ad-pc-warn" role="note">
                      {changed.map(changedText).join(" ")}
                    </p>
                  )}
                  <div className="ad-pc-acts">
                    {p.needs_action === "confirm" ? (
                      <>
                        <button
                          type="button"
                          className="ad-dl-btn is-main"
                          disabled={busy === p.id}
                          onClick={() =>
                            run(p, askReceived(p), "admin_review_payment", { p_id: p.id, p_received: true },
                              `${name}: ${rupees(p.amount)} marked paid.`)
                          }
                        >
                          Received, mark paid
                        </button>
                        <button
                          type="button"
                          className="ad-dl-btn"
                          disabled={busy === p.id}
                          onClick={() =>
                            run(p, askNotFound(p), "admin_review_payment", { p_id: p.id, p_received: false },
                              `${name} will be told we couldn't find it.`)
                          }
                        >
                          Not found
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ad-dl-btn is-main"
                        disabled={busy === p.id}
                        onClick={() =>
                          run(
                            p,
                            p.needs_action === "review"
                              ? `Checked ${rupees(p.amount)} from ${name} in Cashfree and sorted it out?`
                              : `Gave ${rupees(p.unapplied)} back to ${name}?`,
                            "admin_payment_settled",
                            { p_id: p.id },
                            `${name}: done.`
                          )
                        }
                      >
                        {p.needs_action === "review" ? "Sorted out" : "Done"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {message && <p className="ad-rm-msg" role="status">{message}</p>}
      {recent.length > 0 && (
        <div className="ad-pc-recent">
          <button
            type="button"
            className="ad-dl-done-t"
            aria-expanded={openRecent}
            onClick={() => setOpenRecent((v) => !v)}
          >
            {openRecent ? "▾" : "▸"} Recent payments
          </button>
          {openRecent && (
            <ul className="ad-pc-list is-recent">
              {recent.map((p) => (
                <li key={p.id} className="ad-pc-rec">
                  <span>{shortDate(p.created_at)}</span>
                  <strong>{p.customer?.name ?? "—"}</strong>
                  <span>{rupees(p.amount)}</span>
                  <span>{methodLabel(p)}</span>
                  <span>{resultLabel(p)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
