"use client";

// Individual houses (2027-01-01): the Apartment / Individual house switch and
// the two address boxes, used by + Add WhatsApp order and by a customer's
// detail. Rules are in ./place.js.

import { useEffect, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";
import { isOtherName } from "./other-area-rules";
import { houseAddress, houseArea, houseFields, housePlace, isHouse, isHouseArea, sameArea } from "./place";

export function HomeSwitch({ value, onChange, disabled }) {
  return (
    <div className="ad-typeswitch" role="group" aria-label="Where do they live?">
      {[["apartment", "Apartment"], ["house", "Individual house"]].map(([id, label]) => (
        <button key={id} type="button" className="ad-type" aria-pressed={value === id} disabled={disabled} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

const NEW_AREA = "~new";

export function HouseFields({ area, address, onArea, onAddress, disabled }) {
  // Areas already in use, picked from a drop-down like Community's so the same
  // area is not spelt two ways. If they can't be read, New area still works.
  const [known, setKnown] = useState([]);
  const [adding, setAdding] = useState(false);
  const areas = !area || adding || known.includes(area) ? known : [...known, area].sort();
  useEffect(() => {
    let alive = true;
    Promise.all([
      db("customers?select=other_area_name&home_type=eq.house&deleted_at=is.null&other_area_name=not.is.null"),
      db("delivery_areas?select=name&is_active=eq.true"),
    ])
      .then(([rows, areas]) => {
        const towns = (areas ?? []).map((a) => a.name).filter(isHouseArea);
        if (alive) setKnown([...new Set([...(rows ?? []).map((r) => r.other_area_name), ...towns])].sort());
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <>
      <div className="field">
        <label htmlFor="hs-area">Area</label>
        <select
          id="hs-area"
          value={adding ? NEW_AREA : area}
          disabled={disabled}
          onChange={(e) => {
            const isNew = e.target.value === NEW_AREA;
            setAdding(isNew);
            onArea(isNew ? "" : e.target.value);
          }}
        >
          <option value="">Choose area</option>
          {areas.map((k) => <option key={k} value={k}>{k}</option>)}
          <option value={NEW_AREA}>+ New area</option>
        </select>
      </div>
      {adding && (
        <div className="field">
          <label htmlFor="hs-newarea">New area name</label>
          <input
            id="hs-newarea"
            value={area}
            maxLength={80}
            autoFocus
            disabled={disabled}
            placeholder="e.g. Nungambakkam"
            onChange={(e) => onArea(e.target.value)}
            onBlur={() => onArea(sameArea(area, known))}
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="hs-address">Full address</label>
        <textarea
          id="hs-address"
          rows={3}
          value={address}
          maxLength={300}
          disabled={disabled}
          placeholder="Door number, street, landmark"
          onChange={(e) => onAddress(e.target.value)}
        />
      </div>
    </>
  );
}

/* In a customer's detail, for someone on Other: save them as an individual
   house, or correct a house's address. customer: their
   admin_other_area_customers row, or a Villupuram customer's. */
export function SaveAsHouse({ customer, onSaved, onExpired }) {
  const house = isHouse(customer);
  const [area, setArea] = useState(houseArea(customer));
  const [address, setAddress] = useState(houseAddress(customer));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const typed = [customer.flat, customer.other_area_name, customer.address_line].filter(Boolean).join(", ");

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const areas = await db("delivery_areas?select=id,name");
      const other = (areas ?? []).find((a) => isOtherName(a.name));
      if (!other) throw new Error("The Other community is missing, so a house can't be saved.");
      const rows = await db(`customers?id=eq.${customer.id}&select=id`, {
        method: "PATCH",
        body: houseFields({ otherAreaId: other.id, area, address, areas }),
        prefer: "return=representation",
      });
      if (!rows?.length) throw new Error("Nothing was saved. Refresh and try again.");
      await onSaved(`Saved under ${housePlace({ other_area_name: area })}.`);
    } catch (e) {
      if (e instanceof SessionExpired) onExpired?.();
      else setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ad-cu-move" aria-labelledby="cu-house-h">
      <h3 id="cu-house-h">{house ? "House address" : "Save as individual house"}</h3>
      {!house && typed && <p className="ad-note">Saved now: {typed}</p>}
      <HouseFields area={area} address={address} onArea={setArea} onAddress={setAddress} disabled={busy} />
      {err && <div className="ad-err" role="alert">{err}</div>}
      <button type="button" className="ad-step is-primary" disabled={busy || !area.trim()} onClick={save}>
        {busy ? "Saving…" : "Save address"}
      </button>
    </section>
  );
}

/* Customers › Individual houses: everyone saved as a house, by area. */
export function HouseList({ rows, error, loading, onOpen, onReload }) {
  const groups = new Map();
  for (const c of rows ?? []) {
    const k = housePlace(c);
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  return (
    <section className="ad-money ad-cu-other" aria-labelledby="cu-houses-h">
      <div className="ad-money-head">
        <h2 className="ad-h" id="cu-houses-h">Individual houses{rows ? ` (${rows.length})` : ""}</h2>
        <button type="button" className="ad-refresh" onClick={onReload} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <p className="ad-note">Tap a name to correct the address or move them to an apartment.</p>
      {error && <div className="ad-err" role="alert">{error}</div>}
      {rows && rows.length === 0 && <p className="ad-pl-quiet">No individual houses yet.</p>}
      {[...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, list]) => (
        <div key={name} className="ad-dl-comm">
          <h3 className="ad-dl-comm-h">
            <span>{name}</span>
            <span className="ad-dl-comm-n">{list.length}</span>
          </h3>
          <ul className="ad-dl-list ad-cu-otherlist">
            {list.map((c) => (
              <li key={c.id} className="ad-dl-row">
                <div className="ad-dl-who">
                  <div className="ad-dl-name">
                    <button type="button" className="ad-cu-name" onClick={() => onOpen(c)}>{c.name}</button> · {c.phone}
                  </div>
                  <div className="ad-dl-addr">{houseAddress(c) || "No address yet"}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
