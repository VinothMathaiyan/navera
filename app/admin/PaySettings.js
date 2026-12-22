"use client";

// Settings › Payments (2026-12-22): how customers can pay for orders in the app. Writes the settings row, which the
// app reads through app_dues (and Terms through the public settings row). Rules in ./order-payments.js.

import { useState } from "react";
import { db } from "../../lib/admin";
import { payBody, payProblems } from "./order-payments";

export default function PaySettings({ settings, onSaved }) {
  const [direct, setDirect] = useState(!!settings.pay_direct_enabled);
  const [online, setOnline] = useState(!!settings.pay_online_enabled);
  const [upiId, setUpiId] = useState(settings.pay_upi_id ?? "");
  const [upiName, setUpiName] = useState(settings.pay_upi_name ?? "");
  const [qrPath, setQrPath] = useState(settings.pay_qr_path ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const form = { direct, online, upiId, upiName, qrPath };
  const problems = payProblems(form);
  const edit = (set) => (e) => {
    setMessage("");
    set(e.target.type === "checkbox" ? e.target.checked : e.target.value);
  };

  async function save(e) {
    e.preventDefault();
    if (problems.length) return;
    setBusy(true);
    try {
      const [row] = await db("settings?id=eq.true", {
        method: "PATCH",
        prefer: "return=representation",
        body: payBody(form),
      });
      if (!row) throw new Error("Could not verify the save.");
      onSaved(row);
      setMessage("Payment settings saved.");
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ad-money ad-pay-set">
      <h2 className="ad-h">Payments</h2>
      <form onSubmit={save}>
        <label>
          <input type="checkbox" checked={direct} onChange={edit(setDirect)} /> Customers can pay to our UPI ID
        </label>
        <p className="ad-note">They pay from their own UPI app and tap “I've paid”. You check PhonePe and mark it paid in Deliver.</p>
        <label>
          <input type="checkbox" checked={online} onChange={edit(setOnline)} /> Pay now (Cashfree)
        </label>
        <p className="ad-note">The order is marked paid by itself. Cashfree charges a fee on each payment.</p>
        <div className="field">
          <label htmlFor="pay-upi-id">UPI ID</label>
          <input id="pay-upi-id" value={upiId} onChange={edit(setUpiId)} autoComplete="off" spellCheck={false} placeholder="name@bank" />
          <p className="ad-note">Where customers send the money. Shown with a Copy button.</p>
        </div>
        <div className="field">
          <label htmlFor="pay-upi-name">Name shown</label>
          <input id="pay-upi-name" value={upiName} onChange={edit(setUpiName)} maxLength={60} />
          <p className="ad-note">The name customers see in their UPI app when they pay, so they know it is us.</p>
        </div>
        <div className="field">
          <label htmlFor="pay-qr">QR picture path</label>
          <input id="pay-qr" value={qrPath} onChange={edit(setQrPath)} spellCheck={false} placeholder="/upi-qr.jpg" />
          <p className="ad-note">The picture behind “Show QR code”. It must be the QR for the same UPI ID.</p>
        </div>
        {problems.length > 0 && (
          <ul className="ad-err" role="alert">
            {problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
        )}
        <button className="cta" disabled={busy || problems.length > 0}>Save payment settings</button>
        <p role="status">{message}</p>
      </form>
    </section>
  );
}
