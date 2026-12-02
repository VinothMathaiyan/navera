"use client";

// All Orders: every order ever placed, in one table, independent of the
// Dashboard tab's single chosen delivery date. Built because "what happened
// this week" required stepping through each delivery date one at a time —
// this tab answers that in one screen instead.
//
// Status and payment can be changed in the table (2026-12-02, founder request;
// read-only before that). The writes are the same ones the Dashboard's
// OrderCard makes and the same two axes stay apart: the Status drop-down
// writes orders.status only, the Payment drop-down writes payment_status and
// payment_method only. Cancel (which deletes) and WhatsApp messages stay on
// the Dashboard.

import { useEffect, useMemo, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";
import { STATUS_FLOW, STATUS_LABEL } from "./production-summary";
import { SOURCE_LABEL } from "./AdminDashboard";
import {
  computeMoney,
  isCancelled,
  isPaid,
  isPending,
  isSale,
  PAYMENT_CHOICES,
  paymentChoice,
  paymentWrite,
} from "./payments";
import {
  DEFAULT_SORT,
  SORT_COLUMNS,
  describeSort,
  nextSort,
  sortOrders,
} from "./orders-sort";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const parts = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const short = (iso) => {
  const d = parts(iso);
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
};

// created_at is a timestamptz. Reduced to the kitchen's calendar date the same
// way AdminDashboard.js does it for order cards, so "placed" can't land on
// the wrong side of midnight because a browser sits in a different timezone
// from Chennai.
function placedDate(ts, timezone) {
  try {
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(ts));
    return short(iso);
  } catch {
    return "—";
  }
}

const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

// "Today" as the business reckons it, not as the laptop's clock does — the
// same rule AdminDashboard.js applies everywhere else. Needed here only for
// computeMoney's "how many days overdue" maths.
function todayISO(timezone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
}

// 'cancelled' listed alongside the flow here, unlike STATUS_FLOW in
// production-summary.js — this screen is a record of everything that
// happened, and a cancelled order is part of that record, not a step to
// count towards production.
const STATUS_ORDER = ["confirmed", "preparing", "dispatched", "delivered", "cancelled"];

function packSummary(items) {
  if (!items || items.length === 0) return "—";
  const bySize = new Map();
  for (const item of items) {
    bySize.set(item.weight_grams, (bySize.get(item.weight_grams) ?? 0) + item.quantity);
  }
  return [...bySize.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([grams, qty]) => `${grams}g×${qty}`)
    .join(", ");
}

function community(customer) {
  const area = customer?.area?.name;
  const flat = customer?.flat;
  if (area && flat) return `${area}, ${flat}`;
  return area || flat || "—";
}

// The community an order sits under: the same value the Community column
// prints, so the filter and the table can never disagree about who is in it.
// Empty string when an order has none, which the filter simply never matches.
const areaOf = (o) => o.customer?.area?.name ?? "";

// The payment picker. Built from the same predicates computeMoney uses, so
// "Pending (n)" and the Money panel's "n orders unpaid" are the same orders:
// samples (nothing to collect) and cancelled orders are in neither choice.
function matchesPayment(o, choice) {
  if (!choice) return true;
  if (!isSale(o) || isCancelled(o)) return false;
  return choice === "paid" ? isPaid(o) : isPending(o);
}

const PAYMENT_LABEL = { pending: "Payment pending", paid: "Paid" };

function paymentText(order) {
  if (order.order_type === "sample") return "—";
  if (order.payment_status === "paid") {
    return order.payment_method ? `Paid (${order.payment_method})` : "Paid";
  }
  return "Pending";
}

// A CSV, not a real .xlsx: it opens in Excel or Sheets on a double-click,
// with none of a spreadsheet's binary format and no new dependency in the
// app. Good enough for "give me everything in one file" — if a formatted
// workbook is ever wanted instead, that is a separate, bigger ask.
function toCSV(rows, timezone) {
  const header = [
    "Order", "Placed", "Delivery date", "Customer", "Phone", "Community",
    "Pack", "Type", "Status", "Payment", "Source", "Total (Rs)",
  ];
  const escape = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.map(escape).join(",")];
  for (const o of rows) {
    const c = o.customer ?? {};
    lines.push(
      [
        o.reference,
        placedDate(o.created_at, timezone),
        short(o.delivery_date),
        c.name ?? "—",
        c.phone ?? "—",
        community(c),
        packSummary(o.items),
        o.order_type === "sample" ? "Sample" : "Sale",
        STATUS_LABEL[o.status] ?? o.status,
        paymentText(o),
        SOURCE_LABEL[o.source] ?? o.source,
        Number(o.total ?? 0).toFixed(2),
      ]
        .map(escape)
        .join(",")
    );
  }
  return lines.join("\r\n");
}

function download(filename, text) {
  // A leading BOM so Excel on Windows reads the ₹/"—" characters correctly
  // instead of guessing the wrong encoding.
  const blob = new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// A heading that sorts its column; the same button the Customers table uses.
function SortTh({ col, sort, onSort }) {
  const active = sort.key === col.key;
  return (
    <th
      scope="col"
      className={col.num ? "num" : undefined}
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="ad-cu-sort" onClick={() => onSort(col.key)}>
        <span>{col.label}</span>
        <span className="arr" aria-hidden="true">
          {active ? (sort.dir === "asc" ? "▲" : "▼") : ""}
        </span>
      </button>
    </th>
  );
}

export default function AllOrders({ orders, settings, loading, onRefresh, onExpired }) {
  // The one change being saved, { id, field, value }, or null. One at a time:
  // every drop-down waits, so an older reload can never land on top of a newer
  // change and show it as not saved.
  const [saving, setSaving] = useState(null);
  // What the last change did, { ok, text }. Shown fixed to the screen, because
  // a changed order can drop out of the filtered list or move in the sort.
  const [result, setResult] = useState(null);
  // Multi-select: the statuses currently ticked. An empty array means "All"
  // (no status filtering), so there is one representation of "everything" and
  // the All chip is simply the state where nothing else is ticked.
  const [statusFilter, setStatusFilter] = useState([]);
  // Delivery-date range, not placed-date — this mirrors the Dashboard tab's
  // own date picker, just widened from "one day" to "from / to". Empty
  // string means that end of the range is open.
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // Community name, or "" for every community. Held by name rather than id
  // because the options are read off the orders themselves — that way a
  // community switched off since its last order is still there to pick.
  const [areaFilter, setAreaFilter] = useState("");
  // "pending", "paid", or "" for every order whatever its payment.
  const [paymentFilter, setPaymentFilter] = useState("");
  // Which column the table is ordered by. Kept while the filters change.
  const [sort, setSort] = useState(DEFAULT_SORT);
  const timezone = settings?.timezone ?? "Asia/Kolkata";
  const list = orders ?? [];

  const inRange = useMemo(() => {
    return (o) =>
      (!fromDate || o.delivery_date >= fromDate) && (!toDate || o.delivery_date <= toDate);
  }, [fromDate, toDate]);

  const dateFiltered = useMemo(() => list.filter(inRange), [list, inRange]);

  // The community picker. Options come from every order ever placed, so the one
  // currently selected is always still in the list however the other filters
  // move. The counts beside each name follow the date range, the payment picker
  // and the status chips — "how many in this community, given everything else
  // I've picked" — and deliberately not the community choice itself.
  const areaFacets = useMemo(() => {
    const tally = new Map();
    for (const o of list) {
      const n = areaOf(o);
      if (n && !tally.has(n)) tally.set(n, 0);
    }
    let total = 0;
    for (const o of dateFiltered) {
      if (statusFilter.length > 0 && !statusFilter.includes(o.status)) continue;
      if (!matchesPayment(o, paymentFilter)) continue;
      total += 1;
      const n = areaOf(o);
      if (n) tally.set(n, tally.get(n) + 1);
    }
    return {
      total,
      options: [...tally.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [list, dateFiltered, statusFilter, paymentFilter]);

  // If the chosen community has no orders left at all (the last one deleted,
  // say), fall back to everyone rather than showing an empty table under a
  // picker that no longer has that name in it.
  const activeArea = areaFacets.options.some(([n]) => n === areaFilter) ? areaFilter : "";

  // Date range, then community.
  const areaScoped = useMemo(
    () => (activeArea ? dateFiltered.filter((o) => areaOf(o) === activeArea) : dateFiltered),
    [dateFiltered, activeArea]
  );

  // The counts inside the payment picker follow the date range, community and
  // status chips, and not the payment choice itself.
  const paymentFacets = useMemo(() => {
    const f = { all: 0, pending: 0, paid: 0, samples: 0 };
    for (const o of areaScoped) {
      if (statusFilter.length > 0 && !statusFilter.includes(o.status)) continue;
      f.all += 1;
      if (!isSale(o)) f.samples += 1;
      if (matchesPayment(o, "pending")) f.pending += 1;
      if (matchesPayment(o, "paid")) f.paid += 1;
    }
    return f;
  }, [areaScoped, statusFilter]);

  const paymentScoped = useMemo(
    () => areaScoped.filter((o) => matchesPayment(o, paymentFilter)),
    [areaScoped, paymentFilter]
  );

  // Status counts are computed after date range, community and payment but
  // before the status filter, so the chips always show "how many of each status
  // in what I've picked" rather than a stale all-time count.
  const counts = useMemo(() => {
    const c = { all: paymentScoped.length };
    for (const s of STATUS_ORDER) c[s] = 0;
    for (const o of paymentScoped) c[o.status] = (c[o.status] ?? 0) + 1;
    return c;
  }, [paymentScoped]);

  const shown = useMemo(
    () =>
      statusFilter.length === 0
        ? paymentScoped
        : paymentScoped.filter((o) => statusFilter.includes(o.status)),
    [paymentScoped, statusFilter]
  );

  // The table and the CSV list rows in this order. The Money panel keeps using
  // `shown`: where two orders are equally old, the one it names must not change
  // with the way the table happens to be sorted.
  const sorted = useMemo(() => sortOrders(shown, sort), [shown, sort]);

  const hasRange = fromDate || toDate;

  // Money used to be computed from `list` (every order, all time) regardless
  // of the filters above, on the theory that it shouldn't "quietly change
  // meaning" depending on which chip was pressed. jn asked for the opposite:
  // these figures should answer "how did the slice I've filtered to do,"
  // which is what you're looking at the moment you've picked a date range or
  // a status or a community. Scoped to `shown` — the same date-range +
  // community + payment + status filter as the table below and the CSV export
  // — so the number here always matches what you're looking at. Clearing
  // every filter still gets you the all-time
  // figure, because `shown` then equals `list`; nothing is lost, and the
  // scope label below always names exactly what's included so it can't be
  // misread as all-time when it isn't.
  const today = todayISO(timezone);
  const money = useMemo(() => computeMoney(shown, today), [shown, today]);

  const scopeLabel = useMemo(() => {
    const parts = [];
    if (statusFilter.length > 0)
      parts.push(statusFilter.map((s) => STATUS_LABEL[s] ?? s).join(" + "));
    if (activeArea) parts.push(activeArea);
    if (paymentFilter) parts.push(PAYMENT_LABEL[paymentFilter]);
    if (fromDate && toDate) parts.push(`${short(fromDate)}–${short(toDate)}`);
    else if (fromDate) parts.push(`from ${short(fromDate)}`);
    else if (toDate) parts.push(`through ${short(toDate)}`);
    return parts.length ? parts.join(" · ") : "all time";
  }, [statusFilter, activeArea, paymentFilter, fromDate, toDate]);

  useEffect(() => {
    if (!result?.ok) return undefined;
    const t = setTimeout(() => setResult(null), 5000);
    return () => clearTimeout(t);
  }, [result]);

  // return=representation is what makes this checkable: a PATCH that matches
  // nothing answers like one that worked.
  async function save(order, field, value, body, done) {
    setSaving({ id: order.id, field, value });
    setResult(null);
    try {
      const rows = await db(`orders?id=eq.${order.id}&select=id`, {
        method: "PATCH",
        body,
        prefer: "return=representation",
      });
      await onRefresh();
      setResult(
        rows && rows.length > 0
          ? { ok: true, text: `${order.reference} ${done}` }
          : { ok: false, text: `${order.reference} was not changed. It may already be deleted.` }
      );
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setResult({ ok: false, text: `${order.reference} was not changed. ${e.message}` });
    } finally {
      setSaving(null);
    }
  }

  function changeStatus(order, status) {
    save(order, "status", status, { status }, `is now ${STATUS_LABEL[status]}.`);
  }

  function changePayment(order, choice) {
    // Going back to Pending erases when and how it was paid, and a drop-down in
    // a long table is easy to mis-pick, so that one direction asks first.
    if (
      choice === "pending" &&
      !window.confirm(
        `Mark ${order.reference} as Pending? The recorded payment date and method will be cleared.`
      )
    ) {
      return;
    }
    const label = PAYMENT_CHOICES.find((c) => c.value === choice).label;
    save(order, "payment", choice, paymentWrite(choice), `payment is now ${label}.`);
  }

  // The value a drop-down shows: what is being saved, until the reload lands.
  const shownValue = (order, field, stored) =>
    saving?.id === order.id && saving.field === field ? saving.value : stored;

  // Tap a status to add it to / remove it from the selection. Ticking every
  // status is the same as All, so it folds back to the empty (All) state.
  function toggleStatus(s) {
    setStatusFilter((prev) => {
      const next = prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s];
      return next.length === STATUS_ORDER.length ? [] : next;
    });
  }

  function exportCSV() {
    const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
    const range = hasRange ? `${fromDate || "start"}_to_${toDate || "now"}` : "all-dates";
    const statusPart = statusFilter.length
      ? STATUS_ORDER.filter((s) => statusFilter.includes(s)).join("+")
      : "all";
    // Community and payment are only named when picked, so an unfiltered export
    // keeps the filename it always had.
    const areaSlug = activeArea
      ? activeArea.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      : "";
    const areaPart = areaSlug ? `-${areaSlug}` : "";
    const paymentPart = paymentFilter ? `-payment-${paymentFilter}` : "";
    download(
      `navera-orders-${statusPart}-${range}${areaPart}${paymentPart}-${stamp}.csv`,
      toCSV(sorted, timezone)
    );
  }

  return (
    <section className="ad-section">
      <div className="ad-orders-head">
        <h2 className="ad-h">All orders</h2>
        <div className="ad-orders-actions">
          <button type="button" className="ad-refresh" onClick={onRefresh} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </button>
          <button
            type="button"
            className="ad-refresh"
            onClick={exportCSV}
            disabled={shown.length === 0}
          >
            Download CSV
          </button>
        </div>
      </div>

      {/* money — scoped to the filters below, same as
          the table and the CSV export; see the comment by `money` above */}
      <section className="ad-money">
        <div className="ad-money-head">
          <h2 className="ad-h">Money</h2>
          <span className="ad-money-scope">{scopeLabel}</span>
        </div>

        {/* What is owed. The age is counted from the delivery day, so an
            order for a day that hasn't arrived yet is waiting, not late. */}
        <div className="ad-money-row">
          <div className="ad-money-fig is-wide">
            <div className="n">{rupees(money.outstanding)}</div>
            <div className="l">outstanding</div>
          </div>
          <div className="ad-money-fig">
            <div className="n">{money.pendingCount}</div>
            <div className="l">order{money.pendingCount === 1 ? "" : "s"} unpaid</div>
          </div>
          <div className="ad-money-fig">
            <div className="n">
              {money.oldestPending ? money.oldestPending.days : "—"}
            </div>
            <div className="l">
              {money.oldestPending
                ? `day${money.oldestPending.days === 1 ? "" : "s"} — oldest (${money.oldestPending.reference})`
                : "nothing overdue"}
            </div>
          </div>
        </div>

        {/* Revenue. Every figure here excludes samples, and the blended
            price is the reason: dividing sales revenue by paneer that
            includes giveaways makes every kilo look cheaper than it sold
            for. Samples are an acquisition cost and get their own line. */}
        <div className="ad-money-row">
          <div className="ad-money-fig">
            <div className="n">{rupees(money.revenue)}</div>
            <div className="l">revenue collected</div>
          </div>
          <div className="ad-money-fig">
            <div className="n">{shown.length}</div>
            <div className="l">order{shown.length === 1 ? "" : "s"}</div>
          </div>
          <div className="ad-money-fig">
            <div className="n">
              {money.kgSold.toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg
            </div>
            <div className="l">paneer sold</div>
          </div>
          <div className="ad-money-fig">
            <div className="n">
              {money.blendedPerKg === null
                ? "—"
                : rupees(Math.round(money.blendedPerKg))}
            </div>
            <div className="l">blended per kg</div>
          </div>
        </div>
        <div className="ad-money-note">
          Blended price is what every sale was billed ÷ paneer sold — both
          halves count the same orders, paid or not, so it stays put as
          money comes in. Samples are in neither: free paneer in the bottom
          half would understate every kilo you actually sold.
        </div>

        {/* Kept visually apart from the revenue block above, because the one
            thing this figure must never do is read as income. */}
        <div className="ad-money-samples">
          <div className="ad-money-samples-head">Samples given</div>
          <div className="ad-money-samples-body">
            <strong>{money.samplesGiven}</strong> sample
            {money.samplesGiven === 1 ? "" : "s"} ·{" "}
            {(money.sampleGrams / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 2,
            })}{" "}
            kg · worth {rupees(money.sampleValue)}
          </div>
          <div className="ad-money-samples-foot">
            An acquisition cost, not revenue. Never added to the figures
            above.
          </div>
        </div>
      </section>

      <p className="ad-note">
        Every order ever placed, across every delivery date — the record of
        what happened, not the tonight&apos;s-batch view. Pick a status or a
        payment in the table and it saves straight away. To cancel an order or
        send a WhatsApp message, use the Dashboard tab.
      </p>

      <div className="ad-anydate ad-daterange">
        <label htmlFor="from-date">From</label>
        <input
          id="from-date"
          type="date"
          value={fromDate}
          max={toDate || undefined}
          onChange={(e) => setFromDate(e.target.value)}
        />
        <label htmlFor="to-date">to</label>
        <input
          id="to-date"
          type="date"
          value={toDate}
          min={fromDate || undefined}
          onChange={(e) => setToDate(e.target.value)}
        />
        {hasRange && (
          <button type="button" className="ad-filter" onClick={() => { setFromDate(""); setToDate(""); }}>
            Clear dates
          </button>
        )}
      </div>

      <div className="ad-orders-picks">
        <div className="field ad-orders-community">
          <label htmlFor="orders-community">Community</label>
          <select
            id="orders-community"
            value={activeArea}
            onChange={(e) => setAreaFilter(e.target.value)}
          >
            <option value="">All communities ({areaFacets.total})</option>
            {areaFacets.options.map(([name, n]) => (
              <option key={name} value={name}>
                {name} ({n})
              </option>
            ))}
          </select>
        </div>

        <div className="field ad-orders-payment">
          <label htmlFor="orders-payment">Payment</label>
          <select
            id="orders-payment"
            value={paymentFilter}
            aria-describedby={paymentFacets.samples > 0 ? "orders-payment-hint" : undefined}
            onChange={(e) => setPaymentFilter(e.target.value)}
          >
            <option value="">All payments ({paymentFacets.all})</option>
            <option value="pending">Pending ({paymentFacets.pending})</option>
            <option value="paid">Paid ({paymentFacets.paid})</option>
          </select>
          {paymentFacets.samples > 0 && (
            <span id="orders-payment-hint" className="ad-table-sub">
              Free samples ({paymentFacets.samples}) are not counted as paid or
              pending.
            </span>
          )}
        </div>
      </div>

      <div className="ad-filters" role="group" aria-label="Filter by status">
        <button
          type="button"
          className="ad-filter"
          aria-pressed={statusFilter.length === 0}
          onClick={() => setStatusFilter([])}
        >
          All ({counts.all})
        </button>
        {STATUS_ORDER.map((s) => (
          <button
            key={s}
            type="button"
            className="ad-filter"
            aria-pressed={statusFilter.includes(s)}
            onClick={() => toggleStatus(s)}
          >
            {STATUS_LABEL[s]} ({counts[s] ?? 0})
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="ad-empty">
          No orders match these filters.
        </div>
      ) : (
        <>
        <p className="ad-note ad-sortnote" aria-live="polite">
          {describeSort(sort)} Tap a column heading to sort, and tap it again to
          reverse.
        </p>
        <div className="ad-tablewrap">
          <table className="ad-table ad-orders-table">
            <caption className="sr-only">
              Orders filtered by delivery date range, community, payment and
              status. Use the column buttons to sort.
            </caption>
            <thead>
              <tr>
                {SORT_COLUMNS.map((col) => (
                  <SortTh
                    key={col.key}
                    col={col}
                    sort={sort}
                    onSort={(key) => setSort((cur) => nextSort(cur, key))}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((o) => {
                const c = o.customer ?? {};
                return (
                  <tr key={o.id}>
                    <th scope="row">{o.reference}</th>
                    <td>{placedDate(o.created_at, timezone)}</td>
                    <td>{short(o.delivery_date)}</td>
                    <td>
                      {c.name ?? "—"}
                      {c.phone && <span className="ad-table-sub">{c.phone}</span>}
                    </td>
                    <td>{community(c)}</td>
                    <td>{packSummary(o.items)}</td>
                    <td>
                      {isCancelled(o) ? (
                        STATUS_LABEL.cancelled
                      ) : (
                        <select
                          className="ad-cellpick"
                          aria-label={`Status of ${o.reference}`}
                          value={shownValue(o, "status", o.status)}
                          disabled={saving !== null}
                          onChange={(e) => changeStatus(o, e.target.value)}
                        >
                          {STATUS_FLOW.map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      )}
                      {o.order_type === "sample" && (
                        <span className="ad-table-sub">sample</span>
                      )}
                    </td>
                    <td>
                      {/* A sample has nothing to collect, and the database
                          would refuse to mark it paid. */}
                      {!isSale(o) || isCancelled(o) ? (
                        paymentText(o)
                      ) : (
                        <select
                          className={
                            "ad-cellpick" +
                            (shownValue(o, "payment", paymentChoice(o)) === "pending"
                              ? " is-pending"
                              : "")
                          }
                          aria-label={`Payment for ${o.reference}`}
                          value={shownValue(o, "payment", paymentChoice(o))}
                          disabled={saving !== null}
                          onChange={(e) => changePayment(o, e.target.value)}
                        >
                          {PAYMENT_CHOICES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>{SOURCE_LABEL[o.source] ?? o.source}</td>
                    <td className="num">{rupees(o.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* Always in the page, so screen readers hear what appears inside it. */}
      <div role="status">
        {result && (
          <div className={"ad-toast" + (result.ok ? "" : " is-error")}>
            <span>{result.text}</span>
            <button type="button" className="ad-mini" onClick={() => setResult(null)}>
              OK
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
