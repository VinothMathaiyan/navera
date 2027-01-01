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

import { Discount } from "./Referrals";
import { useEffect, useMemo, useRef, useState } from "react";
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
  PICKABLE_PAYMENT_CHOICES,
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
import StatusPicker from "./StatusPicker";
import ColumnPicker from "./ColumnPicker";
import { defaultColumns, loadColumns, saveColumns, sameColumns, toggleColumn } from "./columns";
import {
  isWalletHeld,
  isWalletPaid,
  isWalletShort,
  PAYMENT_CHOICE_LABEL,
  refundDueNote,
  refundOnCancel,
  SOURCE_BADGE,
} from "./order-rules";
import { ALL_APARTMENTS, ALL_HOUSES, inPlace, isHouse, placeOf } from "./place";
import { addressLine as addressText, areaOf } from "./deliver-round";
import { DATE_PRESETS, countPacks, presetRange } from "./date-presets";
import { BULK_ACTIONS, idChunks, idFilter, planBulk, undoWrites } from "./bulk";
import {
  isAllStatuses,
  matchesStatus,
  statusOptions,
  statusSlug,
  statusSummary,
} from "./status-filter";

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
  const area = placeOf(customer);
  const flat = isHouse(customer) ? "" : customer?.flat; // a house's address has its own line
  if (area && flat) return `${area}, ${flat}`;
  return area || flat || "—";
}

// The typed address of an "Other" order (2026-12-16), shown under the
// community wherever a flat is shown. An Other order with none says so.
// (addressText is addressLine in ./deliver-round.js.)

// The community an order sits under: the same value the Community column
// prints, so the filter and the table can never disagree about who is in it.
// Empty string when an order has none, which the filter simply never matches.
// (areaOf, from ./deliver-round.js; an individual house reads "Houses · area".)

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
  if (order.status === "cancelled" && refundOnCancel(order) > 0) {
    return `Refunded ${rupees(refundOnCancel(order))} to wallet`;
  }
  if (refundDueNote(order)) return refundDueNote(order);
  if (isWalletPaid(order)) return "Paid (Wallet)";
  if (order.payment_status === "paid") {
    return order.payment_method ? `Paid (${order.payment_method})` : "Paid";
  }
  if (isWalletHeld(order)) return "Wallet — taken when delivered";
  if (order.says_paid) return "Says paid, check"; // an "I've paid" not checked yet (Deliver › Payments to check)
  return "Pending";
}

// The customer's own choice (app and weekly orders), plus the short warning.
function choiceText(order) {
  const parts = [];
  if (order.payment_choice && order.order_type !== "sample") {
    parts.push(PAYMENT_CHOICE_LABEL[order.payment_choice] ?? order.payment_choice);
  }
  if (isWalletShort(order)) parts.push("Wallet short — collect on delivery");
  return parts.join(" · ");
}

// A CSV, not a real .xlsx: it opens in Excel or Sheets on a double-click,
// with none of a spreadsheet's binary format and no new dependency in the
// app. Good enough for "give me everything in one file" — if a formatted
// workbook is ever wanted instead, that is a separate, bigger ask.
function toCSV(rows, timezone) {
  const header = [
    "Order", "Placed", "Delivery date", "Customer", "Phone", "Community", "Address",
    "Pack", "Type", "Status", "Payment", "Customer chose", "Source", "Total (Rs)",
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
        addressText(o),
        packSummary(o.items),
        o.order_type === "sample" ? "Sample" : "Sale",
        STATUS_LABEL[o.status] ?? o.status,
        paymentText(o),
        choiceText(o),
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

// On a phone, Status and Payment share one column, one drop-down above the
// other, so six columns come close to the screen width (2026-12-19). The
// heading keeps a sort button for each.
function StackedSortTh({ cols, sort, onSort }) {
  const active = cols.find((c) => c.key === sort.key);
  return (
    <th
      scope="col"
      className="ad-col-stack"
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      {cols.map((col) => (
        <button key={col.key} type="button" className="ad-cu-sort" onClick={() => onSort(col.key)}>
          <span>{col.label}</span>
          <span className="arr" aria-hidden="true">
            {sort.key === col.key ? (sort.dir === "asc" ? "▲" : "▼") : ""}
          </span>
        </button>
      ))}
    </th>
  );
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

/* Asks before a drop-down change is saved (2026-12-12, founder request: a
   drop-down in a long table is easy to mis-pick). Same native <dialog> as the
   Dashboard's "Already added" pop-up: the page behind can't be tapped, Esc
   means No, and "No, keep it" has the focus so a stray Enter changes nothing. */
function ConfirmChange({ ask, onYes, onNo }) {
  const ref = useRef(null);
  const noRef = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    noRef.current?.focus();
  }, []);

  const c = ask.order.customer ?? {};
  return (
    <dialog
      ref={ref}
      className="ad-dup"
      aria-labelledby="ad-confirm-title"
      onCancel={(e) => {
        e.preventDefault();
        onNo();
      }}
    >
      <h2 id="ad-confirm-title">
        Change {ask.field === "status" ? "status" : "payment"}?
      </h2>
      <ul className="ad-dup-list">
        <li>
          <strong>
            {ask.order.reference} · {c.name ?? "—"}
          </strong>
          <span>
            {community(c)}
            {addressText(ask.order) && ` · ${addressText(ask.order)}`} · for {short(ask.order.delivery_date)}
          </span>
        </li>
      </ul>
      <p className="ad-confirm-change">
        <span>{ask.fromLabel}</span>
        <span aria-hidden="true"> → </span>
        <span className="sr-only"> to </span>
        <strong>{ask.toLabel}</strong>
      </p>
      {ask.warning && <p>{ask.warning}</p>}
      <button type="button" ref={noRef} className="cta" onClick={onNo}>
        No, keep it
      </button>
      <button type="button" className="ad-ghost ad-dup-add" onClick={onYes}>
        Yes, change to {ask.toLabel}
      </button>
    </dialog>
  );
}

/* One confirmation for a whole batch: what will change, how many, and what
   is being left alone and why. Same dialog look and focus rules as the
   single-row confirm. */
function ConfirmBulk({ plan, actionLabel, verb, onYes, onNo }) {
  const ref = useRef(null);
  const noRef = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    noRef.current?.focus();
  }, []);
  const n = plan.apply.length;
  return (
    <dialog
      ref={ref}
      className="ad-dup"
      aria-labelledby="ad-bulk-title"
      onCancel={(e) => {
        e.preventDefault();
        onNo();
      }}
    >
      <h2 id="ad-bulk-title">
        {n === 0 ? "Nothing to change" : `${verb[0].toUpperCase()}${verb.slice(1)}: ${n} order${n === 1 ? "" : "s"}?`}
      </h2>
      {n > 0 && (
        <p className="ad-bulk-refs">
          {plan.apply.slice(0, 12).map((o) => o.reference).join(", ")}
          {n > 12 && ` and ${n - 12} more`}
        </p>
      )}
      {plan.skipped.map((s) => (
        <p key={s.reason}>
          {s.count} left as {s.count === 1 ? "it is" : "they are"}: {s.reason}.
        </p>
      ))}
      {plan.field === "payment" && plan.body.payment_status === "pending" && n > 0 && (
        <p>The recorded payment date and method will be cleared.</p>
      )}
      <button type="button" ref={noRef} className="cta" onClick={onNo}>
        {n === 0 ? "OK" : "No, keep them"}
      </button>
      {n > 0 && (
        <button type="button" className="ad-ghost ad-dup-add" onClick={onYes}>
          Yes, update {n} order{n === 1 ? "" : "s"}
        </button>
      )}
    </dialog>
  );
}

export default function AllOrders({ orders, settings, loading, onRefresh, onExpired, adminEmail }) {
  // Columns shown in the table, per admin and per device (./columns.js). View
  // only: sorting, filters, counts and the CSV keep every column. AllOrders is
  // only ever rendered after sign-in, on the client, so the first read can be
  // in the initialiser; the effect re-reads if another admin signs in.
  const screenWidth = () => (typeof window === "undefined" ? undefined : window.innerWidth);
  const storage = () => {
    try {
      return typeof window === "undefined" ? null : window.localStorage;
    } catch {
      return null;
    }
  };
  const [columns, setColumns] = useState(() => loadColumns(storage(), adminEmail, screenWidth()));
  useEffect(() => {
    setColumns(loadColumns(storage(), adminEmail, screenWidth()));
  }, [adminEmail]);
  function changeColumns(next) {
    setColumns(next);
    saveColumns(storage(), adminEmail, next, screenWidth());
  }
  const showCol = (key) => columns.includes(key);
  // Under 768px, the same line as the default columns and admin.css.
  const PHONE_QUERY = "(max-width: 767px)";
  const [isPhone, setIsPhone] = useState(
    () => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const update = () => setIsPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const stackPay = isPhone && showCol("status") && showCol("payment");
  // The one change being saved, { id, field, value }, or null. One at a time:
  // every drop-down waits, so an older reload can never land on top of a newer
  // change and show it as not saved.
  const [saving, setSaving] = useState(null);
  // What the last change did, { ok, text }. Shown fixed to the screen, because
  // a changed order can drop out of the filtered list or move in the sort.
  const [result, setResult] = useState(null);
  // The statuses UNTICKED in the Status picker. Empty means every order; see
  // ./status-filter.js. It starts empty so the Money panel opens on all time.
  const [hiddenStatuses, setHiddenStatuses] = useState([]);
  // Delivery-date range, not placed-date — this mirrors the Dashboard tab's
  // own date picker, just widened from "one day" to "from / to". Empty
  // string means that end of the range is open.
  // The quick date choice (./date-presets.js). "custom" uses the From / to
  // inputs below. Opens on "all" so the Money panel still opens on all time.
  const [datePreset, setDatePreset] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  // The drop-down change waiting for Yes / No, or null.
  const [ask, setAsk] = useState(null);
  // Bulk update (2026-12-12): ticked order ids, the batch waiting for Yes,
  // and what Undo would put back.
  const [picked, setPicked] = useState(() => new Set());
  const [bulkAsk, setBulkAsk] = useState(null);
  const [bulkUndo, setBulkUndo] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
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
  const statuses = statusOptions(list);
  const today = todayISO(timezone);
  const range = presetRange(datePreset, today) ?? { from: customFrom, to: customTo };
  const fromDate = range.from;
  const toDate = range.to;

  const inRange = useMemo(() => {
    return (o) =>
      (!fromDate || o.delivery_date >= fromDate) && (!toDate || o.delivery_date <= toDate);
  }, [fromDate, toDate]);

  const dateFiltered = useMemo(() => list.filter(inRange), [list, inRange]);

  // The community picker. Options come from every order ever placed, so the one
  // currently selected is always still in the list however the other filters
  // move. The counts beside each name follow the date range, the payment picker
  // and the status picker — "how many in this community, given everything else
  // I've picked" — and deliberately not the community choice itself.
  const areaFacets = useMemo(() => {
    const tally = new Map();
    for (const o of list) {
      const n = areaOf(o);
      if (n && !tally.has(n)) tally.set(n, 0);
    }
    let total = 0;
    let houses = 0;
    let apartments = 0;
    for (const o of dateFiltered) {
      if (!matchesStatus(o, hiddenStatuses)) continue;
      if (!matchesPayment(o, paymentFilter)) continue;
      total += 1;
      const n = areaOf(o);
      if (inPlace(n, ALL_HOUSES)) houses += 1;
      if (inPlace(n, ALL_APARTMENTS)) apartments += 1;
      if (n) tally.set(n, tally.get(n) + 1);
    }
    return {
      total,
      houses,
      apartments,
      hasHouses: [...tally.keys()].some((n) => inPlace(n, ALL_HOUSES)),
      options: [...tally.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [list, dateFiltered, hiddenStatuses, paymentFilter]);

  // If the chosen community has no orders left at all (the last one deleted,
  // say), fall back to everyone rather than showing an empty table under a
  // picker that no longer has that name in it.
  const activeArea = areaFacets.options.some(([n]) => areaFilter && inPlace(n, areaFilter)) ? areaFilter : "";

  // Date range, then community.
  const areaScoped = useMemo(
    () => (activeArea ? dateFiltered.filter((o) => inPlace(areaOf(o), activeArea)) : dateFiltered),
    [dateFiltered, activeArea]
  );

  // The counts inside the payment picker follow the date range, community and
  // status picker, and not the payment choice itself.
  const paymentFacets = useMemo(() => {
    const f = { all: 0, pending: 0, paid: 0, samples: 0 };
    for (const o of areaScoped) {
      if (!matchesStatus(o, hiddenStatuses)) continue;
      f.all += 1;
      if (!isSale(o)) f.samples += 1;
      if (matchesPayment(o, "pending")) f.pending += 1;
      if (matchesPayment(o, "paid")) f.paid += 1;
    }
    return f;
  }, [areaScoped, hiddenStatuses]);

  const paymentScoped = useMemo(
    () => areaScoped.filter((o) => matchesPayment(o, paymentFilter)),
    [areaScoped, paymentFilter]
  );

  // Status counts are computed after date range, community and payment but
  // before the status filter, so the picker always shows "how many of each status
  // in what I've picked" rather than a stale all-time count.
  const counts = useMemo(() => {
    const c = {};
    for (const o of paymentScoped) c[o.status] = (c[o.status] ?? 0) + 1;
    return c;
  }, [paymentScoped]);

  const shown = useMemo(
    () => paymentScoped.filter((o) => matchesStatus(o, hiddenStatuses)),
    [paymentScoped, hiddenStatuses]
  );

  // The table and the CSV list rows in this order. The Money panel keeps using
  // `shown`: where two orders are equally old, the one it names must not change
  // with the way the table happens to be sorted.
  const sorted = useMemo(() => sortOrders(shown, sort), [shown, sort]);
  // Only ticks on orders still in view count: change a filter and anything
  // that dropped out of the list is no longer part of the batch.
  const pickedShown = useMemo(() => sorted.filter((o) => picked.has(o.id)), [sorted, picked]);
  const allPicked = sorted.length > 0 && pickedShown.length === sorted.length;
  const togglePick = (id) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pickAll = () =>
    setPicked(allPicked ? new Set() : new Set(sorted.map((o) => o.id)));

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
  const money = useMemo(() => computeMoney(shown, today), [shown, today]);
  const packs = useMemo(() => countPacks(shown), [shown]);
  const sampleOrders = useMemo(() => shown.filter((o) => !isSale(o)).length, [shown]);
  // Delivered vs still to deliver (2026-12-12), for the same rows. Cancelled
  // orders are in neither; everything not delivered (confirmed, preparing,
  // dispatched) is still to deliver.
  const delivery = useMemo(() => {
    const d = { done: 0, left: 0, leftPacks: 0 };
    for (const o of shown) {
      if (isCancelled(o)) continue;
      if (o.status === "delivered") d.done += 1;
      else {
        d.left += 1;
        d.leftPacks += countPacks([o]).total;
      }
    }
    return d;
  }, [shown]);

  const scopeLabel = useMemo(() => {
    const parts = [];
    if (!isAllStatuses(hiddenStatuses, statuses))
      parts.push(statusSummary(hiddenStatuses, statuses));
    if (activeArea) parts.push(activeArea);
    if (paymentFilter) parts.push(PAYMENT_LABEL[paymentFilter]);
    const preset = DATE_PRESETS.find((p) => p.key === datePreset);
    if (datePreset !== "custom" && datePreset !== "all") parts.push(preset.label);
    else if (fromDate && toDate && fromDate === toDate) parts.push(short(fromDate));
    else if (fromDate && toDate) parts.push(`${short(fromDate)}–${short(toDate)}`);
    else if (fromDate) parts.push(`from ${short(fromDate)}`);
    else if (toDate) parts.push(`through ${short(toDate)}`);
    return parts.length ? parts.join(" · ") : "all time";
  }, [hiddenStatuses, statuses, activeArea, paymentFilter, fromDate, toDate, datePreset]);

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

  // One PATCH per chunk of ids; return=representation so a write that matched
  // fewer rows than asked for is noticed rather than reported as done.
  async function patchMany(ids, body) {
    let changed = 0;
    for (const chunk of idChunks(ids)) {
      const rows = await db(`orders?${idFilter(chunk)}&select=id`, {
        method: "PATCH",
        body,
        prefer: "return=representation",
      });
      changed += rows?.length ?? 0;
    }
    return changed;
  }

  function startBulk(actionKey) {
    const action = BULK_ACTIONS.find((a) => a.key === actionKey);
    setBulkAsk({ action, plan: planBulk(pickedShown, actionKey) });
  }

  async function runBulk({ action, plan }) {
    setBulkAsk(null);
    if (plan.apply.length === 0) return;
    setBulkBusy(true);
    setResult(null);
    setBulkUndo(null);
    const ids = plan.apply.map((o) => o.id);
    const undo = undoWrites(plan.apply, plan.field);
    try {
      const changed = await patchMany(ids, plan.body);
      await onRefresh();
      setPicked(new Set());
      if (changed === ids.length) {
        setBulkUndo({ text: `${changed} order${changed === 1 ? "" : "s"} ${action.done}.`, undo });
      } else {
        setResult({
          ok: false,
          text: `${changed} of ${ids.length} orders were changed. The rest may have been deleted. Check the list.`,
        });
      }
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setResult({ ok: false, text: `The orders were not all changed. ${e.message} Tap Refresh and check.` });
    } finally {
      setBulkBusy(false);
    }
  }

  async function undoBulk() {
    const u = bulkUndo;
    setBulkUndo(null);
    if (!u) return;
    setBulkBusy(true);
    try {
      for (const g of u.undo) await patchMany(g.ids, g.body);
      await onRefresh();
      setResult({ ok: true, text: "Undone. Those orders are back as they were." });
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setResult({ ok: false, text: `Undo did not finish. ${e.message}` });
    } finally {
      setBulkBusy(false);
    }
  }

  useEffect(() => {
    if (!bulkUndo) return undefined;
    const t = setTimeout(() => setBulkUndo(null), 15000);
    return () => clearTimeout(t);
  }, [bulkUndo]);

  // Every drop-down change asks first (2026-12-12). Nothing is written until
  // "Yes" is tapped; the drop-down is controlled, so on "No" it simply shows
  // the stored value again.
  function changeStatus(order, status) {
    if (status === order.status) return;
    setAsk({
      order,
      field: "status",
      fromLabel: STATUS_LABEL[order.status] ?? order.status,
      toLabel: STATUS_LABEL[status],
      run: () =>
        save(order, "status", status, { status }, `is now ${STATUS_LABEL[status]}.`),
    });
  }

  function changePayment(order, choice) {
    const current = paymentChoice(order);
    if (choice === current) return;
    const labelOf = (v) => PAYMENT_CHOICES.find((c) => c.value === v)?.label ?? v;
    const label = labelOf(choice);
    setAsk({
      order,
      field: "payment",
      fromLabel: labelOf(current),
      toLabel: label,
      // Going back to Pending erases when and how it was paid.
      warning:
        choice === "pending"
          ? "The recorded payment date and method will be cleared."
          : null,
      run: () =>
        save(order, "payment", choice, paymentWrite(choice), `payment is now ${label}.`),
    });
  }

  // The value a drop-down shows: what is being saved, until the reload lands.
  const shownValue = (order, field, stored) =>
    saving?.id === order.id && saving.field === field ? saving.value : stored;

  function exportCSV() {
    const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
    const range = hasRange ? `${fromDate || "start"}_to_${toDate || "now"}` : "all-dates";
    const statusPart = statusSlug(hiddenStatuses, statuses);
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
            <div className="l">order{money.pendingCount === 1 ? "" : "s"} unpaid · {money.pendingCustomers} customer{money.pendingCustomers === 1 ? "" : "s"}</div>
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
        {money.pendingCount > 0 && (
          <p className="ad-money-split">
            Delivered, still to collect: <strong>{rupees(money.pendingDelivered)}</strong> ({money.pendingDeliveredCount}{" "}
            order{money.pendingDeliveredCount === 1 ? "" : "s"})
            {money.pendingCount > money.pendingDeliveredCount && (
              <>
                {" "}· Not delivered yet: <strong>{rupees(money.outstanding - money.pendingDelivered)}</strong> (
                {money.pendingCount - money.pendingDeliveredCount})
              </>
            )}
          </p>
        )}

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
        payment in the table and it asks you to confirm before saving. To cancel, restore or
        delete an order, use ⋯ on Plan (Find an order reaches any recent one); for a
        reminder, use Deliver. Wallet orders have no payment drop-down: the wallet is
        charged automatically when the order is marked Delivered.
      </p>

      <div className="ad-datequick" role="group" aria-label="Delivery date">
        <span className="ad-datequick-l">Delivery date</span>
        <div className="ad-datequick-row">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              className="ad-filter"
              aria-pressed={datePreset === p.key}
              onClick={() => {
                if (p.key === "custom" && datePreset !== "custom") {
                  // Start the custom range from whatever was showing.
                  setCustomFrom(fromDate);
                  setCustomTo(toDate);
                }
                setDatePreset(p.key);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {datePreset === "custom" && (
        <div className="ad-anydate ad-daterange">
          <label htmlFor="from-date">From</label>
          <input
            id="from-date"
            type="date"
            value={customFrom}
            max={customTo || undefined}
            onChange={(e) => setCustomFrom(e.target.value)}
          />
          <label htmlFor="to-date">to</label>
          <input
            id="to-date"
            type="date"
            value={customTo}
            min={customFrom || undefined}
            onChange={(e) => setCustomTo(e.target.value)}
          />
        </div>
      )}

      <div className="ad-orders-picks">
        <div className="field ad-orders-community">
          <label htmlFor="orders-community">Community</label>
          <select
            id="orders-community"
            value={activeArea}
            onChange={(e) => setAreaFilter(e.target.value)}
          >
            <option value="">All communities ({areaFacets.total})</option>
            {areaFacets.hasHouses && (
              <>
                <option value={ALL_APARTMENTS}>All apartments ({areaFacets.apartments})</option>
                <option value={ALL_HOUSES}>All individual houses ({areaFacets.houses})</option>
              </>
            )}
            {areaFacets.options.map(([name, n]) => (
              <option key={name} value={name}>
                {name} ({n})
              </option>
            ))}
          </select>
        </div>

        <StatusPicker
          id="orders-status"
          options={statuses}
          counts={counts}
          hidden={hiddenStatuses}
          onChange={setHiddenStatuses}
        />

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

      {/* What the filters add up to: orders and packs, by size. Follows every
          filter above, the same rows as the table, the CSV and the Money panel. */}
      <div className="ad-countbar" aria-live="polite">
        <div className="ad-countbar-fig">
          <div className="n">{shown.length}</div>
          <div className="l">order{shown.length === 1 ? "" : "s"}</div>
        </div>
        <div className="ad-countbar-fig">
          <div className="n">{packs.total}</div>
          <div className="l">pack{packs.total === 1 ? "" : "s"}</div>
        </div>
        <div className="ad-countbar-fig is-done">
          <div className="n">{delivery.done}</div>
          <div className="l">delivered</div>
        </div>
        <div className="ad-countbar-fig is-left">
          <div className="n">{delivery.left}</div>
          <div className="l">
            to deliver
            {delivery.left > 0 && (
              <span className="sub">
                {delivery.leftPacks} pack{delivery.leftPacks === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>
        <div className="ad-countbar-break" aria-hidden="true" />
        {packs.sizes.map(([grams, qty]) => (
          <div key={grams} className="ad-countbar-fig is-size">
            <div className="n">{qty}</div>
            <div className="l">× {grams}g</div>
          </div>
        ))}
        <div className="ad-countbar-scope">
          {scopeLabel}
          {sampleOrders > 0 &&
            ` · includes ${sampleOrders} sample order${sampleOrders === 1 ? "" : "s"}`}
        </div>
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
        {/* Bulk update: tick orders (or all shown), then one action, one
            confirmation, and Undo. Sticks to the top of the screen while
            scrolling the list, so the action is always in reach. */}
        <ColumnPicker
          id="orders-columns"
          visible={columns}
          onToggle={(key) => changeColumns(toggleColumn(columns, key))}
          onReset={() => changeColumns(defaultColumns(screenWidth()))}
          isDefault={sameColumns(columns, defaultColumns(screenWidth()))}
        />
        <div className={"ad-bulkbar" + (pickedShown.length ? " is-on" : "")} role="group" aria-label="Update many orders">
          <label className="ad-bulk-all">
            <input type="checkbox" checked={allPicked} onChange={pickAll} disabled={bulkBusy} />
            <span>
              {pickedShown.length
                ? `${pickedShown.length} selected`
                : `Select all ${sorted.length} shown`}
            </span>
          </label>
          {pickedShown.length > 0 && (
            <div className="ad-bulk-acts">
              {BULK_ACTIONS.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  className={"ad-dl-btn" + (a.key === "delivered" ? " is-main" : "")}
                  disabled={bulkBusy || saving !== null}
                  onClick={() => startBulk(a.key)}
                >
                  {a.label}
                </button>
              ))}
              <button type="button" className="ad-editlink" onClick={() => setPicked(new Set())}>
                Clear
              </button>
            </div>
          )}
        </div>
        <div className="ad-tablewrap">
          <table
            className={
              "ad-table ad-orders-table" +
              (columns.length < SORT_COLUMNS.length ? " is-trimmed" : "")
            }
          >
            <caption className="sr-only">
              Orders filtered by delivery date range, community, payment and
              status. Use the column buttons to sort.
            </caption>
            <thead>
              <tr>
                {SORT_COLUMNS.filter((col) => showCol(col.key)).map((col) => {
                  const onSort = (key) => setSort((cur) => nextSort(cur, key));
                  if (stackPay && col.key === "payment") return null;
                  if (stackPay && col.key === "status") {
                    return (
                      <StackedSortTh
                        key="status-payment"
                        cols={SORT_COLUMNS.filter((c) => c.key === "status" || c.key === "payment")}
                        sort={sort}
                        onSort={onSort}
                      />
                    );
                  }
                  return <SortTh key={col.key} col={col} sort={sort} onSort={onSort} />;
                })}
              </tr>
            </thead>
            <tbody>
              {sorted.map((o) => {
                const c = o.customer ?? {};
                const statusCell = (
                  <>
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
                  </>
                );
                const paymentCell = (
                  <>
                    {/* A sample has nothing to collect, and the database
                        would refuse to mark it paid. */}
                    {/* Wallet money moves only through the database, so a
                        wallet-paid or wallet-held order gets no drop-down;
                        "Paid (Wallet)" is a display value, never a pick. */}
                    {!isSale(o) || isCancelled(o) || isWalletPaid(o) || isWalletHeld(o) ? (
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
                        {PICKABLE_PAYMENT_CHOICES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {o.payment_choice && isSale(o) && (
                      <span className="ad-table-sub">
                        chose {PAYMENT_CHOICE_LABEL[o.payment_choice] ?? o.payment_choice}
                      </span>
                    )}
                    {isWalletShort(o) && (
                      <span className="ad-short">Wallet short — collect on delivery</span>
                    )}
                  </>
                );
                return (
                  <tr key={o.id}>
                    <th scope="row">
                      <label className="ad-pick">
                        <input
                          type="checkbox"
                          checked={picked.has(o.id)}
                          onChange={() => togglePick(o.id)}
                          disabled={bulkBusy}
                          aria-label={`Select ${o.reference}`}
                        />
                        <span>{o.reference}</span>
                      </label>
                    </th>
                    {showCol("placed") && <td>{placedDate(o.created_at, timezone)}</td>}
                    {showCol("delivery") && <td className="ad-col-delivery">{short(o.delivery_date)}</td>}
                    {showCol("customer") && <td className={"ad-col-customer" + (c.deleted_at ? " is-deleted" : "")}>
                      {c.name ?? "—"}
                      {c.phone && !c.deleted_at && (
                        <a className="ad-table-sub ad-tel" href={`tel:+91${c.phone}`} aria-label={`Call ${c.name ?? "customer"}, ${c.phone}`}>
                          {c.phone}
                        </a>
                      )}
                    </td>}
                    {showCol("community") && (
                      <td className={"ad-col-community" + (c.deleted_at ? " is-deleted" : "")}>
                        {community(c)}
                        {addressText(o) && <span className="ad-table-sub">{addressText(o)}</span>}
                      </td>
                    )}
                    {showCol("pack") && <td>{packSummary(o.items)}</td>}
                    {stackPay ? (
                      <td className="ad-col-stack">
                        <div className="ad-stackcell">
                          <div>{statusCell}</div>
                          <div>{paymentCell}</div>
                        </div>
                      </td>
                    ) : (
                      <>
                        {showCol("status") && <td>{statusCell}</td>}
                        {showCol("payment") && <td>{paymentCell}</td>}
                      </>
                    )}
                    {showCol("source") && (
                      <td>
                        {SOURCE_BADGE[o.source] ? (
                          <span className={`ad-src src-${o.source}`}>{SOURCE_BADGE[o.source]}</span>
                        ) : (
                          SOURCE_LABEL[o.source] ?? o.source
                        )}
                      </td>
                    )}
                    {showCol("total") && <td className="num">{rupees(o.total)}<Discount order={o} /></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {bulkAsk && (
        <ConfirmBulk
          plan={bulkAsk.plan}
          actionLabel={bulkAsk.action.label}
          verb={bulkAsk.action.verb}
          onNo={() => setBulkAsk(null)}
          onYes={() => runBulk(bulkAsk)}
        />
      )}

      {ask && (
        <ConfirmChange
          ask={ask}
          onNo={() => setAsk(null)}
          onYes={() => {
            const run = ask.run;
            setAsk(null);
            run();
          }}
        />
      )}

      {/* Always in the page, so screen readers hear what appears inside it. */}
      <div role="status">
        {bulkUndo && !result && (
          <div className="ad-toast">
            <span>{bulkUndo.text}</span>
            <button type="button" className="ad-mini" onClick={undoBulk} disabled={bulkBusy}>
              Undo
            </button>
          </div>
        )}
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
