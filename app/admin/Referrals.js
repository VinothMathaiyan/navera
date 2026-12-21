"use client";

import { useEffect, useState } from "react";
import { db, dbAll, adminRpc } from "../../lib/admin";

const money = n => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const name = c => c?.name || "Deleted customer";

export function Discount({ order }) {
  return Number(order.reward_discount) > 0 ? (
    <small style={{ display: "block", fontWeight: 400 }}>Referral −{money(order.reward_discount)} included</small>
  ) : null;
}

export function ReferralSettings({ settings, onSaved }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const enabled = data.has("enabled");
    const referrer = Number(data.get("referrer"));
    const friend = Number(data.get("friend"));
    if (!window.confirm(`Switch referrals ${enabled ? "on" : "off"}? Referrer: ${money(referrer)}. New customer: ${money(friend)}.`)) return;
    setBusy(true);
    try {
      const [row] = await db("settings?id=eq.true", {
        method: "PATCH", prefer: "return=representation",
        body: { referral_enabled: enabled, referral_referrer_reward: referrer, referral_friend_reward: friend },
      });
      if (!row) throw new Error("Could not verify the save.");
      onSaved(row);
      setMessage("Referral settings saved.");
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  }
  return (
    <section className="ad-money">
      <h2 className="ad-h">Referral programme</h2>
      <form onSubmit={save} onChange={() => setMessage("")}>
        <label><input type="checkbox" name="enabled" defaultChecked={settings.referral_enabled} /> Enable Refer &amp; Earn</label>
        <div className="field">
          <label htmlFor="referrer">Referrer reward (₹)</label>
          <input id="referrer" name="referrer" type="number" required min="0" max="99999999.99" step="0.01" defaultValue={settings.referral_referrer_reward} />
        </div>
        <div className="field">
          <label htmlFor="friend">New customer reward (₹)</label>
          <input id="friend" name="friend" type="number" required min="0" max="99999999.99" step="0.01" defaultValue={settings.referral_friend_reward} />
        </div>
        <button className="cta" disabled={busy}>Save referral settings</button>
        <p role="status">{message}</p>
      </form>
      <ReferralList />
    </section>
  );
}

function ReferralList() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([
      dbAll("referrals?select=*,sender:customers!referrer_id(name),friend:customers!referred_id(name)&order=created_at.desc,id"),
      dbAll("reward_ledger?select=kind,amount&order=id"),
    ]).then(([rows, ledger]) => {
      let earned = 0, used = 0;
      for (const entry of ledger) {
        const paise = Math.round(Number(entry.amount) * 100);
        if (entry.kind === "earned") earned += paise;
        else used -= paise; // cancelled orders release their discount
      }
      setData({ rows, earned: earned / 100, used: used / 100 });
    }).catch(err => setError(err.message));
  }, []);
  const [limit, setLimit] = useState(10);
  if (!data) return <p role="status">{error || "Loading referrals…"}</p>;
  const { rows, earned, used } = data;
  return <>
    <h2 className="ad-h">Referrals</h2>
    <p>Earned <b>{money(earned)}</b> · Used <b>{money(used)}</b> · Still available <b>{money(earned - used)}</b></p>
    {!rows.length && <p>No referrals yet.</p>}
    <ul className="ad-dup-list">
      {rows.slice(0, limit).map(r => <li key={r.id}>
        <strong>{name(r.sender)} → {name(r.friend)}</strong>
        <span>{new Date(r.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} · {r.status}</span>
        <span>Referrer {money(r.referrer_reward)} · New customer {money(r.friend_reward)}</span>
      </li>)}
    </ul>
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + 10)}>Show more</button>}
  </>;
}

export function ReferredBy({ id }) {
  const [current, setCurrent] = useState(undefined);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    db("customers?select=referred_by&id=eq." + id).then(async ([c]) => {
      const [person] = c.referred_by ? await db("customers?select=name&id=eq." + c.referred_by) : [];
      if (active) setCurrent(c.referred_by ? name(person) : null);
    }).catch(err => setMessage(err.message));
    return () => { active = false; };
  }, [id]);
  useEffect(() => {
    const term = query.replace(/[^\p{L}\p{M}\d ]/gu, "").trim();
    if (!term || selected) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const filter = /\d/.test(term) ? "phone=ilike.*" + term.replace(/ /g, "") : "name=ilike.*" + encodeURIComponent(term);
        const rows = await db(`customers?select=id,name,phone&deleted_at=is.null&id=neq.${id}&${filter}*&order=name&limit=8`);
        if (active) {
          setMatches(rows);
          setMessage(rows.length ? "" : "No matching customers.");
        }
      } catch (err) { if (active) setMessage(err.message); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [id, query, selected]);
  async function save() {
    setBusy(true);
    try {
      await adminRpc("admin_set_referrer", { p_customer_id: id, p_referrer_id: selected.id });
      setCurrent(name(selected));
      setMessage("Referrer saved.");
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  }
  return <div className="field">
    <strong>Referred by</strong> {current && <span>{current}</span>}
    {current === null && <>
      <input aria-label="Search referrer by name or phone" placeholder="Search by name or phone" value={query} disabled={busy}
        onChange={e => { setQuery(e.target.value); setSelected(null); setMatches([]); setMessage(""); }} />
      {matches.map(c => <button className="ad-result" type="button" key={c.id}
        onClick={() => { setSelected(c); setQuery(c.name + " · " + c.phone); setMatches([]); }}>
        {c.name} · {c.phone}
      </button>)}
      {selected && <button className="cta" type="button" disabled={busy} onClick={save}>Save referrer</button>}
    </>}
    <div role="status" className="ad-fieldnote">{message}</div>
  </div>;
}

