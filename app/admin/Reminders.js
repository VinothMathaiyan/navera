"use client";

// Reminders list and the Remind form (2026-12-13). The list sits at the top of
// Plan and Deliver; the form opens from a Deliver row. Rules in ./reminders.js.
//
// WhatsApp here is a plain wa.me anchor: it opens the chat with the message
// filled in and someone still presses Send. Nothing is written by opening it.

import { homeOf, placeOf } from "./place";
import { useEffect, useMemo, useRef, useState } from "react";
import { db } from "../../lib/admin";
import { packText } from "./deliver-round";
import {
  REMINDER_KINDS,
  dueText,
  fromLocalInput,
  kindLabel,
  quickTimes,
  reminderMessage,
  splitReminders,
  toLocalInput,
} from "./reminder-rules";
import { PAY_PHONE, UPI_ID } from "./upi";

const phoneText = (p) => (/^\d{10}$/.test(p ?? "") ? `${p.slice(0, 5)} ${p.slice(5)}` : p ?? "");

function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ form */

export function RemindDialog({ order, tz, today, createdBy, onSaved, onClose }) {
  const ref = useRef(null);
  const now = useMemo(() => new Date(), []);
  const picks = useMemo(() => quickTimes(now, today, addDays(today, 1), tz), [now, today, tz]);
  const owes = order.order_type === "sale" && order.payment_status === "pending";
  const [kind, setKind] = useState(order.status === "delivered" && owes ? "payment" : "retry");
  const [pick, setPick] = useState(picks[0]?.key ?? "custom");
  const [custom, setCustom] = useState(toLocalInput(picks[0]?.at ?? now, tz));
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const at = pick === "custom" ? fromLocalInput(custom, tz) : picks.find((p) => p.key === pick)?.at;
  const ok = at && (kind !== "collect" || place.trim());
  const c = order.customer ?? {};

  async function save(e) {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const rows = await db("reminders?select=id", {
        method: "POST",
        body: {
          order_id: order.id,
          kind,
          place: kind === "collect" ? place.trim() : null,
          note: note.trim() || null,
          due_at: at.toISOString(),
          created_by: createdBy ?? null,
        },
        prefer: "return=representation",
      });
      if (!rows?.length) throw new Error("Nothing was saved. Please try again.");
      onSaved(`Reminder set for ${dueText(at, new Date(), tz)}.`);
    } catch (e2) {
      setErr(e2.message || "Could not save the reminder.");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="ad-dup ad-rm-dialog"
      aria-labelledby="ad-rm-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form onSubmit={save}>
        <h2 className="ad-h" id="ad-rm-title">Remind us</h2>
        <p className="ad-note">
          {c.flat || "—"} · {c.name ?? "—"} · {order.reference}
        </p>

        <fieldset className="ad-rm-set">
          <legend>What for</legend>
          <div className="ad-datequick-row">
            {REMINDER_KINDS.map((k) => (
              <button key={k.key} type="button" className="ad-filter" aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>
                {k.label}
              </button>
            ))}
          </div>
        </fieldset>

        {kind === "collect" && (
          <div className="field">
            <label htmlFor="rm-place">Left with</label>
            <input id="rm-place" value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. B-block security, or the neighbour at B-305" required />
          </div>
        )}

        <fieldset className="ad-rm-set">
          <legend>When</legend>
          <div className="ad-datequick-row">
            {picks.map((p) => (
              <button key={p.key} type="button" className="ad-filter" aria-pressed={pick === p.key} onClick={() => setPick(p.key)}>
                {p.label}
              </button>
            ))}
            <button type="button" className="ad-filter" aria-pressed={pick === "custom"} onClick={() => setPick("custom")}>
              Pick a time
            </button>
          </div>
          {pick === "custom" && (
            <div className="field">
              <label htmlFor="rm-at">Date and time</label>
              <input id="rm-at" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} required />
            </div>
          )}
        </fieldset>

        <div className="field">
          <label htmlFor="rm-note">Note for the team (optional)</label>
          <input id="rm-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. said back after 8, call first" />
        </div>

        {err && <p className="ad-err" role="alert">{err}</p>}
        <div className="ad-rm-formacts">
          <button type="button" className="ad-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="cta" disabled={!ok || busy}>
            {busy ? "Saving…" : at ? `Remind ${dueText(at, new Date(), tz)}` : "Remind"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/* ------------------------------------------------------------------ list */

function ReminderItem({ r, now, tz, dayLabel, busy, onSnooze, onDone }) {
  const o = r.order ?? {};
  const c = o.customer ?? {};
  const msg = reminderMessage(r, o, dayLabel, { phone: PAY_PHONE, upi: UPI_ID });
  const isDue = new Date(r.due_at).getTime() <= now.getTime();
  return (
    <li className={"ad-rm-item" + (isDue ? " is-due" : "")}>
      <div className="ad-rm-top">
        <span className="ad-rm-kind">{kindLabel(r.kind)}</span>
        <span className="ad-rm-when">{isDue ? "Due " : ""}{dueText(r.due_at, now, tz)}</span>
      </div>
      <div className="ad-rm-who">
        <strong>{homeOf(c) || "—"}</strong> · {c.name ?? "—"}
        {placeOf(c) ? ` · ${placeOf(c)}` : ""}
      </div>
      <div className="ad-rm-meta">
        {o.reference} · {packText(o.items) || "no packs"}
        {r.kind === "collect" && r.place ? ` · with ${r.place}` : ""}
      </div>
      {r.note && <div className="ad-rm-note">“{r.note}”</div>}
      <div className="ad-rm-acts">
        {c.phone && (
          <a className="ad-dl-btn is-main" href={`https://wa.me/91${c.phone}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer">
            WhatsApp
          </a>
        )}
        {c.phone && (
          <a className="ad-dl-btn" href={`tel:+91${c.phone}`} aria-label={`Call ${c.name ?? "customer"}, ${phoneText(c.phone)}`}>
            Call
          </a>
        )}
        <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => onSnooze(r)}>
          +30 min
        </button>
        <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => onDone(r)}>
          Done
        </button>
      </div>
    </li>
  );
}

export function RemindersPanel({ reminders, now, tz, dayLabel, doneBy, onChanged, onExpired }) {
  const { due, later } = splitReminders(reminders, now);
  const [busy, setBusy] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [msg, setMsg] = useState(null);
  const [undo, setUndo] = useState(null);
  const timer = useRef(null);

  if (!due.length && !later.length && !msg) return null;

  async function patch(r, body, text, back) {
    setBusy(true);
    setMsg(null);
    try {
      const rows = await db(`reminders?id=eq.${r.id}&select=id`, { method: "PATCH", body, prefer: "return=representation" });
      if (!rows?.length) throw new Error("That reminder was not changed. Refresh and try again.");
      setMsg(text);
      setUndo(back ? { id: r.id, body: back } : null);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { setUndo(null); setMsg(null); }, 10000);
      await onChanged();
    } catch (e) {
      if (e?.name === "SessionExpired") onExpired?.();
      setMsg(e.message || "Could not update the reminder.");
    } finally {
      setBusy(false);
    }
  }

  const snooze = (r) => {
    const base = Math.max(Date.now(), new Date(r.due_at).getTime());
    const at = new Date(base + 30 * 60000);
    patch(r, { due_at: at.toISOString() }, `Moved to ${dueText(at, new Date(), tz)}.`, { due_at: r.due_at });
  };
  const done = (r) =>
    patch(r, { done_at: new Date().toISOString(), done_by: doneBy ?? null }, "Marked done.", { done_at: null, done_by: null });

  async function doUndo() {
    if (!undo) return;
    await patch({ id: undo.id }, undo.body, "Put back.", null);
  }

  return (
    <section className="ad-rm" aria-labelledby="ad-rm-h">
      <div className="ad-rm-head">
        <h2 className="ad-h" id="ad-rm-h">
          Reminders{due.length > 0 && <span className="ad-rm-count">{due.length} due</span>}
        </h2>
      </div>
      {due.length > 0 && (
        <ul className="ad-rm-list">
          {due.map((r) => (
            <ReminderItem key={r.id} r={r} now={now} tz={tz} dayLabel={dayLabel} busy={busy} onSnooze={snooze} onDone={done} />
          ))}
        </ul>
      )}
      {later.length > 0 && (
        <>
          <button type="button" className="ad-editlink" aria-expanded={showLater} onClick={() => setShowLater((v) => !v)}>
            {showLater ? "Hide" : "Show"} coming up ({later.length}) · next {dueText(later[0].due_at, now, tz)}
          </button>
          {showLater && (
            <ul className="ad-rm-list">
              {later.map((r) => (
                <ReminderItem key={r.id} r={r} now={now} tz={tz} dayLabel={dayLabel} busy={busy} onSnooze={snooze} onDone={done} />
              ))}
            </ul>
          )}
        </>
      )}
      {msg && (
        <p className="ad-rm-msg" role="status">
          {msg}{" "}
          {undo && (
            <button type="button" className="ad-editlink" onClick={doUndo} disabled={busy}>
              Undo
            </button>
          )}
        </p>
      )}
    </section>
  );
}
