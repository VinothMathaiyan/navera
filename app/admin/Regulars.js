"use client";

// Regular customers (2027-01-01, founder request): one screen instead of one
// form per person. Pick the day, tick who confirmed on WhatsApp, Save once.
// Every rule is in ./regulars-rules.js.

import { useCallback, useEffect, useMemo, useState } from "react";
import { db, dbAll, SessionExpired } from "../../lib/admin";
import { packSize } from "./products-rules";
import { homeOf, PLACE_COLUMNS } from "./place";
import {
  buildRegulars,
  groupRegulars,
  hasPacks,
  linesFor,
  matches,
  MAX_QTY,
  QUIET_DAYS,
  saveRegulars,
  subtotalOf,
} from "./regulars-rules";

const SELECT =
  `id,name,phone,flat,is_subscriber,${PLACE_COLUMNS},area:delivery_areas(name),` +
  "orders(delivery_date,created_at,status,order_type,items:order_items(product_id,quantity))";

const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

const packWords = (packs, products) =>
  products
    .filter((p) => (packs[p.id] ?? 0) > 0)
    .sort((a, b) => b.weight_grams - a.weight_grams)
    .map((p) => `${packs[p.id]} × ${packSize(p)}`)
    .join(", ");

export default function Regulars({
  settings,
  products,
  dates,
  defaultDate,
  today,
  dayLabel,
  DateField,
  onClose,
  onSaved,
  onExpired,
}) {
  const [customers, setCustomers] = useState(null);
  const [date, setDate] = useState(defaultDate);
  const [ticked, setTicked] = useState({}); // customer id → true
  const [changed, setChanged] = useState({}); // customer id → packs, once edited
  const [openId, setOpenId] = useState(null);
  const [query, setQuery] = useState("");
  const [showQuiet, setShowQuiet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const load = useCallback(async () => {
    try {
      setCustomers(
        await dbAll(`customers?select=${SELECT}&deleted_at=is.null&is_blocked=eq.false&order=name,id`)
      );
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    }
  }, [onExpired]);
  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(
    () => (customers ? buildRegulars(customers, { products, date, today }) : []),
    [customers, products, date, today]
  );
  const packsOf = (r) => changed[r.id] ?? r.packs;
  const isOn = (r) => Boolean(ticked[r.id]) && !r.already;

  const searching = query.trim() !== "";
  // Someone ticked stays on screen, so nothing is ever saved out of sight.
  const shown = rows.filter((r) => isOn(r) || (matches(r, query) && (searching || showQuiet || !r.quiet)));
  const quietCount = rows.filter((r) => r.quiet).length;

  const charge = Number(settings?.delivery_charge ?? 0);
  const totalOf = (r) => subtotalOf(linesFor(packsOf(r), products, r.isSubscriber)) + charge;
  const chosen = rows.filter(isOn);
  const ready = chosen.filter((r) => hasPacks(packsOf(r)));
  const empty = chosen.length - ready.length;

  function toggle(r) {
    const on = !ticked[r.id];
    setTicked((t) => ({ ...t, [r.id]: on }));
    if (on && !hasPacks(packsOf(r))) setOpenId(r.id);
  }
  function step(r, productId, by) {
    const packs = packsOf(r);
    const n = Math.min(MAX_QTY, Math.max(0, (packs[productId] ?? 0) + by));
    setChanged((c) => ({ ...c, [r.id]: { ...packs, [productId]: n } }));
    setTicked((t) => ({ ...t, [r.id]: true }));
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await saveRegulars(
        db,
        ready.map((r) => ({ row: r, packs: packsOf(r) })),
        { products, date, deliveryCharge: charge, newId: () => crypto.randomUUID() }
      );
      if (result.clash) {
        const names = rows.filter((r) => result.clash.includes(r.id)).map((r) => r.name).join(", ");
        setTicked((t) => ({ ...t, ...Object.fromEntries(result.clash.map((id) => [id, false])) }));
        await load();
        setError(`Nothing was saved yet. ${names} already got an order for this day, so I unticked them. Tap Save again for the rest.`);
        return;
      }
      setDone({ n: result.saved, date, total: ready.reduce((s, r) => s + totalOf(r), 0) });
      await onSaved(date);
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const plural = (n) => `${n} order${n === 1 ? "" : "s"}`;

  if (done) {
    return (
      <section className="ad-entry">
        <div className="ad-entry-done" role="status">
          <div className="tick">✓</div>
          <div className="ref">{plural(done.n)} saved</div>
          <p>
            For {dayLabel(done.date)} — {rupees(done.total)} on delivery.
          </p>
          <button type="button" className="cta" onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="ad-entry ad-rg">
      <div className="ad-entry-head">
        <h2>Regular customers</h2>
        <button type="button" className="ad-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <p className="ad-note ad-rg-lede">Tick who confirmed. Last time&apos;s packs are filled in.</p>

      <DateField dates={dates} value={date} onChange={setDate} />

      <div className="field ad-rg-find">
        <label htmlFor="rg-find">Find</label>
        <input
          id="rg-find"
          type="search"
          value={query}
          placeholder="Name, flat or phone"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {customers === null && !error && <div className="ad-lookup">Loading…</div>}
      {customers !== null && shown.length === 0 && (
        <div className="ad-lookup">{searching ? "No regular matches that." : "No regular customers to show."}</div>
      )}

      {groupRegulars(shown).map((g) => (
        <div key={g.name} className="ad-dl-comm">
          <h3 className="ad-dl-comm-h">
            <span>{g.name}</span>
            <span className="ad-dl-comm-n">{g.rows.length}</span>
          </h3>
          <ul className="ad-rg-list">
            {g.rows.map((r) => {
              const packs = packsOf(r);
              const open = openId === r.id && !r.already;
              return (
                <li key={r.id} className={"ad-rg-row" + (isOn(r) ? " is-on" : "") + (r.already ? " is-already" : "")}>
                  <div className="ad-rg-line">
                    <label className="ad-rg-pick">
                      <input
                        type="checkbox"
                        checked={isOn(r)}
                        disabled={Boolean(r.already) || busy}
                        onChange={() => toggle(r)}
                      />
                      <span className="ad-rg-who">
                        <strong>
                          {r.flat && <>{r.flat} · </>}
                          {r.name}
                        </strong>
                        <span>
                          {r.already
                            ? "Already added for this day"
                            : hasPacks(packs)
                              ? `${packWords(packs, products)} · ${rupees(totalOf(r))}`
                              : "Choose packs"}
                        </span>
                        {r.sameName && (
                          <span className="ad-rg-warn">
                            Another {r.sameName.name} ({homeOf(r.sameName) || r.sameName.phone}) is already added
                          </span>
                        )}
                      </span>
                    </label>
                    {!r.already && (
                      <button
                        type="button"
                        className="ad-editlink"
                        aria-expanded={open}
                        aria-label={`${open ? "Close" : "Change"} packs for ${r.name}`}
                        onClick={() => setOpenId(open ? null : r.id)}
                      >
                        {open ? "Close" : "Change"}
                      </button>
                    )}
                  </div>
                  {open &&
                    products.map((p) => (
                      <div className="qty" key={p.id}>
                        <span className="lbl">{packSize(p)}</span>
                        <div className="ctrls">
                          <button type="button" disabled={busy} aria-label={`One less ${packSize(p)} for ${r.name}`} onClick={() => step(r, p.id, -1)}>
                            −
                          </button>
                          <span className="n">{packs[p.id] ?? 0}</span>
                          <button type="button" disabled={busy} aria-label={`One more ${packSize(p)} for ${r.name}`} onClick={() => step(r, p.id, 1)}>
                            +
                          </button>
                        </div>
                      </div>
                    ))}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {!searching && quietCount > 0 && (
        <button type="button" className="ad-editlink" onClick={() => setShowQuiet((v) => !v)}>
          {showQuiet ? "Hide" : "Show"} {quietCount} who last ordered over {QUIET_DAYS} days ago
        </button>
      )}

      <div className="ad-rg-save">
        {error && <div className="ad-err" role="alert">{error}</div>}
        {empty > 0 && <div className="ad-err">{empty} ticked with no packs. Choose packs or untick.</div>}
        <button type="button" className="cta" disabled={busy || ready.length === 0 || empty > 0 || !date} onClick={save}>
          {busy
            ? "Saving…"
            : ready.length === 0
              ? "Tick customers to save"
              : `Save ${plural(ready.length)} for ${dayLabel(date)}`}
        </button>
      </div>
    </section>
  );
}
