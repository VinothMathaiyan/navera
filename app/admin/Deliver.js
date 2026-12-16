"use client";

// Deliver: the screen held in one hand on the round (2026-12-12, founder
// request). See ./deliver-round.js for the grouping and the rules.
//
// Delivery and payment happen at the same doorstep, so ONE tap here may write
// both: "Paid (UPI)" sends {status: delivered, payment_status: paid,
// payment_method: upi}. That is a deliberate exception, asked for by the
// founder, to the two-axes rule the Dashboard card follows. The data stays two
// separate columns; only the button is shared.
//
// No confirm pop-ups: this is a list worked through twenty times in a row, so
// every change shows an Undo bar instead, which puts back exactly what was
// there before.

import { useEffect, useMemo, useRef, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";
import {
  addressLine,
  amountOf,
  buildCollect,
  buildRound,
  packText,
  payState,
  reminderText,
  rowKind,
} from "./deliver-round";
import { PAY_PHONE, PAYEE_NAME, QR_IMAGE, UPI_ID } from "./upi";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return `${DOW[dt.getDay()]} ${dt.getDate()} ${MON[dt.getMonth()]}`;
};
function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

// "9876543210" → "98765 43210", the way people read a number out.
const phoneText = (p) => (/^\d{10}$/.test(p ?? "") ? `${p.slice(0, 5)} ${p.slice(5)}` : p ?? "");

// The customer's number, shown in full and tappable: on a phone it opens the
// dialler with the number filled in (tel: link). Founder request 2026-12-12 —
// when nobody answers the door, the number is what you need.
function CallLink({ phone, name }) {
  if (!phone) return null;
  return (
    <a className="ad-dl-call" href={`tel:+91${phone}`} aria-label={`Call ${name ?? "customer"}, ${phoneText(phone)}`}>
      <span className="ad-dl-call-l">Call</span>
      <span className="ad-dl-call-n">{phoneText(phone)}</span>
    </a>
  );
}

/* Full-screen scanner. Native <dialog>: the page behind can't be tapped and
   Esc closes it. Nothing is written by opening it — only "Paid" writes. */
function ScanDialog({ order, onPaid, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const c = order.customer ?? {};
  return (
    <dialog
      ref={ref}
      className="ad-dl-scan"
      aria-labelledby="ad-dl-scan-amt"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="ad-dl-scan-amt" id="ad-dl-scan-amt">
        {rupees(amountOf(order))}
      </div>
      <div className="ad-dl-scan-who">
        {c.name ?? "—"} · {c.flat || "—"} · {order.reference}
      </div>
      {/* Plain <img>, not next/image: the file is shown byte-for-byte as
          PhonePe issued it, at whatever size the screen allows. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ad-dl-scan-qr" src={QR_IMAGE} alt={`UPI QR code for ${PAYEE_NAME}`} />
      {(UPI_ID || PAY_PHONE) && (
        <div className="ad-dl-scan-id">
          {PAY_PHONE && <div>Or pay to phone number: <strong>{PAY_PHONE}</strong></div>}
          {UPI_ID && <div>UPI ID: <strong>{UPI_ID}</strong></div>}
        </div>
      )}
      <button type="button" className="cta ad-dl-scan-paid" onClick={onPaid}>
        Paid (UPI) · delivered
      </button>
      <button type="button" className="ad-ghost ad-dl-scan-close" onClick={onClose}>
        Close
      </button>
    </dialog>
  );
}

// "Fri 5 Dec" for an order still open from an earlier day.
function earlierDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function OrderRow({ order, busy, onAct, onScan, onRemind, showDate }) {
  const c = order.customer ?? {};
  const kind = rowKind(order);
  const delivered = order.status === "delivered";
  const address = addressLine(order);
  return (
    <li className={"ad-dl-row" + (order.order_type === "sample" ? " is-sample" : "")}>
      <div className="ad-dl-who">
        <div className="ad-dl-name">
          {c.flat ? <><strong>{c.flat}</strong> · </> : address ? null : <><strong>—</strong> · </>}
          {c.name ?? "—"}
        </div>
        {address && <div className="ad-dl-addr">{address}</div>}
        {showDate && (
          <div className="ad-dl-meta">
            <strong>For {earlierDay(order.delivery_date)}</strong> · {order.reference}
          </div>
        )}
        <div className="ad-dl-meta">
          {packText(order.items) || "no packs"} ·{" "}
          {order.order_type === "sample" ? "Sample" : rupees(amountOf(order))}
          {delivered && order.order_type !== "sample" && (
            <> · <span className="ad-dl-state">{payState(order)}</span></>
          )}
          {delivered && order.order_type === "sample" && (
            <> · <span className="ad-dl-state">Delivered</span></>
          )}
          {!delivered && kind === "wallet" && (
            <> · <span className="ad-dl-state is-wallet">Paid from wallet</span></>
          )}
          {!delivered && kind === "done" && order.order_type !== "sample" && (
            <> · <span className="ad-dl-state">already paid</span></>
          )}
        </div>
      </div>
      <CallLink phone={c.phone} name={c.name} />
      <div className="ad-dl-acts">
        {kind === "pay" ? (
          <>
            <button type="button" className="ad-dl-btn is-main" disabled={busy} onClick={() => onScan(order)}>
              Scan &amp; pay
            </button>
            <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => onAct(order, "cash")}>
              Cash
            </button>
            {!delivered && (
              <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => onAct(order, "later")}>
                Pay later
              </button>
            )}
          </>
        ) : (
          !delivered && (
            <button type="button" className="ad-dl-btn is-main" disabled={busy} onClick={() => onAct(order, "delivered")}>
              Delivered
            </button>
          )
        )}
        {onRemind && (
          <button type="button" className="ad-dl-btn ad-dl-remind" onClick={() => onRemind(order)}>
            Remind us…
          </button>
        )}
      </div>
    </li>
  );
}

export default function Deliver({ orders, settings, today, onRefresh, onExpired, onRemind }) {
  const [mode, setMode] = useState("round");
  const [date, setDate] = useState(today);
  const [area, setArea] = useState("");
  const [openDone, setOpenDone] = useState({});
  const [scanFor, setScanFor] = useState(null);
  const [busy, setBusy] = useState(false);
  // { text, revert: [{ ids, body }] } — what the Undo bar puts back.
  const [undo, setUndo] = useState(null);
  const [error, setError] = useState(null);

  const round = useMemo(() => buildRound(orders, date), [orders, date]);
  const collect = useMemo(() => buildCollect(orders), [orders]);
  // Needs attention (2026-12-14): orders from before yesterday still not
  // marked delivered. The day chips only reach yesterday, so without this an
  // order left open last week vanished from the round for good. It stays here
  // until someone marks it delivered or cancels it.
  const overdue = useMemo(
    () =>
      (orders ?? [])
        .filter((o) => o.delivery_date < addDays(today, -1) && o.status !== "delivered" && o.status !== "cancelled")
        .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date)),
    [orders, today]
  );
  const [openOverdue, setOpenOverdue] = useState(false);
  const activeArea = round.communities.some((c) => c.name === area) ? area : "";
  const shownCommunities = activeArea
    ? round.communities.filter((c) => c.name === activeArea)
    : round.communities;

  useEffect(() => {
    if (!undo) return undefined;
    const t = setTimeout(() => setUndo(null), 10000);
    return () => clearTimeout(t);
  }, [undo]);

  // return=representation so a write that matched nothing is caught rather
  // than looking like it worked.
  async function patch(ids, body) {
    const filter = ids.length === 1 ? `id=eq.${ids[0]}` : `id=in.(${ids.map((i) => `"${i}"`).join(",")})`;
    const rows = await db(`orders?${filter}&select=id`, {
      method: "PATCH",
      body,
      prefer: "return=representation",
    });
    if (!rows || rows.length !== ids.length) {
      throw new Error("Some orders were not changed. They may have been deleted. Tap Refresh.");
    }
  }

  async function run(changes, text) {
    setBusy(true);
    setError(null);
    try {
      for (const ch of changes) await patch(ch.ids, ch.body);
      await onRefresh();
      return true;
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // What to send back on Undo: only the columns this tap changed.
  function before(o, body) {
    const b = {};
    if ("status" in body) b.status = o.status;
    if ("payment_status" in body) {
      b.payment_status = o.payment_status;
      b.payment_method = o.payment_method ?? null;
    }
    return { ids: [o.id], body: b };
  }

  async function act(order, how) {
    const body =
      how === "upi" || how === "cash"
        ? { status: "delivered", payment_status: "paid", payment_method: how }
        : { status: "delivered" };
    const name = order.customer?.name ?? order.reference;
    const label =
      rowKind(order) === "wallet" ? "delivered, paid from wallet" :
      how === "upi" ? "delivered, paid by UPI" :
      how === "cash" ? "delivered, paid in cash" :
      how === "later" ? "delivered, pay later" : "delivered";
    const revert = [before(order, body)];
    if (await run([{ ids: [order.id], body }])) {
      setUndo({ text: `${name}: ${label}.`, revert });
    }
  }

  async function collectPaid(person, method) {
    const ids = person.orders.map((o) => o.id);
    const body = { payment_status: "paid", payment_method: method };
    const revert = [{ ids, body: { payment_status: "pending", payment_method: null } }];
    if (await run([{ ids, body }])) {
      setUndo({ text: `${person.name}: ${rupees(person.total)} marked paid (${method === "upi" ? "UPI" : "cash"}).`, revert });
    }
  }

  async function doUndo() {
    const u = undo;
    setUndo(null);
    if (u) await run(u.revert);
  }

  const dayChoices = [
    { iso: addDays(today, -1), label: "Yesterday" },
    { iso: today, label: "Today" },
    { iso: addDays(today, 1), label: "Tomorrow" },
  ];
  const leftOn = (iso) =>
    (orders ?? []).filter((o) => o.delivery_date === iso && o.status !== "delivered" && o.status !== "cancelled").length;

  return (
    <section className="ad-section ad-dl">
      <div className="ad-filters ad-allswitch" role="group" aria-label="Show">
        <button type="button" className="ad-filter" aria-pressed={mode === "round"} onClick={() => setMode("round")}>
          Round
        </button>
        <button type="button" className="ad-filter" aria-pressed={mode === "collect"} onClick={() => setMode("collect")}>
          To collect ({collect.length})
        </button>
      </div>

      {error && <div className="ad-err">{error}</div>}

      {mode === "round" ? (
        <>
          {overdue.length > 0 && (
            <div className="ad-dl-attn">
              <button
                type="button"
                className="ad-dl-done-t"
                aria-expanded={openOverdue}
                onClick={() => setOpenOverdue((v) => !v)}
              >
                {openOverdue ? "▾" : "▸"} Needs attention · {overdue.length} earlier order{overdue.length === 1 ? "" : "s"} not marked delivered
              </button>
              {openOverdue && (
                <>
                  <p className="ad-note">
                    If it was handed over, mark it here. If it was never delivered, cancel it from Plan.
                  </p>
                  <ul className="ad-dl-list">
                    {overdue.map((o) => (
                      <OrderRow key={o.id} order={o} busy={busy} onAct={act} onScan={setScanFor} onRemind={onRemind} showDate />
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          <div className="ad-datequick-row ad-dl-days" role="group" aria-label="Delivery date">
            {dayChoices.map((d) => (
              <button
                key={d.iso}
                type="button"
                className="ad-filter"
                aria-pressed={date === d.iso}
                onClick={() => setDate(d.iso)}
              >
                <span className="ad-dl-chipl">{d.label}</span>
                <span className="ad-dl-chipn">{leftOn(d.iso)} left</span>
              </button>
            ))}
          </div>

          <div className="ad-dl-sum" aria-live="polite">
            <div>
              <strong>{short(date)}</strong> · {round.doneCount} of {round.total} delivered
            </div>
            <div className="ad-dl-sum-sub">
              {round.leftCount} to deliver · {rupees(round.toCollect)} to collect
            </div>
          </div>

          {round.communities.length > 1 && (
            <div className="ad-datequick-row ad-dl-areas" role="group" aria-label="Community">
              <button type="button" className="ad-filter" aria-pressed={activeArea === ""} onClick={() => setArea("")}>
                All
              </button>
              {round.communities.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className="ad-filter"
                  aria-pressed={activeArea === c.name}
                  onClick={() => setArea(c.name)}
                >
                  {c.name || "No community"} · {c.leftCount}
                </button>
              ))}
            </div>
          )}

          {round.total === 0 && <div className="ad-empty">No orders for {short(date)}.</div>}

          {shownCommunities.map((c) => (
            <section key={c.name} className="ad-dl-comm">
              <h3 className="ad-dl-comm-h">
                <span>{c.name || "No community"}</span>
                <span className="ad-dl-comm-n">
                  {c.doneCount} of {c.total} delivered
                  {c.toCollect > 0 && ` · ${rupees(c.toCollect)} to collect`}
                </span>
              </h3>
              <div
                className="ad-dl-bar"
                role="progressbar"
                aria-label={`${c.name || "No community"} delivered`}
                aria-valuemin={0}
                aria-valuemax={c.total}
                aria-valuenow={c.doneCount}
              >
                <span style={{ width: `${c.total ? (100 * c.doneCount) / c.total : 0}%` }} />
              </div>

              {c.leftCount === 0 && c.total > 0 && (
                <p className="ad-dl-alldone">All delivered here.</p>
              )}

              {c.isOther && c.leftCount > 0 && (
                <p className="ad-note">Outside the apartments. Address under each name; tap Call if it is unclear.</p>
              )}
              {c.blocks.map((b) => (
                <div key={b.block} className="ad-dl-block">
                  {!c.isOther && (
                    <div className="ad-dl-block-h">
                      {b.block === "Other" ? "Other" : `Block ${b.block}`} · {b.orders.length}
                    </div>
                  )}
                  <ul className="ad-dl-list">
                    {b.orders.map((o) => (
                      <OrderRow key={o.id} order={o} busy={busy} onAct={act} onScan={setScanFor} onRemind={onRemind} />
                    ))}
                  </ul>
                </div>
              ))}

              {c.doneCount > 0 && (
                <div className="ad-dl-done">
                  <button
                    type="button"
                    className="ad-dl-done-t"
                    aria-expanded={!!openDone[c.name]}
                    onClick={() => setOpenDone((s) => ({ ...s, [c.name]: !s[c.name] }))}
                  >
                    {openDone[c.name] ? "▾" : "▸"} Delivered ({c.doneCount})
                  </button>
                  {openDone[c.name] && (
                    <ul className="ad-dl-list">
                      {c.done.map((o) => (
                        <OrderRow key={o.id} order={o} busy={busy} onAct={act} onScan={setScanFor} onRemind={onRemind} />
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          ))}
        </>
      ) : (
        <>
          <p className="ad-note">
            Delivered orders marked &quot;Pay later&quot;, one card per person, oldest first.
            The reminder opens WhatsApp with the message ready; nothing is sent until you
            press Send there.
          </p>
          {collect.length === 0 && <div className="ad-empty">Nothing to collect. Everyone has paid.</div>}
          <ul className="ad-dl-list">
            {collect.map((p) => (
              <li key={p.key} className="ad-dl-row ad-dl-person">
                <div className="ad-dl-who">
                  <div className="ad-dl-name">
                    <strong>{p.name}</strong> · {rupees(p.total)}
                  </div>
                  <div className="ad-dl-meta">
                    {[p.area, p.flat, p.address].filter(Boolean).join(", ") || "—"} ·{" "}
                    {p.orders.map((o) => `${o.reference} (${short(o.delivery_date)})`).join(", ")}
                  </div>
                </div>
                <CallLink phone={p.phone} name={p.name} />
                <div className="ad-dl-acts">
                  {p.phone && (
                    <a
                      className="ad-dl-btn is-wa"
                      href={`https://wa.me/91${p.phone}?text=${encodeURIComponent(reminderText(p, short, { phone: PAY_PHONE, upi: UPI_ID }))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      WhatsApp reminder
                    </a>
                  )}
                  <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => collectPaid(p, "upi")}>
                    UPI received
                  </button>
                  <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => collectPaid(p, "cash")}>
                    Cash received
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {scanFor && (
        <ScanDialog
          order={scanFor}
          onClose={() => setScanFor(null)}
          onPaid={() => {
            const o = scanFor;
            setScanFor(null);
            act(o, "upi");
          }}
        />
      )}

      <div role="status">
        {undo && (
          <div className="ad-toast">
            <span>{undo.text}</span>
            <button type="button" className="ad-mini" onClick={doUndo} disabled={busy}>
              Undo
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
