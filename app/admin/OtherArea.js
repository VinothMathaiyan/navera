"use client";

// Customers on "Other" → a real apartment (2026-12-19). Three pieces, all
// through the DEV definer functions that check is_admin():
//  - OtherList: Customers › Apartment: Other — everyone on Other and what they
//    typed (admin_other_area_customers with no search).
//  - MoveToApartment: in a customer's detail, only for someone on Other — an
//    apartment, a Flat box with their current flat, Move, then a confirm
//    (admin_move_customer_area).
//  - OtherMatches: after an apartment is added — the customers on Other whose
//    typed text contains the first word of its name, all unticked, a Flat box
//    each, Move selected with a confirm, and Skip.
// The functions' own messages are shown as written. Wording lives in
// ./other-area-rules.js.

import { useEffect, useState } from "react";
import { adminRpc, db, SessionExpired } from "../../lib/admin";
import {
  flatArg,
  moveConfirmText,
  movedManyText,
  movedText,
  moveManyConfirmText,
  moveTargets,
  NO_MATCH,
  searchWord,
  typedText,
} from "./other-area-rules";

const phoneText = (p) => (/^\d{10}$/.test(p ?? "") ? `${p.slice(0, 5)} ${p.slice(5)}` : p ?? "");

/* Customers › Apartment: Other. rows: admin_other_area_customers(null), or null while loading. */
export function OtherList({ rows, error, loading, onOpen, onReload }) {
  return (
    <section className="ad-money ad-cu-other" aria-labelledby="cu-other-h">
      <div className="ad-money-head">
        <h2 className="ad-h" id="cu-other-h">On Other{rows ? ` (${rows.length})` : ""}</h2>
        <button type="button" className="ad-refresh" onClick={onReload} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <p className="ad-note">
        Customers not sorted yet, with what was typed. Tap a name to save them as an individual house
        or move them to an apartment.
      </p>
      {error && <div className="ad-err" role="alert">{error}</div>}
      {rows && rows.length === 0 && <p className="ad-pl-quiet">Nobody is on Other.</p>}
      {rows && rows.length > 0 && (
        <ul className="ad-dl-list ad-cu-otherlist">
          {rows.map((c) => (
            <li key={c.id} className="ad-dl-row">
              <div className="ad-dl-who">
                <div className="ad-dl-name">
                  <button type="button" className="ad-cu-name" onClick={() => onOpen(c)}>
                    {c.name}
                  </button>{" "}
                  · {phoneText(c.phone)}
                </div>
                <div className="ad-dl-meta">
                  {typedText(c) ? <>Typed: <b>{typedText(c)}</b></> : "Typed nothing"}
                  {c.flat ? ` · Flat ${c.flat}` : ""}
                  {Number(c.open_orders) > 0 ? ` · ${c.open_orders} upcoming order${Number(c.open_orders) === 1 ? "" : "s"}` : ""}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Active apartments other than Other, for the dropdown.
function useTargets(onExpired) {
  const [areas, setAreas] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    db("delivery_areas?select=id,name,is_active&is_active=eq.true&order=name")
      .then((rows) => alive && setAreas(moveTargets(rows)))
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired?.();
        else if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [onExpired]);
  return { areas, error };
}

/* In a customer's detail: only rendered for a customer on Other.
   customer: { id, name, flat }. onMoved(text) after a move. */
export function MoveToApartment({ customer, onMoved, onExpired }) {
  const { areas, error: areasErr } = useTargets(onExpired);
  const [areaId, setAreaId] = useState("");
  const [flat, setFlat] = useState(customer.flat ?? "");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const area = areas?.find((a) => a.id === areaId);

  async function move() {
    setBusy(true);
    setErr(null);
    try {
      const r = await adminRpc("admin_move_customer_area", {
        p_customer_id: customer.id,
        p_area_id: areaId,
        p_flat: flatArg(flat),
      });
      setConfirm(false);
      await onMoved(movedText(r));
    } catch (e) {
      if (e instanceof SessionExpired) onExpired?.();
      else {
        setErr(e.message); // the database's own words
        setConfirm(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ad-cu-move" aria-labelledby="cu-move-h">
      <h3 id="cu-move-h">Move to apartment</h3>
      <div className="field">
        <label htmlFor="cu-move-area">Apartment</label>
        <select id="cu-move-area" value={areaId} disabled={busy || confirm || !areas} onChange={(e) => setAreaId(e.target.value)}>
          <option value="">{areas ? "Choose an apartment" : "Loading…"}</option>
          {(areas ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="cu-move-flat">Flat</label>
        <input id="cu-move-flat" value={flat} maxLength={30} disabled={busy || confirm} onChange={(e) => setFlat(e.target.value)} />
      </div>
      {areasErr && <div className="ad-err" role="alert">{areasErr}</div>}
      {err && <div className="ad-err" role="alert">{err}</div>}
      {confirm && area ? (
        <div className="ad-confirm" role="alert">
          <span>{moveConfirmText(customer.name, area.name)}</span>
          <div className="ad-confirm-actions">
            <button type="button" className="ad-step is-primary" disabled={busy} onClick={move}>
              {busy ? "Moving…" : "Yes, move"}
            </button>
            <button type="button" className="ad-step" disabled={busy} onClick={() => setConfirm(false)}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="ad-step is-primary" disabled={!area} onClick={() => { setErr(null); setConfirm(true); }}>
          Move
        </button>
      )}
    </section>
  );
}

/* After an apartment is added: customers on Other who may live there.
   area: the new apartment { id, name }. onDone() closes the panel. */
export function OtherMatches({ area, onDone, onShowOther, onExpired }) {
  const word = searchWord(area.name);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [ticked, setTicked] = useState({}); // id -> true; all unticked to start
  const [flats, setFlats] = useState({}); // id -> typed flat
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    let alive = true;
    adminRpc("admin_other_area_customers", { p_search: word || area.name })
      .then((r) => {
        if (!alive) return;
        setRows(r ?? []);
        setFlats(Object.fromEntries((r ?? []).map((c) => [c.id, c.flat ?? ""])));
      })
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired?.();
        else if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [area.name, word, onExpired]);

  const chosen = (rows ?? []).filter((c) => ticked[c.id]);

  async function moveSelected() {
    setBusy(true);
    setError(null);
    let moved = 0;
    let orders = 0;
    const failed = [];
    const failedIds = new Set();
    for (const c of chosen) {
      try {
        const r = await adminRpc("admin_move_customer_area", { p_customer_id: c.id, p_area_id: area.id, p_flat: flatArg(flats[c.id]) });
        moved += 1;
        orders += Number(r?.orders_moved) || 0;
      } catch (e) {
        if (e instanceof SessionExpired) {
          onExpired?.();
          return;
        }
        failed.push(`${c.name}: ${e.message}`);
        failedIds.add(c.id);
      }
    }
    setBusy(false);
    setConfirm(false);
    setResult(movedManyText(moved, orders));
    if (failed.length) setError(failed.join(" "));
    // the ones moved are no longer on Other
    setRows((rs) => (rs ?? []).filter((c) => !ticked[c.id] || failedIds.has(c.id)));
    setTicked({});
  }

  return (
    <section className="ad-money ad-other-match" aria-labelledby="other-match-h" role="region">
      <div className="ad-money-head">
        <h2 className="ad-h" id="other-match-h">Customers on Other who may live here</h2>
      </div>
      <p className="ad-note">
        {area.name} was added. These customers on Other typed something with “{word || area.name}”.
        Tick the ones who live there.
      </p>
      {error && <div className="ad-err" role="alert">{error}</div>}
      {result && <div className="ad-notice" role="status">{result}</div>}
      {!rows && !error && <p className="ad-pl-quiet">Looking…</p>}
      {rows && rows.length === 0 && (
        <p className="ad-pl-quiet">
          {result ? "Nobody else here." : NO_MATCH}{" "}
          <button type="button" className="ad-cu-link" onClick={onShowOther}>
            See everyone on Other
          </button>
        </p>
      )}
      {rows && rows.length > 0 && (
        <ul className="ad-dl-list ad-other-matchlist">
          {rows.map((c) => (
            <li key={c.id} className="ad-dl-row">
              <label className="ad-mo-tick">
                <input
                  type="checkbox"
                  checked={!!ticked[c.id]}
                  disabled={busy || confirm}
                  onChange={(e) => setTicked((t) => ({ ...t, [c.id]: e.target.checked }))}
                />
                <span>
                  {c.name} · {phoneText(c.phone)}
                  <small className="ad-dl-meta">Typed: {typedText(c) || "nothing"}</small>
                </span>
              </label>
              <div className="field ad-other-flat">
                <label htmlFor={`om-flat-${c.id}`}>Flat</label>
                <input
                  id={`om-flat-${c.id}`}
                  value={flats[c.id] ?? ""}
                  maxLength={30}
                  disabled={busy || confirm}
                  onChange={(e) => setFlats((f) => ({ ...f, [c.id]: e.target.value }))}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {confirm && chosen.length > 0 ? (
        <div className="ad-confirm" role="alert">
          <span>{moveManyConfirmText(chosen.length, area.name)}</span>
          <div className="ad-confirm-actions">
            <button type="button" className="ad-step is-primary" disabled={busy} onClick={moveSelected}>
              {busy ? "Moving…" : "Yes, move"}
            </button>
            <button type="button" className="ad-step" disabled={busy} onClick={() => setConfirm(false)}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        rows && rows.length > 0 && (
          <button type="button" className="ad-step is-primary" disabled={chosen.length === 0} onClick={() => { setError(null); setConfirm(true); }}>
            Move selected{chosen.length ? ` (${chosen.length})` : ""}
          </button>
        )
      )}
      <p>
        <button type="button" className="ad-editlink" onClick={onDone} disabled={busy}>
          {result ? "Done" : "Skip"}
        </button>
      </p>
    </section>
  );
}
