"use client";

// Profit & loss view (2026-12-12). Lives under All Orders as a third switch
// (Orders | Customers | P&L) so the four main tabs still fit a phone.
// The maths is in ./pnl-maths.js; this file only loads, shows and records.
//
// Batches, expenses and cost_rates are admin-only tables (RLS is_admin(), no
// anon grant). Writes use return=representation and check the rows came back.

import { Discount } from "./Referrals";
import { useCallback, useEffect, useMemo, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";
import { EXPENSE_CATEGORIES, batchDay, batchSales, batchTotal, computePnl, monthRange, recentMonths } from "./pnl-maths";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym) => `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const day = (iso) => {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MON[m - 1]}`;
};
const rupees = (n) => (n == null ? "—" : (n < 0 ? "−₹" : "₹") + Math.abs(n).toLocaleString("en-IN"));
// Per-pack rates keep their paise (₹2.50 is not ₹3).
const rate = (n) => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const kgText = (n) => `${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg`;
// "N packs delivered (a × 500g, b × 200g) · X kg of Y kg sold", biggest first
// like every pack line in the admin. Samples only when there are some.
function soldLine(s) {
  const sizes = s.sizes.map((z) => `${z.n} × ${z.grams}g`).join(", ");
  const shared = s.batches > 1 ? ` (${s.batches} batches that day)` : "";
  return (
    `${s.packs} pack${s.packs === 1 ? "" : "s"} delivered${sizes ? ` (${sizes})` : ""} · ` +
    `${kgText(s.kgSold)} of ${kgText(s.kgMade)}${shared} sold` +
    (s.samples > 0 ? ` · + ${s.samples} sample${s.samples === 1 ? "" : "s"}` : "")
  );
}
const pct = (x) => (x == null ? "—" : `${x < 0 ? "−" : ""}${Math.abs(Math.round(x * 100))}%`);

function Line({ label, sub, value, strong, minus }) {
  return (
    <div className={"ad-pnl-line" + (strong ? " is-strong" : "")}>
      <div>
        <div className="ad-pnl-l">{label}</div>
        {sub && <div className="ad-pnl-sub">{sub}</div>}
      </div>
      <div className="ad-pnl-v">{minus && value > 0 ? "− " : ""}{rupees(value)}</div>
    </div>
  );
}

function DeleteButton({ what, onYes, busy }) {
  const [sure, setSure] = useState(false);
  if (!sure) {
    return (
      <button type="button" className="ad-editlink" onClick={() => setSure(true)} aria-label={`Delete ${what}`}>
        Delete
      </button>
    );
  }
  return (
    <span className="ad-pnl-sure">
      Delete {what}?{" "}
      <button type="button" className="ad-step is-danger" disabled={busy} onClick={onYes}>Yes, delete</button>{" "}
      <button type="button" className="ad-step" onClick={() => setSure(false)}>Keep</button>
    </span>
  );
}

function BatchForm({ today, rates, suppliers, batches, onSave, onClose, busy }) {
  const [f, setF] = useState({
    tracker_batch_no: String(nextTrackerNo(batches)),
    kind: "bought", batch_date: today, for_delivery_date: "", kg: "", rate_per_kg: "",
    milk_litres: "", milk_rate: "", lemons: "", lemon_rate: "", supplier_id: "", notes: "",
    transport_cost: String(Number(rates?.transport_per_batch ?? 0)),
    labour_cost: String(Number(rates?.labour_per_batch ?? 0)),
  });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const total = batchTotal(f);
  const active = (suppliers ?? []).filter((x) => x.is_active);
  const tno = f.tracker_batch_no.trim();
  const tnoBad = tno !== "" && !(Number.isInteger(Number(tno)) && Number(tno) > 0);
  const tnoTaken = tno !== "" && !tnoBad && (batches ?? []).some((b) => Number(b.tracker_batch_no) === Number(tno));
  const ok = Number(f.kg) > 0 && total > 0 && f.batch_date && f.supplier_id && !tnoBad && !tnoTaken;
  return (
    <form
      className="ad-pnl-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        const n = (v) => (v === "" ? null : Number(v));
        onSave({
          kind: f.kind,
          batch_date: f.batch_date,
          for_delivery_date: f.for_delivery_date || null,
          kg: Number(f.kg),
          total_cost: Math.round(total * 100) / 100,
          milk_litres: f.kind === "made" ? n(f.milk_litres) : null,
          milk_rate: f.kind === "made" ? n(f.milk_rate) : null,
          lemons: f.kind === "made" ? n(f.lemons) : null,
          lemon_rate: f.kind === "made" ? n(f.lemon_rate) : null,
          supplier_id: f.supplier_id,
          tracker_batch_no: tno === "" ? null : Number(tno),
          notes: f.notes.trim() || null,
          transport_cost: Number(f.transport_cost) || 0,
          labour_cost: Number(f.labour_cost) || 0,
        });
      }}
    >
      <div className="ad-filters" role="group" aria-label="How the paneer was made">
        <button type="button" className="ad-filter" aria-pressed={f.kind === "bought"} onClick={() => setF((s) => ({ ...s, kind: "bought" }))}>
          Our team (rate per kg)
        </button>
        <button type="button" className="ad-filter" aria-pressed={f.kind === "made"} onClick={() => setF((s) => ({ ...s, kind: "made" }))}>
          Ourselves (milk + lemons)
        </button>
      </div>
      <div className="ad-pnl-grid">
        <div className="field">
          <label htmlFor="b-tno">Tracker batch no. (optional)</label>
          <input id="b-tno" type="number" inputMode="numeric" step="1" min="1" value={f.tracker_batch_no} onChange={set("tracker_batch_no")} aria-describedby="b-tno-note" />
          <span id="b-tno-note" className={"ad-fieldnote" + (tnoBad || tnoTaken ? " is-err" : "")}>
            {tnoTaken
              ? `Batch ${tno} is already used.`
              : tnoBad
                ? "Use a whole number, or leave it empty."
                : "The Batch No. in the Excel tracker, so the two can be matched. Leave empty if it isn't logged there."}
          </span>
        </div>
        <div className="field"><label htmlFor="b-date">Batch date</label><input id="b-date" type="date" value={f.batch_date} onChange={set("batch_date")} required /></div>
        <div className="field"><label htmlFor="b-for">For delivery on (optional)</label><input id="b-for" type="date" value={f.for_delivery_date} onChange={set("for_delivery_date")} /></div>
        <div className="field"><label htmlFor="b-kg">Paneer (kg)</label><input id="b-kg" type="number" inputMode="decimal" step="0.001" min="0" value={f.kg} onChange={set("kg")} required /></div>
        {f.kind === "bought" ? (
          <div className="field"><label htmlFor="b-rate">Rate (₹ per kg)</label><input id="b-rate" type="number" inputMode="decimal" step="0.01" min="0" value={f.rate_per_kg} onChange={set("rate_per_kg")} required /></div>
        ) : (
          <>
            <div className="field"><label htmlFor="b-ml">Milk (litres)</label><input id="b-ml" type="number" inputMode="decimal" step="0.1" min="0" value={f.milk_litres} onChange={set("milk_litres")} /></div>
            <div className="field"><label htmlFor="b-mr">Milk rate (₹/L)</label><input id="b-mr" type="number" inputMode="decimal" step="0.01" min="0" value={f.milk_rate} onChange={set("milk_rate")} /></div>
            <div className="field"><label htmlFor="b-ln">Lemons</label><input id="b-ln" type="number" inputMode="numeric" step="1" min="0" value={f.lemons} onChange={set("lemons")} /></div>
            <div className="field"><label htmlFor="b-lr">Lemon rate (₹ each)</label><input id="b-lr" type="number" inputMode="decimal" step="0.01" min="0" value={f.lemon_rate} onChange={set("lemon_rate")} /></div>
          </>
        )}
        <div className="field"><label htmlFor="b-tr">Transport for this batch (₹)</label><input id="b-tr" type="number" inputMode="decimal" step="0.01" min="0" value={f.transport_cost} onChange={set("transport_cost")} /></div>
        <div className="field"><label htmlFor="b-lab">Labour for this batch (₹)</label><input id="b-lab" type="number" inputMode="decimal" step="0.01" min="0" value={f.labour_cost} onChange={set("labour_cost")} /></div>
        <div className="field">
          <label htmlFor="b-sup">Supplier</label>
          <select id="b-sup" value={f.supplier_id} onChange={set("supplier_id")} required>
            <option value="">Choose a supplier</option>
            {active.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </div>
        <div className="field"><label htmlFor="b-note">Note (optional)</label><input id="b-note" value={f.notes} onChange={set("notes")} /></div>
      </div>
      {active.length === 0 && (
        <p className="ad-err" role="alert">No suppliers yet. Add one under Settings → Suppliers first.</p>
      )}
      <p className="ad-pnl-total" aria-live="polite">
        {total > 0 && Number(f.kg) > 0
          ? f.kind === "bought"
            ? <>Total <b>{rupees(total)}</b> ({kgText(Number(f.kg))} × {rate(Number(f.rate_per_kg))})</>
            : <>Total <b>{rupees(total)}</b> · {rupees(total / Number(f.kg))} per kg</>
          : f.kind === "bought"
            ? "Enter the kg and the rate per kg, and the total is worked out for you."
            : "Enter the kg, milk and lemons, and the total and cost per kg are worked out for you."}
      </p>
      <div className="ad-confirm-actions">
        <button type="submit" className="cta" disabled={!ok || busy}>{busy ? "Saving…" : "Save batch"}</button>
        <button type="button" className="ad-step" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

function ExpenseForm({ today, onSave, onClose, busy }) {
  const [f, setF] = useState({ expense_date: today, category: "transport", amount: "", note: "" });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const ok = Number(f.amount) > 0 && f.expense_date;
  return (
    <form
      className="ad-pnl-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSave({ expense_date: f.expense_date, category: f.category, amount: Number(f.amount), note: f.note.trim() || null });
      }}
    >
      <div className="ad-filters" role="group" aria-label="Kind of expense">
        {EXPENSE_CATEGORIES.map((c) => (
          <button key={c.key} type="button" className="ad-filter" aria-pressed={f.category === c.key} onClick={() => setF((s) => ({ ...s, category: c.key }))}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="ad-pnl-grid">
        <div className="field"><label htmlFor="e-date">Date</label><input id="e-date" type="date" value={f.expense_date} onChange={set("expense_date")} required /></div>
        <div className="field"><label htmlFor="e-amt">Amount (₹)</label><input id="e-amt" type="number" inputMode="decimal" step="0.01" min="0" value={f.amount} onChange={set("amount")} required /></div>
        <div className="field ad-pnl-wide"><label htmlFor="e-note">Note (optional)</label><input id="e-note" value={f.note} onChange={set("note")} placeholder="e.g. Trip to Chennai, Sat delivery" /></div>
      </div>
      <div className="ad-confirm-actions">
        <button type="submit" className="cta" disabled={!ok || busy}>{busy ? "Saving…" : "Save expense"}</button>
        <button type="button" className="ad-step" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

const RATE_KEYS = ["label_per_pack", "pouch_per_pack", "transport_per_batch", "labour_per_batch"];

// Next free Excel tracker batch number: one past the highest used.
function nextTrackerNo(batches) {
  return Math.max(0, ...(batches ?? []).map((b) => Number(b.tracker_batch_no) || 0)) + 1;
}

export default function Pnl({ orders, today, onExpired }) {
  const months = useMemo(() => recentMonths(today, 6), [today]);
  const [ym, setYm] = useState(months[0]);
  const [batches, setBatches] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [rates, setRates] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [rateDraft, setRateDraft] = useState({ label_per_pack: "", pouch_per_pack: "", transport_per_batch: "", labour_per_batch: "" });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState(null); // "batch" | "expense" | null

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, e, r, sp] = await Promise.all([
        db("batches?select=*,supplier_ref:suppliers(name)&order=batch_date.desc,created_at.desc"),
        db("expenses?select=*&order=expense_date.desc,created_at.desc"),
        db("cost_rates?select=*&limit=1"),
        db("suppliers?select=id,name,is_active&order=sort_order,name"),
      ]);
      setSuppliers(sp ?? []);
      setBatches(b ?? []);
      setExpenses(e ?? []);
      const rr = r?.[0] ?? { label_per_pack: 0, pouch_per_pack: 0, transport_per_batch: 0, labour_per_batch: 0 };
      setRates(rr);
      setRateDraft(Object.fromEntries(RATE_KEYS.map((k) => [k, String(Number(rr[k] ?? 0))])));
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setMsg({ ok: false, text: err.message });
    } finally {
      setLoading(false);
    }
  }, [onExpired]);

  useEffect(() => {
    load();
  }, [load]);

  async function write(path, opts, okText) {
    setBusy(true);
    setMsg(null);
    try {
      const rows = await db(path, { ...opts, prefer: "return=representation" });
      if (!rows || rows.length === 0) throw new Error("Nothing was saved. Please try again.");
      await load();
      setMsg({ ok: true, text: okText });
      return true;
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setMsg({ ok: false, text: err.message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const { from, to } = monthRange(ym);
  const p = useMemo(
    () => computePnl({ orders, batches, expenses, rates, from, to }),
    [orders, batches, expenses, rates, from, to]
  );
  const trend = useMemo(
    () => months.map((m) => ({ m, ...computePnl({ orders, batches, expenses, rates, ...monthRange(m) }) })),
    [months, orders, batches, expenses, rates]
  );
  const sold = useMemo(() => batchSales(batches, orders), [batches, orders]);
  const monthBatches = batches.filter((b) => batchDay(b) >= from && batchDay(b) <= to);
  const monthExpenses = expenses.filter((e) => e.expense_date >= from && e.expense_date <= to);
  const catLabel = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.key, c.label]));
  const rateDirty =
    rates &&
    RATE_KEYS.some((k) => Number(rateDraft[k]) !== Number(rates[k] ?? 0));

  // No figures until batches, expenses and rates have all arrived: drawn
  // earlier, profit reads as the whole of sales (100%) for a moment, which is
  // exactly the number someone glances at and walks away with.
  if (!rates) {
    return (
      <section className="ad-section ad-pnl">
        <div className="ad-orders-head">
          <h2 className="ad-h">Profit &amp; loss</h2>
          <button type="button" className="ad-refresh" onClick={load} disabled={loading}>
            {loading ? "Loading…" : "Try again"}
          </button>
        </div>
        {msg && !msg.ok ? (
          <div className="ad-err">Could not load the costs: {msg.text}</div>
        ) : (
          <div className="ad-empty">Loading batches and costs…</div>
        )}
      </section>
    );
  }

  return (
    <section className="ad-section ad-pnl">
      <div className="ad-orders-head">
        <h2 className="ad-h">Profit &amp; loss</h2>
        <button type="button" className="ad-refresh" onClick={load} disabled={loading || busy}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      <div className="ad-datequick-row" role="group" aria-label="Month">
        {months.map((m) => (
          <button key={m} type="button" className="ad-filter" aria-pressed={ym === m} onClick={() => setYm(m)}>
            {monthLabel(m)}
          </button>
        ))}
      </div>

      {msg && <div className={msg.ok ? "ad-ok" : "ad-err"}>{msg.text}</div>}

      {/* Warnings first: a profit figure with a missing cost reads too high. */}
      {p.kgPacked > 0 && p.batches === 0 && (
        <div className="ad-err" role="alert">
          No paneer batches recorded for {monthLabel(ym)}, but {kgText(p.kgPacked)} was packed. Add the batches
          below, or the profit will read too high.
        </div>
      )}
      {p.batches > 0 && p.missingKg > 0 && (
        <div className="ad-pnl-warn" role="alert">
          {kgText(p.kgPacked)} was packed but only {kgText(p.kgBought)} of batches are recorded. A batch of about{" "}
          {kgText(p.missingKg)} may be missing.
        </div>
      )}

      <div className="ad-money ad-pnl-card">
        <Line
          label="Sales billed"
          sub={`${p.saleOrders} orders · ${kgText(p.kgSold)} sold · ${rupees(p.collected)} collected, ${rupees(p.outstanding)} still to collect${p.referralDiscount ? " · Referral discounts already deducted: " + rupees(p.referralDiscount) : ""}`}
          value={p.billed}
          strong
        />
        <div className="ad-pnl-h">Costs</div>
        <Line
          label="Paneer"
          sub={p.batches ? `${p.batches} batch${p.batches === 1 ? "" : "es"} · ${kgText(p.kgBought)} · ${rupees(p.costPerKg)} per kg` : "no batches recorded"}
          value={p.paneerCost}
          minus
        />
        <Line label="Labels" sub={`${p.packs} packs × ${rate(rates?.label_per_pack ?? 0)}`} value={p.labelCost} minus />
        <Line
          label="Pouches"
          sub={Number(rates?.pouch_per_pack ?? 0) > 0 ? `${p.packs} packs × ${rate(rates.pouch_per_pack)}` : "pouch cost per pack not set yet (below)"}
          value={p.pouchCost}
          minus
        />
        {EXPENSE_CATEGORIES.map((c) => {
          const perBatch = c.key === "transport" ? p.batchTransport : c.key === "wages" ? p.batchLabour : 0;
          const extra = p.extraExpenses[c.key];
          const parts = [];
          if (perBatch > 0) parts.push(`${rupees(perBatch)} across ${p.batches} batch${p.batches === 1 ? "" : "es"}`);
          if (perBatch > 0 && extra > 0) parts.push(`${rupees(extra)} extra`);
          return <Line key={c.key} label={c.label} sub={parts.join(" + ") || undefined} value={p.expenses[c.key]} minus />;
        })}
        <Line label="Total costs" value={p.totalCosts} strong />
        <div className={"ad-pnl-profit" + (p.profit < 0 ? " is-loss" : "")}>
          <div>
            <div className="ad-pnl-l">{p.profit < 0 ? "Loss" : "Profit"}</div>
            <div className="ad-pnl-sub">
              {pct(p.marginPct)} of sales{p.profitPerKgSold != null && ` · ${rupees(p.profitPerKgSold)} per kg sold`}
            </div>
          </div>
          <div className="ad-pnl-big">{rupees(p.profit)}</div>
        </div>
        <div className="ad-pnl-notes">
          <div>
            <b>Wastage:</b>{" "}
            {p.batches === 0
              ? "needs the month's batches."
              : p.wastageKg > 0
                ? `paid for ${kgText(p.kgBought)}, packed ${kgText(p.kgPacked)} → ${kgText(p.wastageKg)} not packed (about ${rupees(p.wastageValue)}).`
                : p.missingKg > 0
                  ? "can't be worked out until the missing batch is added."
                  : `none — everything paid for was packed (${kgText(p.kgPacked)}).`}
          </div>
          {p.kgSample > 0 && (
            <div>
              <b>Samples:</b> {kgText(p.kgSample)} given free
              {p.sampleCostAtCost != null && `, about ${rupees(p.sampleCostAtCost)} at cost`}. Already inside the paneer
              cost above, not subtracted twice.
            </div>
          )}
          <div>
            Sales and packs count orders delivered in {monthLabel(ym)}. A batch counts in the month of the delivery it
            was made for (or its batch date if that is blank).
          </div>
        </div>
      </div>

      <h3 className="ad-h ad-pnl-sec">Last six months</h3>
      <div className="ad-tablewrap">
        <table className="ad-table ad-pnl-trend">
          <thead>
            <tr><th scope="col">Month</th><th scope="col" className="num">Sales</th><th scope="col" className="num">Costs</th><th scope="col" className="num">Profit</th><th scope="col" className="num">Margin</th></tr>
          </thead>
          <tbody>
            {trend.map((t) => (
              <tr key={t.m} className={t.m === ym ? "is-chosen" : ""}>
                <th scope="row">{monthLabel(t.m)}{t.kgPacked > 0 && t.batches === 0 && " *"}</th>
                <td className="num">{rupees(t.billed)}<Discount order={{ reward_discount: t.referralDiscount }} /></td>
                <td className="num">{rupees(t.totalCosts)}</td>
                <td className="num">{rupees(t.profit)}</td>
                <td className="num">{pct(t.marginPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {trend.some((t) => t.kgPacked > 0 && t.batches === 0) && (
        <p className="ad-note">* No paneer batches recorded for that month, so its profit reads too high.</p>
      )}

      <div className="ad-orders-head ad-pnl-sec">
        <h3 className="ad-h">Paneer batches · {monthLabel(ym)}</h3>
        {form !== "batch" && (
          <button type="button" className="ad-refresh" onClick={() => setForm("batch")}>+ Add batch</button>
        )}
      </div>
      {form === "batch" && (
        <BatchForm
          today={today}
          rates={rates}
          suppliers={suppliers}
          batches={batches}
          busy={busy}
          onClose={() => setForm(null)}
          onSave={async (row) => {
            if (await write("batches?select=id", { method: "POST", body: row }, "Batch saved.")) setForm(null);
          }}
        />
      )}
      {monthBatches.length === 0 ? (
        <p className="ad-pl-quiet">No batches for this month yet.</p>
      ) : (
        <ul className="ad-dl-list">
          {monthBatches.map((b) => (
            <li key={b.id} className="ad-pnl-row">
              <div>
                <div className="ad-dl-name">
                  <strong>{day(b.batch_date)}</strong> · {b.kind === "bought" ? "Our team (rate per kg)" : "Ourselves (milk + lemons)"}
                  {b.tracker_batch_no && <span className="ad-pl-tag">Batch {b.tracker_batch_no}</span>}
                </div>
                <div className="ad-dl-meta">
                  {kgText(Number(b.kg))} · {rupees(Number(b.total_cost))} · {rupees(Number(b.total_cost) / Number(b.kg))}/kg
                  {b.for_delivery_date && ` · for ${day(b.for_delivery_date)}`}
                  {b.kind === "made" && b.milk_litres && ` · ${Number(b.milk_litres)} L milk, ${b.lemons ?? "?"} lemons`}
                  {(b.supplier_ref?.name || b.supplier) && ` · ${b.supplier_ref?.name || b.supplier}`}
                </div>
                {sold.get(b.id) && (
                  <div
                    className="ad-dl-meta"
                    title={`Orders delivered ${day(sold.get(b.id).from)} – ${sold.get(b.id).to ? day(sold.get(b.id).to) : "now"}`}
                  >
                    {soldLine(sold.get(b.id))}
                  </div>
                )}
                {(Number(b.transport_cost) > 0 || Number(b.labour_cost) > 0) && (
                  <div className="ad-dl-meta">
                    Transport {rupees(Number(b.transport_cost))} · Labour {rupees(Number(b.labour_cost))}
                  </div>
                )}
              </div>
              <DeleteButton
                what="this batch"
                busy={busy}
                onYes={() => write(`batches?id=eq.${b.id}&select=id`, { method: "DELETE" }, "Batch deleted.")}
              />
            </li>
          ))}
        </ul>
      )}

      <div className="ad-orders-head ad-pnl-sec">
        <h3 className="ad-h">Expenses · {monthLabel(ym)}</h3>
        {form !== "expense" && (
          <button type="button" className="ad-refresh" onClick={() => setForm("expense")}>+ Add expense</button>
        )}
      </div>
      {form === "expense" && (
        <ExpenseForm
          today={today}
          busy={busy}
          onClose={() => setForm(null)}
          onSave={async (row) => {
            if (await write("expenses?select=id", { method: "POST", body: row }, "Expense saved.")) setForm(null);
          }}
        />
      )}
      {monthExpenses.length === 0 ? (
        <p className="ad-pl-quiet">No expenses recorded for this month yet.</p>
      ) : (
        <ul className="ad-dl-list">
          {monthExpenses.map((e) => (
            <li key={e.id} className="ad-pnl-row">
              <div>
                <div className="ad-dl-name">
                  <strong>{day(e.expense_date)}</strong> · {catLabel[e.category] ?? e.category} · {rupees(Number(e.amount))}
                </div>
                {e.note && <div className="ad-dl-meta">{e.note}</div>}
              </div>
              <DeleteButton
                what="this expense"
                busy={busy}
                onYes={() => write(`expenses?id=eq.${e.id}&select=id`, { method: "DELETE" }, "Expense deleted.")}
              />
            </li>
          ))}
        </ul>
      )}

      <h3 className="ad-h ad-pnl-sec">Standard costs</h3>
      <p className="ad-note">
        Label and pouch are charged on every pack sent out, samples included; use the &quot;Packaging&quot; expense
        only for things bought separately, like boxes or ice. Transport and labour per batch are filled in on each
        new batch (you can change them there); changing them here does not alter batches already saved.
      </p>
      <form
        className="ad-pnl-grid"
        onSubmit={(e) => {
          e.preventDefault();
          write(
            "cost_rates?id=eq.true&select=id",
            {
              method: "PATCH",
              body: {
                ...Object.fromEntries(RATE_KEYS.map((k) => [k, Number(rateDraft[k]) || 0])),
                updated_at: new Date().toISOString(),
              },
            },
            "Standard costs saved."
          );
        }}
      >
        <div className="field"><label htmlFor="r-label">Label (₹ per pack)</label><input id="r-label" type="number" inputMode="decimal" step="0.01" min="0" value={rateDraft.label_per_pack} onChange={(e) => setRateDraft((s) => ({ ...s, label_per_pack: e.target.value }))} /></div>
        <div className="field"><label htmlFor="r-pouch">Pouch (₹ per pack)</label><input id="r-pouch" type="number" inputMode="decimal" step="0.01" min="0" value={rateDraft.pouch_per_pack} onChange={(e) => setRateDraft((s) => ({ ...s, pouch_per_pack: e.target.value }))} /></div>
        <div className="field"><label htmlFor="r-tr">Transport (₹ per batch)</label><input id="r-tr" type="number" inputMode="decimal" step="0.01" min="0" value={rateDraft.transport_per_batch} onChange={(e) => setRateDraft((s) => ({ ...s, transport_per_batch: e.target.value }))} /></div>
        <div className="field"><label htmlFor="r-lab">Labour (₹ per batch)</label><input id="r-lab" type="number" inputMode="decimal" step="0.01" min="0" value={rateDraft.labour_per_batch} onChange={(e) => setRateDraft((s) => ({ ...s, labour_per_batch: e.target.value }))} /></div>
        <div className="ad-pnl-wide">
          <button type="submit" className="cta" disabled={!rateDirty || busy}>Save standard costs</button>
        </div>
      </form>
    </section>
  );
}
