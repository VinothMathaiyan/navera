"use client";

// The fifth area of the admin, added 2026-12-11 (round 2): weekly plans,
// wallet, day requests and ratings. One "More" tab with a switch inside, so
// the four tabs that were already there keep their place and their width on a
// 360px handset.
//
// Reads go straight to the tables, as everywhere else in the admin (RLS lets
// is_admin() read them). The one exception is wallet money: balance and held
// come from admin_wallet_summary and credit goes in through
// admin_wallet_adjust — the ledger is append-only and nothing here writes it.
// The only direct writes on this tab are day_requests.handled_at and
// reviews.approved.

import { useCallback, useEffect, useMemo, useState } from "react";
import { adminRpc, db, SessionExpired } from "../../lib/admin";
import { placeOf, whereText } from "./place";
import {
  buildShortList,
  checkCredit,
  CREDIT_TYPES,
  customerSearchPath,
  deliveredRatings,
  ENTRY_LABEL,
  filterPlans,
  isOpenRequest,
  movedNote,
  NOTE_PICKS,
  openRequestCount,
  PLAN_PAYMENT_LABEL,
  planArea,
  planPacks,
  planMessage,
  planPrice,
  planStatusText,
  REQUEST_REASON_LABEL,
  requestArea,
  requestMessage,
  rupees,
  shortDate,
  shortMessage,
  stampDate,
  stars,
  upcomingSkips,
  weekdayName,
} from "./more-rules";
import {
  BODY_MAX,
  checkNotice,
  confirmText as noticeConfirmText,
  groupAdminMessages,
  HISTORY_PATH,
  historyText,
  recipientsPath,
  sentText,
  TITLE_MAX,
  TYPES as NOTICE_TYPES,
  DEFAULT_TYPE as NOTICE_DEFAULT_TYPE,
  typeOf as noticeTypeOf,
} from "./notify-rules";

const wa = (phone, text) =>
  phone ? `https://wa.me/91${phone}?text=${encodeURIComponent(text)}` : null;

// Every outbound WhatsApp control is a real anchor in a new tab, as on the
// order card: WhatsApp's own Send still has to be pressed.
function WaLink({ phone, text, children }) {
  const href = wa(phone, text);
  if (!href) return null;
  return (
    <a className="ad-wa ad-mo-wa" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

// One read with the usual error handling: SessionExpired drops to the login
// form, anything else is shown on the section.
function useLoad(path, onExpired) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    setError(null);
    try {
      setRows((await db(path)) ?? []);
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [path, onExpired]);
  useEffect(() => {
    load();
  }, [load]);
  return { rows, error, loading, load, setRows };
}

const SECTIONS = [
  { key: "plans", label: "Weekly plans" },
  { key: "wallet", label: "Wallet" },
  { key: "requests", label: "Day requests" },
  { key: "ratings", label: "Ratings" },
  { key: "notify", label: "Send notification" },
];

export default function More({ settings, today, areas, openRequests, onRequestsChanged, onExpired }) {
  const [section, setSection] = useState("plans");
  const timezone = settings?.timezone ?? "Asia/Kolkata";

  return (
    <section className="ad-section">
      <div className="ad-filters ad-allswitch ad-mo-switch" role="group" aria-label="Show">
        {SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            className="ad-filter"
            aria-pressed={section === s.key}
            onClick={() => setSection(s.key)}
          >
            {s.label}
            {s.key === "requests" && openRequests > 0 && (
              <span className="ad-count" aria-label={`, ${openRequests} open`}>
                {openRequests}
              </span>
            )}
          </button>
        ))}
      </div>

      {section === "plans" && <Plans today={today} onExpired={onExpired} />}
      {section === "wallet" && <Wallet timezone={timezone} onExpired={onExpired} />}
      {section === "requests" && (
        <Requests timezone={timezone} onChanged={onRequestsChanged} onExpired={onExpired} />
      )}
      {section === "ratings" && <Ratings timezone={timezone} onExpired={onExpired} />}
      {section === "notify" && <Notify areas={areas ?? []} timezone={timezone} onExpired={onExpired} />}
    </section>
  );
}

/* ================================================== 1. weekly plans */

const PLAN_SELECT =
  "id,status,weekday,payment_choice,paused_from,paused_until,started_on," +
  "moved_reason,moved_from_weekday,moved_until," +
  "customer:customers(id,name,phone,flat,home_type,other_area_name,address_line,area:delivery_areas(name))," +
  "items:subscription_items(quantity,product:products(weight_grams,price,subscriber_price))," +
  "skips:subscription_skips(delivery_date)";

function Plans({ today, onExpired }) {
  const { rows, error, loading, load } = useLoad(
    `subscriptions?select=${PLAN_SELECT}&order=weekday.asc,created_at.asc,id.asc`,
    onExpired
  );
  const [status, setStatus] = useState("live");
  const [area, setArea] = useState("");

  const all = rows ?? [];
  const areas = useMemo(
    () => [...new Set(all.map(planArea).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [all]
  );
  const shown = filterPlans(all, status, area);

  return (
    <>
      <div className="ad-orders-head">
        <h2 className="ad-h">Weekly plans</h2>
        <button type="button" className="ad-refresh" onClick={load} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <p className="ad-note">
        Read-only. The price is one delivery at the subscriber price — the
        same sum the weekly orders are made at.
      </p>

      <div className="ad-orders-picks">
        <div className="field">
          <label htmlFor="plan-status">Status</label>
          <select id="plan-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="live">Active and paused</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="plan-area">Apartment</label>
          <select id="plan-area" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">All apartments</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <div className="ad-err">{error}</div>}
      {rows && shown.length === 0 && <div className="ad-empty">No plans match.</div>}

      <div className="ad-orderlist">
        {shown.map((p) => {
          const c = p.customer ?? {};
          const skips = upcomingSkips(p.skips, today);
          const moved = movedNote(p);
          return (
            <article key={p.id} className={`ad-mo-card plan-${p.status}`}>
              <div className="ad-order-top">
                <div>
                  <div className="ad-order-name">{c.name ?? "Unknown"}</div>
                  <div className="ad-order-where">
                    {whereText(c)} · {c.phone ?? "—"}
                  </div>
                </div>
                <span className={`ad-status st-plan-${p.status}`}>{planStatusText(p)}</span>
              </div>
              <div className="ad-order-packs">
                {weekdayName(p.weekday)} · {planPacks(p.items) || "No packs"}
              </div>
              <div className="ad-order-line">
                <span>{PLAN_PAYMENT_LABEL[p.payment_choice] ?? p.payment_choice}</span>
                <span>{rupees(planPrice(p.items))} per delivery</span>
              </div>
              {moved && <div className="ad-order-note">{moved}</div>}
              <div className="ad-mo-sub">
                {skips.length > 0
                  ? `Skipping ${skips.map(shortDate).join(", ")}`
                  : "No upcoming skips"}
              </div>
              <div className="ad-mo-actions">
                <WaLink phone={c.phone} text={planMessage(p)}>
                  WhatsApp
                </WaLink>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

/* ================================================== 2. wallet */

const SHORT_ORDER_SELECT =
  "id,reference,delivery_date,status,payment_status,wallet_short,total," +
  "customer:customers(id,name,phone,flat,home_type,other_area_name,address_line,area:delivery_areas(name))";

function Wallet({ timezone, onExpired }) {
  return (
    <>
      <ShortList timezone={timezone} onExpired={onExpired} />
      <CustomerWallet timezone={timezone} onExpired={onExpired} />
    </>
  );
}

function ShortList({ timezone, onExpired }) {
  const orders = useLoad(
    `orders?select=${SHORT_ORDER_SELECT}&wallet_short=is.true&payment_status=eq.pending` +
      `&status=neq.cancelled&order=delivery_date.asc,id.asc`,
    onExpired
  );
  const failures = useLoad(
    "wallet_debit_failures?select=order_id,needed,balance,created_at," +
      `customer:customers(id,name,phone,flat,home_type,other_area_name,address_line,area:delivery_areas(name)),order:orders(${SHORT_ORDER_SELECT})` +
      "&order=created_at.desc",
    onExpired
  );
  const rows = buildShortList(orders.rows, failures.rows);
  const loading = orders.loading || failures.loading;

  return (
    <>
      <div className="ad-orders-head">
        <h2 className="ad-h">Wallet short — collect by hand</h2>
        <button
          type="button"
          className="ad-refresh"
          disabled={loading}
          onClick={() => {
            orders.load();
            failures.load();
          }}
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <p className="ad-note">
        Unpaid orders the wallet could not cover. Collect by cash or UPI and
        mark them paid on Deliver (To collect) or in All Orders.
      </p>
      {(orders.error || failures.error) && (
        <div className="ad-err">{orders.error || failures.error}</div>
      )}
      {orders.rows && failures.rows && rows.length === 0 && (
        <div className="ad-empty">Nothing to collect.</div>
      )}
      {rows.length > 0 && (
        <div className="ad-tablewrap">
          <table className="ad-table ad-mo-table">
            <caption className="sr-only">Unpaid orders the wallet could not cover</caption>
            <thead>
              <tr>
                <th scope="col">Customer</th>
                <th scope="col">Order</th>
                <th scope="col" className="num">Needed</th>
                <th scope="col" className="num">Balance at delivery</th>
                <th scope="col"><span className="sr-only">WhatsApp</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.orderId}>
                  <th scope="row">
                    {r.customer?.name ?? "—"}
                    <span className="ad-table-sub">
                      {whereText(r.customer)} ·{" "}
                      {r.customer?.phone ?? "—"}
                    </span>
                  </th>
                  <td>
                    {r.order?.reference ?? "—"}
                    <span className="ad-table-sub">for {shortDate(r.order?.delivery_date)}</span>
                  </td>
                  <td className="num">{rupees(r.needed)}</td>
                  <td className="num">
                    {r.balance === null ? "—" : rupees(r.balance)}
                    {r.failedAt && (
                      <span className="ad-table-sub">{stampDate(r.failedAt, timezone)}</span>
                    )}
                  </td>
                  <td className="act">
                    <WaLink phone={r.customer?.phone} text={shortMessage(r)}>
                      WhatsApp
                    </WaLink>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const LEDGER_SELECT = "id,entry_type,amount,note,created_at,order:orders(reference)";

function CustomerWallet({ timezone, onExpired }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [searchError, setSearchError] = useState(null);
  const [searching, setSearching] = useState(false);
  const [customer, setCustomer] = useState(null);

  async function search(e) {
    e.preventDefault();
    const path = customerSearchPath(q);
    setSearchError(null);
    if (!path) {
      setSearchError("Type at least two letters or digits of a name or phone.");
      return;
    }
    setSearching(true);
    try {
      setResults((await db(path)) ?? []);
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setSearchError(err.message);
    } finally {
      setSearching(false);
    }
  }

  return (
    <>
      <div className="ad-orders-head ad-mo-gap">
        <h2 className="ad-h">Customer wallet</h2>
      </div>
      <form className="ad-mo-search" onSubmit={search} role="search">
        <div className="field">
          <label htmlFor="wallet-q">Name or phone</label>
          <input
            id="wallet-q"
            type="search"
            value={q}
            autoComplete="off"
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <button type="submit" className="ad-step is-primary" disabled={searching}>
          {searching ? "…" : "Find"}
        </button>
      </form>
      {searchError && <div className="ad-err">{searchError}</div>}
      {results && results.length === 0 && <div className="ad-empty">No customer found.</div>}
      {results && results.length > 0 && !customer && (
        <ul className="ad-mo-results">
          {results.map((c) => (
            <li key={c.id}>
              <button type="button" className="ad-mo-pick" onClick={() => setCustomer(c)}>
                <strong>{c.name}</strong>
                <span>
                  {c.phone} · {whereText(c)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {customer && (
        <WalletDetail
          key={customer.id}
          customer={customer}
          timezone={timezone}
          onClose={() => setCustomer(null)}
          onExpired={onExpired}
        />
      )}
    </>
  );
}

function WalletDetail({ customer, timezone, onClose, onExpired }) {
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState(null);
  const history = useLoad(
    `wallet_ledger?select=${LEDGER_SELECT}&customer_id=eq.${customer.id}` +
      "&order=created_at.desc,id.desc",
    onExpired
  );

  const loadSummary = useCallback(async () => {
    setSummaryError(null);
    try {
      setSummary(await adminRpc("admin_wallet_summary", { p_customer_id: customer.id }));
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setSummaryError(e.message);
    }
  }, [customer.id, onExpired]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  return (
    <div className="ad-mo-wallet">
      <div className="ad-order-top">
        <div>
          <div className="ad-order-name">{customer.name}</div>
          <div className="ad-order-where">
            {customer.phone} · {whereText(customer)}
          </div>
        </div>
        <button type="button" className="ad-mini" onClick={onClose}>
          Change
        </button>
      </div>

      {summaryError && <div className="ad-err">{summaryError}</div>}
      <div className="ad-money-row">
        <div className="ad-money-fig">
          <div className="n">{summary ? rupees(summary.balance) : "…"}</div>
          <div className="l">balance</div>
        </div>
        <div className="ad-money-fig">
          <div className="n">{summary ? rupees(summary.reserved) : "…"}</div>
          <div className="l">held for orders</div>
        </div>
      </div>

      <AddCredit
        customer={customer}
        onDone={() => {
          loadSummary();
          history.load();
        }}
        onExpired={onExpired}
      />

      <h3 className="ad-sub">History</h3>
      {history.error && <div className="ad-err">{history.error}</div>}
      {history.rows && history.rows.length === 0 && (
        <div className="ad-empty">No wallet activity yet.</div>
      )}
      {history.rows && history.rows.length > 0 && (
        <div className="ad-tablewrap">
          <table className="ad-table ad-mo-table">
            <caption className="sr-only">Wallet history, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Type</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">Note</th>
                <th scope="col">Order</th>
              </tr>
            </thead>
            <tbody>
              {history.rows.map((h) => (
                <tr key={h.id}>
                  <th scope="row">{stampDate(h.created_at, timezone)}</th>
                  <td>{ENTRY_LABEL[h.entry_type] ?? h.entry_type}</td>
                  <td className={"num" + (Number(h.amount) < 0 ? " is-neg" : "")}>
                    {Number(h.amount) < 0 ? "−" : "+"}
                    {rupees(Math.abs(Number(h.amount)))}
                  </td>
                  <td>{h.note ?? "—"}</td>
                  <td>{h.order?.reference ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AddCredit({ customer, onDone, onExpired }) {
  const [amount, setAmount] = useState("");
  const [type, setType] = useState("welcome");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const typeLabel = CREDIT_TYPES.find((t) => t.value === type)?.label ?? type;
  const a = Number(amount);

  function review(e) {
    e.preventDefault();
    setDone(null);
    const problem = checkCredit({ amount, type, note });
    setError(problem);
    if (!problem) setConfirming(true);
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await adminRpc("admin_wallet_adjust", {
        p_customer_id: customer.id,
        p_amount: a,
        p_type: type,
        p_note: note.trim(),
      });
      setDone(`Done. New balance ${rupees(r?.balance)}.`);
      setAmount("");
      setNote("");
      setConfirming(false);
      onDone();
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else {
        // The database's own words, as written.
        setError(e.message);
        setConfirming(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ad-mo-credit" onSubmit={review}>
      <h3 className="ad-sub">Add credit</h3>
      <div className="ad-pair">
        <div className="field">
          <label htmlFor="credit-amount">Amount (₹)</label>
          <input
            id="credit-amount"
            type="number"
            inputMode="decimal"
            step="0.01"
            value={amount}
            disabled={confirming}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="credit-type">Type</label>
          <select
            id="credit-type"
            value={type}
            disabled={confirming}
            onChange={(e) => setType(e.target.value)}
          >
            {CREDIT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="credit-note">Short note</label>
        <input
          id="credit-note"
          type="text"
          maxLength={200}
          value={note}
          disabled={confirming}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="ad-mo-picks" role="group" aria-label="Quick notes">
        {NOTE_PICKS.map((p) => (
          <button
            key={p.note}
            type="button"
            className="ad-filter"
            aria-pressed={note === p.note}
            disabled={confirming}
            onClick={() => {
              setNote(p.note);
              setType(p.type);
            }}
          >
            {p.note}
          </button>
        ))}
      </div>
      <p className="ad-table-sub">
        Only an adjustment can be negative, to take money out.
      </p>

      {error && <div className="ad-err" role="alert">{error}</div>}
      {done && <div className="ad-notice" role="status">{done}</div>}

      {confirming ? (
        <div className="ad-confirm" role="alert">
          <span>
            {a < 0
              ? `Take ${rupees(Math.abs(a))} out of ${customer.name}'s wallet as an adjustment?`
              : `Add ${rupees(a)} to ${customer.name}'s wallet as ${typeLabel.toLowerCase()}?`}{" "}
            Note: “{note.trim()}”. This goes into the wallet ledger and cannot
            be edited afterwards.
          </span>
          <div className="ad-confirm-actions">
            <button type="button" className="ad-step is-primary" disabled={busy} onClick={send}>
              {busy ? "Saving…" : "Yes, add it"}
            </button>
            <button type="button" className="ad-step" disabled={busy} onClick={() => setConfirming(false)}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <button type="submit" className="ad-step is-primary ad-mo-full">
          Review
        </button>
      )}
    </form>
  );
}

/* ================================================== 3. day requests */

const REQUEST_SELECT =
  "id,reason,preferred_weekday,note,created_at,handled_at," +
  "customer:customers(name,phone,flat,home_type,other_area_name,address_line,area:delivery_areas(name))," +
  "area:delivery_areas(name),order:orders(reference)";

function Requests({ timezone, onChanged, onExpired }) {
  const { rows, error, loading, load, setRows } = useLoad(
    `day_requests?select=${REQUEST_SELECT}&order=created_at.desc,id.desc`,
    onExpired
  );
  const [show, setShow] = useState("open");
  const [busyId, setBusyId] = useState(null);
  const [rowError, setRowError] = useState(null);

  const all = rows ?? [];
  const open = openRequestCount(all);
  const shown = all.filter((r) => (show === "open" ? isOpenRequest(r) : !isOpenRequest(r)));

  async function toggle(r) {
    setBusyId(r.id);
    setRowError(null);
    const handled_at = isOpenRequest(r) ? new Date().toISOString() : null;
    try {
      const out = await db(`day_requests?id=eq.${r.id}&select=id,handled_at`, {
        method: "PATCH",
        body: { handled_at },
        prefer: "return=representation",
      });
      if (!out || out.length === 0) throw new Error("Nothing was changed — refresh and try again.");
      const next = all.map((x) => (x.id === r.id ? { ...x, handled_at: out[0].handled_at } : x));
      setRows(next);
      onChanged?.(openRequestCount(next));
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setRowError(`${e.message}`);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="ad-orders-head">
        <h2 className="ad-h">Day requests</h2>
        <button
          type="button"
          className="ad-refresh"
          disabled={loading}
          onClick={async () => {
            await load();
          }}
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <div className="ad-filters" role="group" aria-label="Show requests">
        <button
          type="button"
          className="ad-filter"
          aria-pressed={show === "open"}
          onClick={() => setShow("open")}
        >
          Open ({open})
        </button>
        <button
          type="button"
          className="ad-filter"
          aria-pressed={show === "done"}
          onClick={() => setShow("done")}
        >
          Followed up ({all.length - open})
        </button>
      </div>

      {(error || rowError) && <div className="ad-err" role="alert">{error || rowError}</div>}
      {rows && shown.length === 0 && (
        <div className="ad-empty">{show === "open" ? "No open requests." : "Nothing marked followed up yet."}</div>
      )}

      <div className="ad-orderlist">
        {shown.map((r) => {
          const c = r.customer ?? {};
          const done = !isOpenRequest(r);
          return (
            <article key={r.id} className={"ad-mo-card" + (done ? " is-done" : "")}>
              <div className="ad-order-top">
                <div>
                  <div className="ad-order-name">{c.name ?? "Unknown"}</div>
                  <div className="ad-order-where">
                    {requestArea(r) || "—"} · {c.flat ?? "—"} · {c.phone ?? "—"}
                  </div>
                </div>
                <span className="ad-mo-date">{stampDate(r.created_at, timezone)}</span>
              </div>
              <div className="ad-order-packs">
                {r.preferred_weekday === null || r.preferred_weekday === undefined
                  ? "No day given"
                  : `Prefers ${weekdayName(r.preferred_weekday)}`}
              </div>
              <div className="ad-mo-sub">
                {REQUEST_REASON_LABEL[r.reason] ?? r.reason}
                {r.order?.reference ? ` · ${r.order.reference}` : ""}
              </div>
              {r.note && <div className="ad-order-note">{r.note}</div>}
              <div className="ad-mo-actions">
                <label className="ad-mo-tick">
                  <input
                    type="checkbox"
                    checked={done}
                    disabled={busyId === r.id}
                    onChange={() => toggle(r)}
                  />
                  <span>{done ? `Followed up ${stampDate(r.handled_at, timezone)}` : "Followed up"}</span>
                </label>
                <WaLink phone={c.phone} text={requestMessage(r)}>
                  WhatsApp
                </WaLink>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

/* ================================================== 5. send notification */

/* A message from Navera to the customer app (2026-12-18). Title and message,
   a phone-style preview, everyone or one apartment, then a two-step confirm
   that names the type and how many customers it goes to. The type (News /
   offer by default, or Important) is admin_send_notification's p_important:
   News / offer only reaches customers who kept "News and offers" on. The
   function queues it (and checks is_admin()); its answer and its errors are
   shown as written.
   Below: the last 20 messages, read from notifications (kind 'admin'). */
function Notify({ areas, timezone, onExpired }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [areaId, setAreaId] = useState("");
  const [type, setType] = useState(NOTICE_DEFAULT_TYPE);
  const [count, setCount] = useState(null); // customers it would go to
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const history = useLoad(HISTORY_PATH, onExpired);
  const sends = useMemo(() => groupAdminMessages(history.rows), [history.rows]);
  const areaName = areas.find((a) => a.id === areaId)?.name;

  async function review(e) {
    e.preventDefault();
    setDone(null);
    const problem = checkNotice({ title, body });
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const rows = await db(recipientsPath(areaId || null, noticeTypeOf(type).important));
      setCount(rows?.length ?? 0);
      setConfirming(true);
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await adminRpc("admin_send_notification", {
        p_title: title.trim(),
        p_body: body.trim(),
        p_area_id: areaId || null,
        p_important: noticeTypeOf(type).important,
      });
      setDone(sentText(r));
      setTitle("");
      setBody("");
      setConfirming(false);
      history.load();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else {
        // The database's own words, as written.
        setError(err.message);
        setConfirming(false);
      }
    } finally {
      setBusy(false);
    }
  }

  const locked = confirming || busy;
  return (
    <>
      <form className="ad-mo-credit ad-nt" onSubmit={review}>
        <h2 className="ad-h">Send notification</h2>
        <p className="ad-table-sub">
          Goes to customers who use the app. Those with notifications on get it on their
          phone; everyone sees it under the bell.
        </p>
        <fieldset className="ad-nt-type" disabled={locked}>
          <legend>Type</legend>
          {NOTICE_TYPES.map((t) => (
            <label key={t.id} className="ad-mo-tick">
              <input type="radio" name="nt-type" value={t.id} checked={type === t.id} onChange={() => setType(t.id)} />
              <span>
                <b>{t.label}</b> – {t.hint}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="nt-title">Title</label>
          <input
            id="nt-title"
            type="text"
            maxLength={TITLE_MAX}
            value={title}
            disabled={locked}
            aria-describedby="nt-title-n"
            onChange={(e) => setTitle(e.target.value)}
          />
          <span id="nt-title-n" className="ad-nt-n">{title.length} / {TITLE_MAX}</span>
        </div>
        <div className="field">
          <label htmlFor="nt-body">Message</label>
          <textarea
            id="nt-body"
            rows={4}
            maxLength={BODY_MAX}
            value={body}
            disabled={locked}
            aria-describedby="nt-body-n"
            onChange={(e) => setBody(e.target.value)}
          />
          <span id="nt-body-n" className="ad-nt-n">{body.length} / {BODY_MAX}</span>
        </div>
        <div className="field">
          <label htmlFor="nt-to">Send to</label>
          <select id="nt-to" value={areaId} disabled={locked} onChange={(e) => setAreaId(e.target.value)}>
            <option value="">Everyone</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        <div className="ad-nt-prev">
          <div className="ad-nt-prevh">Preview on a phone</div>
          <div className="ad-nt-phone">
            <div className="ad-nt-card">
              <div className="ad-nt-app">
                <span className="ad-nt-ic" aria-hidden="true">N</span>
                Navera Fresh · now
              </div>
              <div className="ad-nt-t">{title.trim() || "Your title"}</div>
              <div className="ad-nt-b">{body.trim() || "Your message"}</div>
            </div>
          </div>
        </div>

        {error && <div className="ad-err" role="alert">{error}</div>}
        {done && <div className="ad-notice" role="status">{done}</div>}

        {confirming ? (
          <div className="ad-confirm" role="alert">
            <span>
              {count === 0
                ? type === "offer"
                  ? `${noticeTypeOf(type).label}: no customer${areaName ? ` in ${areaName}` : ""} who uses the app has "News and offers" on, so there is nobody to send to.`
                  : `${noticeTypeOf(type).label}: no customer${areaName ? ` in ${areaName}` : ""} uses the app yet, so there is nobody to send to.`
                : `${noticeConfirmText(count, type)} ${areaName ? `Customers in ${areaName} who use the app` : "Everyone who uses the app"}${type === "offer" ? ' and kept "News and offers" on' : ""}. Once sent, it cannot be taken back.`}
            </span>
            <div className="ad-confirm-actions">
              {count > 0 && (
                <button type="button" className="ad-step is-primary" disabled={busy} onClick={send}>
                  {busy ? "Sending…" : "Yes, send"}
                </button>
              )}
              <button type="button" className="ad-step" disabled={busy} onClick={() => setConfirming(false)}>
                Go back
              </button>
            </div>
          </div>
        ) : (
          <button type="submit" className="ad-step is-primary ad-mo-full" disabled={busy}>
            {busy ? "Checking…" : "Review"}
          </button>
        )}
      </form>

      <div className="ad-orders-head">
        <h2 className="ad-h">Last 20 messages</h2>
        <button type="button" className="ad-refresh" onClick={history.load} disabled={history.loading}>
          {history.loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {history.error && <div className="ad-err" role="alert">{history.error}</div>}
      {history.rows && sends.length === 0 && <div className="ad-empty">No messages sent yet.</div>}
      <div className="ad-orderlist">
        {sends.map((g) => (
          <article key={g.key} className="ad-mo-card">
            <div className="ad-order-top">
              <div className="ad-order-name">{g.title}</div>
              <span className="ad-mo-date">
                {stampDate(g.at, timezone)} {timeOf(g.at, timezone)}
              </span>
            </div>
            <div className="ad-order-note">{g.body}</div>
            <div className="ad-order-where">{historyText(g)}</div>
          </article>
        ))}
      </div>
    </>
  );
}

// "6:42 pm" in the kitchen's timezone, after the date on a sent message.
function timeOf(ts, timezone) {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true })
      .format(new Date(ts))
      .replace(/\s?([ap])\.?m\.?$/i, (_, x) => ` ${x.toLowerCase()}m`);
  } catch {
    return "";
  }
}

/* ================================================== 4. ratings */

const REVIEW_SELECT =
  "id,rating,comment,approved,created_at," +
  "customer:customers(name,flat,home_type,other_area_name,address_line,area:delivery_areas(name))," +
  "order:orders(reference,delivery_date,status)";

function Ratings({ timezone, onExpired }) {
  const { rows, error, loading, load, setRows } = useLoad(
    `reviews?select=${REVIEW_SELECT}&order=created_at.desc,id.desc`,
    onExpired
  );
  const [busyId, setBusyId] = useState(null);
  const [rowError, setRowError] = useState(null);
  const { shown, hidden } = deliveredRatings(rows);

  async function toggle(r) {
    setBusyId(r.id);
    setRowError(null);
    try {
      const out = await db(`reviews?id=eq.${r.id}&select=id,approved`, {
        method: "PATCH",
        body: { approved: !r.approved },
        prefer: "return=representation",
      });
      if (!out || out.length === 0) throw new Error("Nothing was changed — refresh and try again.");
      setRows((rows ?? []).map((x) => (x.id === r.id ? { ...x, approved: out[0].approved } : x)));
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setRowError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="ad-orders-head">
        <h2 className="ad-h">Ratings</h2>
        <button type="button" className="ad-refresh" onClick={load} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {(error || rowError) && <div className="ad-err" role="alert">{error || rowError}</div>}
      {rows && shown.length === 0 && <div className="ad-empty">No ratings yet.</div>}
      {hidden > 0 && (
        <p className="ad-note">
          {hidden} rating{hidden === 1 ? " is" : "s are"} on an order not marked
          delivered, and not shown here.
        </p>
      )}
      <div className="ad-orderlist">
        {shown.map((r) => (
          <article key={r.id} className={"ad-mo-card" + (r.approved ? "" : " is-done")}>
            <div className="ad-order-top">
              <div>
                <div className="ad-order-name">{r.customer?.name ?? "Unknown"}</div>
                <div className="ad-order-where">
                  {placeOf(r.customer) || "—"} · {r.order?.reference ?? "—"} ·{" "}
                  {shortDate(r.order?.delivery_date)}
                </div>
              </div>
              <span className="ad-mo-date">{stampDate(r.created_at, timezone)}</span>
            </div>
            <div className="ad-mo-stars" aria-label={`${r.rating} out of 5`}>
              {stars(r.rating)}
            </div>
            {r.comment && <div className="ad-order-note">{r.comment}</div>}
            <label className="ad-mo-tick">
              <input
                type="checkbox"
                checked={Boolean(r.approved)}
                disabled={busyId === r.id}
                onChange={() => toggle(r)}
              />
              <span>Approved</span>
            </label>
          </article>
        ))}
      </div>
    </>
  );
}
