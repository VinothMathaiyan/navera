"use client";

// Customers: one row per phone number, built from the order rows the All Orders
// tab already holds — so it is as live as that tab is. A new order, a status
// change to cancelled, a new pack size: all of it shows here on the next
// Refresh, with no step in between.
//
// Read-only, apart from Delete customer (2026-12-16): tap a name for the
// customer's detail, with a small Delete customer button at the bottom that
// goes through admin_delete_customer. All the counting lives in ./customers-stats.js,
// which takes the rows and "today" and nothing else, so the numbers can be
// checked without rendering this.
//
// Samples and sales are never blended anywhere on this screen: every figure
// has a sample value and a sale value. (The sample-to-sale conversion rate, its
// chart and the Conversion flag / Data flags / Last activity columns were
// removed on 2026-10-29 — they were not giving the insight wanted.)

import { ReferredBy } from "./Referrals";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminRpc, db, SessionExpired } from "../../lib/admin";
import {
  BUCKETS,
  DEFAULT_FILTERS,
  bucketCounts,
  buildCustomerModel,
  frequencyCounts,
  matchesFilters,
  sortRows,
  sortValue,
  summarize,
  topByPaidPacks,
} from "./customers-stats";
import { DEFAULT_GAP, REORDER_GAPS, dueToReorder, nudgeText } from "./reorder";
import { MoveToApartment, OtherList } from "./OtherArea";
import { HouseList, SaveAsHouse } from "./House";
import { ALL_APARTMENTS, ALL_HOUSES, houseAddress, houseArea, housePlace, inPlace, isHouse, PLACE_COLUMNS } from "./place";
import { typedText } from "./other-area-rules";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Written out by hand rather than toLocaleDateString: "Sept" in one browser and
// "Sep" in another is exactly the kind of thing that makes a date column look
// untrustworthy. A plain calendar string is split, never turned into a Date.
const fmtDate = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d} ${MON[Number(m) - 1]} ${y}`;
};

// "Today" as the business reckons it, not as the laptop's clock does — the
// same rule the rest of the admin applies.
function todayISO(timezone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
}

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

const TYPE_OPTIONS = [
  { id: "all", label: "Samples and sales" },
  { id: "sample", label: "Has a sample" },
  { id: "sale", label: "Has a sale" },
  { id: "sampleonly", label: "Sample only" },
];

// Shown above the first customer with no value in the sorted column, so a
// customer who has never bought is visibly a group of their own and not a
// "new" customer mixed into the rest.
const SEP_LABEL = {
  lastSale: "No paid purchase yet",
  daysSince: "No paid purchase yet",
  firstSale: "No paid purchase yet",
  firstSample: "No sample received",
};

/* ------------------------------------------------ small pieces */

const ICON = {
  warn: (
    <svg className="ad-cu-ico is-warn" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.5 15 14H1z" fill="currentColor" />
      <path d="M8 6v4M8 11.6v.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
  crit: (
    <svg className="ad-cu-ico is-crit" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path d="M8 4.5v4.2M8 10.8v.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
  info: (
    <svg className="ad-cu-ico is-info" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 7.2v4M8 4.6v.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
};

const Dot = ({ kind }) => <i className={`ad-cu-dot is-${kind}`} aria-hidden="true" />;

const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

/* One customer, opened by tapping a name (2026-12-16). Shows what stands in
   the way of deleting them — open orders and money due from the rows already
   loaded, and the wallet balance from admin_wallet_summary — then a small
   Delete customer button with a second confirm. admin_delete_customer has the
   last word: it refuses open orders, money due and a wallet balance itself,
   and its message is shown as written.
   other: the customer's admin_other_area_customers row when they are on
   "Other" (2026-12-19), houses included; only then are "Save as individual
   house" (or the house's address) and "Move to apartment" shown. */
function CustomerDetail({ row, other, onClose, onDeleted, onMoved, onExpired }) {
  const ref = useRef(null);
  const closeRef = useRef(null);
  const [wallet, setWallet] = useState(null);
  const [walletErr, setWalletErr] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [movedMsg, setMovedMsg] = useState(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!row.customerId || row.deleted) return undefined;
    let alive = true;
    adminRpc("admin_wallet_summary", { p_customer_id: row.customerId })
      .then((w) => alive && setWallet(w))
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired?.();
        else if (alive) setWalletErr(e.message);
      });
    return () => {
      alive = false;
    };
  }, [row.customerId, row.deleted, onExpired]);

  async function remove() {
    setBusy(true);
    setErr(null);
    try {
      await adminRpc("admin_delete_customer", { p_customer_id: row.customerId });
      await onDeleted(row);
    } catch (e) {
      if (e instanceof SessionExpired) onExpired?.();
      else {
        // The database's own words, as written.
        setErr(e.message);
        setConfirm(false);
      }
    } finally {
      setBusy(false);
    }
  }

  const balance = wallet ? Number(wallet.balance) || 0 : null;
  return (
    <dialog
      ref={ref}
      className="ad-dup ad-cu-detail"
      aria-labelledby="ad-cu-detail-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id="ad-cu-detail-title">{row.deleted ? "Deleted customer" : row.name}</h2>
      {row.deleted ? (
        <p>
          This customer was deleted. Their name, phone and address are gone; their orders
          stay for our records as &quot;Deleted customer&quot;.
        </p>
      ) : (
        <ul className="ad-dup-list">
          <li>
            <strong>
              {/^\d{10}$/.test(row.phone) ? <a className="ad-tel" href={`tel:+91${row.phone}`}>{row.phone}</a> : row.phone}
            </strong>
            <span>
              {row.community}
              {row.address ? ` · ${row.address}` : ""}
            </span>
          </li>
        </ul>
      )}
      {!row.deleted && row.customerId && <ReferredBy key={row.customerId} id={row.customerId} />}
      <dl className="ad-cu-facts">
        <div>
          <dt>Orders</dt>
          <dd>{row.orders} ({row.paidOrders} sale{row.paidOrders === 1 ? "" : "s"})</dd>
        </div>
        <div>
          <dt>Not delivered yet</dt>
          <dd>
            {row.openOrders.length === 0
              ? "None"
              : row.openOrders.map((o) => o.ref).join(", ")}
          </dd>
        </div>
        <div>
          <dt>Due on delivered orders</dt>
          <dd>{row.due > 0 ? inr(row.due) : "Nothing"}</dd>
        </div>
        {!row.deleted && (
          <div>
            <dt>Wallet balance</dt>
            <dd>{walletErr ? "Could not read" : balance === null ? "…" : inr(balance)}</dd>
          </div>
        )}
      </dl>
      {walletErr && <p className="ad-table-sub">{walletErr}</p>}
      {err && <div className="ad-err" role="alert">{err}</div>}
      {movedMsg && <div className="ad-notice" role="status">{movedMsg}</div>}
      {other && !row.deleted && (
        <SaveAsHouse
          key={`${other.home_type}|${houseArea(other) || other.other_area_name}|${other.address_line}|${other.flat}`}
          customer={other}
          onExpired={onExpired}
          onSaved={async (text) => {
            setMovedMsg(text);
            await onMoved?.();
          }}
        />
      )}
      {other && !row.deleted && (
        <MoveToApartment
          customer={{ id: other.id, name: other.name, flat: other.flat }}
          onExpired={onExpired}
          onMoved={async (text) => {
            setMovedMsg(text);
            await onMoved?.();
          }}
        />
      )}

      <button type="button" ref={closeRef} className="cta" onClick={onClose}>
        Close
      </button>

      {!row.deleted && row.customerId && (
        confirm ? (
          <div className="ad-confirm" role="alert">
            <span>
              Delete {row.name}? This removes their name, phone and address for good. Orders
              stay for our records as &apos;Deleted customer&apos;.
            </span>
            <div className="ad-confirm-actions">
              <button type="button" className="ad-step is-danger" disabled={busy} onClick={remove}>
                {busy ? "Deleting…" : "Yes, delete for good"}
              </button>
              <button type="button" className="ad-step" disabled={busy} onClick={() => setConfirm(false)}>
                Keep them
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="ad-pl-delete ad-cu-delete" onClick={() => { setErr(null); setConfirm(true); }}>
            Delete customer
          </button>
        )
      )}
    </dialog>
  );
}

function Chips({ label, options, value, onChange }) {
  return (
    <div className="ad-cu-chipset" role="group" aria-label={label}>
      <span className="ad-cu-chiplabel">{label}</span>
      <div className="ad-cu-chips">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            className="ad-filter"
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Split({ total, label, sample, sale }) {
  return (
    <div className="ad-money-fig">
      <div className="n">{total}</div>
      <div className="l">{label}</div>
      <div className="ad-cu-split">
        <span><Dot kind="sample" />Sample <b>{sample}</b></span>
        <span><Dot kind="sale" />Sale <b>{sale}</b></span>
      </div>
    </div>
  );
}

function Bar({ label, sub, value, max, kind, title }) {
  const w = max > 0 ? (100 * value) / max : 0;
  return (
    <div className="ad-cu-bar" title={title}>
      <span className="l">
        {label}
        {sub && <small>{sub}</small>}
      </span>
      <span className="track">
        <span className={`fill is-${kind}`} style={{ width: `${w}%` }} />
      </span>
      <span className="v">{value}</span>
    </div>
  );
}

function MiniTable({ cols, rows }) {
  return (
    <div className="ad-cu-minwrap">
      <table className="ad-cu-mini">
        <thead>
          <tr>{cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartCard({ id, title, sub, showTable, onToggle, cols, rows, wide, children }) {
  return (
    <article className={`ad-cu-card${wide ? " is-wide" : ""}`}>
      <header className="ad-cu-cardhead">
        <div>
          <h3>{title}</h3>
          <p>{sub}</p>
        </div>
        {/* The label itself says which view is next, so this is a plain button;
            aria-pressed on top of a changing label would say it twice, and
            contradict itself to a screen reader. */}
        <button type="button" className="ad-cu-toggle" onClick={() => onToggle(id)}>
          {showTable ? "Show chart" : "Show table"}
        </button>
      </header>
      {showTable ? <MiniTable cols={cols} rows={rows} /> : children}
    </article>
  );
}

function SortTh({ col, sort, onSort, rowSpan }) {
  const active = sort.key === col.key;
  return (
    <th
      scope="col"
      rowSpan={rowSpan}
      className={col.num ? "num" : undefined}
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="ad-cu-sort" aria-label={col.aria} onClick={() => onSort(col)}>
        {col.dot && <Dot kind={col.dot} />}
        <span>
          {col.label}
          {col.sub && <small>{col.sub}</small>}
        </span>
        <span className="arr" aria-hidden="true">{active ? (sort.dir === "asc" ? "▲" : "▼") : ""}</span>
      </button>
    </th>
  );
}

/* ------------------------------------------------ the view */

const phoneText = (p) => (/^\d{10}$/.test(p ?? "") ? `${p.slice(0, 5)} ${p.slice(5)}` : p ?? "");

/* Due to reorder: regulars who have gone quiet, with a Call link and a
   WhatsApp nudge each — the analysis turned into a list to act on. Uses every
   customer, not the filters below, so it never silently shrinks. */
function DueToReorder({ rows, today }) {
  const [gap, setGap] = useState(DEFAULT_GAP);
  const [open, setOpen] = useState(false);
  const due = useMemo(() => dueToReorder(rows, gap), [rows, gap]);
  const shown = open ? due : due.slice(0, 5);
  return (
    <section className="ad-money ad-cu-due" aria-labelledby="cu-due-h">
      <div className="ad-money-head">
        <h2 className="ad-h" id="cu-due-h">Due to reorder ({due.length})</h2>
      </div>
      <p className="ad-note">
        Bought at least twice, nothing ordered for {gap}+ days, and nothing booked. Most recent
        first — they are the easiest to bring back.
      </p>
      <div className="ad-datequick-row" role="group" aria-label="Days without an order">
        {REORDER_GAPS.map((d) => (
          <button key={d} type="button" className="ad-filter" aria-pressed={gap === d} onClick={() => setGap(d)}>
            {d} days
          </button>
        ))}
      </div>
      {due.length === 0 ? (
        <p className="ad-pl-quiet">Nobody right now. Every regular has ordered in the last {gap} days.</p>
      ) : (
        <ul className="ad-dl-list ad-cu-duelist">
          {shown.map((r) => (
            <li key={r.key} className="ad-dl-row">
              <div className="ad-dl-who">
                <div className="ad-dl-name">
                  <strong>{r.name}</strong> · {r.community}
                </div>
                <div className="ad-dl-meta">
                  Last order {fmtDate(r.lastSale)} · <b>{r.daysSince} days ago</b> · {r.paidOrders} orders
                </div>
              </div>
              <a className="ad-dl-call" href={`tel:+91${r.phone}`} aria-label={`Call ${r.name}, ${phoneText(r.phone)}`}>
                <span className="ad-dl-call-l">Call</span>
                <span className="ad-dl-call-n">{phoneText(r.phone)}</span>
              </a>
              <div className="ad-dl-acts">
                <a
                  className="ad-dl-btn is-wa"
                  href={`https://wa.me/91${r.phone}?text=${encodeURIComponent(nudgeText(r.name))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  WhatsApp nudge
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
      {due.length > 5 && (
        <button type="button" className="ad-editlink" onClick={() => setOpen((o) => !o)}>
          {open ? "Show fewer" : `Show all ${due.length}`}
        </button>
      )}
    </section>
  );
}

export default function Customers({ orders, settings, loading, onRefresh, onExpired, apartment: apartmentProp, onApartment }) {
  const timezone = settings?.timezone ?? "Asia/Kolkata";
  const today = todayISO(timezone);

  // Apartment: All, or Other (2026-12-19) — everyone on Other, from
  // admin_other_area_customers, which also says who gets "Move to apartment".
  // Held by the dashboard when it passes it, so Communities can open this list.
  const [apartmentOwn, setApartmentOwn] = useState("all");
  const apartment = apartmentProp ?? apartmentOwn;
  const setApartment = onApartment ?? setApartmentOwn;
  const [others, setOthers] = useState(null);
  const [othersErr, setOthersErr] = useState(null);
  const [othersLoading, setOthersLoading] = useState(false);
  const loadOthers = useCallback(async () => {
    setOthersLoading(true);
    setOthersErr(null);
    try {
      // Villupuram's customers are houses too, on their own community.
      const [onOther, towns] = await Promise.all([
        adminRpc("admin_other_area_customers", { p_search: null }),
        db(
          `customers?select=id,name,phone,flat,${PLACE_COLUMNS},area:delivery_areas!inner(name)` +
            "&area.name=ilike.vil*uram&deleted_at=is.null&order=name"
        ),
      ]);
      setOthers([...(onOther ?? []), ...(towns ?? []).filter(isHouse)]);
    } catch (e) {
      if (e instanceof SessionExpired) onExpired?.();
      else setOthersErr(e.message);
    } finally {
      setOthersLoading(false);
    }
  }, [onExpired]);
  useEffect(() => {
    loadOthers();
  }, [loadOthers]);
  const houses = useMemo(() => others?.filter(isHouse) ?? null, [others]);
  const unsorted = useMemo(() => others?.filter((c) => !isHouse(c)) ?? null, [others]);
  const otherById = useMemo(() => new Map((others ?? []).map((c) => [c.id, c])), [others]);

  // Community names an order was placed under. Inactive communities are
  // included on purpose: an order for a community that has since been switched
  // off is still an order for that community.
  const [areaNames, setAreaNames] = useState({});
  useEffect(() => {
    let alive = true;
    db("delivery_areas?select=id,name")
      .then((rows) => {
        if (alive) setAreaNames(Object.fromEntries((rows ?? []).map((a) => [a.id, a.name])));
      })
      .catch((e) => {
        // Not fatal: a customer then shows the community saved on their record.
        if (e instanceof SessionExpired) onExpired?.();
      });
    return () => {
      alive = false;
    };
  }, [onExpired]);

  const model = useMemo(
    () => buildCustomerModel(orders, { areaNames, today }),
    [orders, areaNames, today]
  );

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [sort, setSort] = useState({ key: "lastSale", dir: "desc" });
  const [tables, setTables] = useState({});
  // The customer whose detail is open, by row key, and the last delete.
  const [openKey, setOpenKey] = useState(null);
  const [openOther, setOpenOther] = useState(null); // opened from the Other list
  const [deletedMsg, setDeletedMsg] = useState(null);
  const [notesOpen, setNotesOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 720);

  const setFilter = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));
  const dirty = Object.keys(DEFAULT_FILTERS).some((k) => filters[k] !== DEFAULT_FILTERS[k]);
  const toggleTable = (id) => setTables((t) => ({ ...t, [id]: !t[id] }));

  const communities = useMemo(() => {
    const c = new Map();
    model.rows.forEach((r) => c.set(r.community, (c.get(r.community) ?? 0) + 1));
    return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [model.rows]);

  const shown = useMemo(() => model.rows.filter((r) => matchesFilters(r, filters)), [model.rows, filters]);
  const sorted = useMemo(() => sortRows(shown, sort.key, sort.dir), [shown, sort]);
  const sum = useMemo(() => summarize(shown, model.sizes), [shown, model.sizes]);
  const sizeOptions = [{ id: "all", label: "All sizes" }, ...model.sizes.map((g) => ({ id: String(g), label: `${g}g` }))];

  /* ---- columns: whatever pack sizes the data holds ---- */
  const baseCols = [
    { key: "name", label: "Customer", kind: "str" },
    { key: "phone", label: "Phone", kind: "str" },
    { key: "community", label: "Community", kind: "str" },
  ];
  const sizeGroups = model.sizes.map((g) => ({
    label: `${g}g`,
    cols: [
      { key: `s:${g}:sample`, label: "Samples", dot: "sample", num: true, aria: `Sort by ${g}g samples` },
      { key: `s:${g}:sale`, label: "Sold", dot: "sale", num: true, aria: `Sort by ${g}g sold` },
    ],
  }));
  const restCols = [
    { key: "packsTotal", label: "Total packs", num: true },
    { key: "orders", label: "Orders", num: true },
    { key: "paidOrders", label: "Paid orders", num: true },
    { key: "firstSample", label: "First sample", kind: "str" },
    { key: "firstSale", label: "First purchase", kind: "str" },
    { key: "lastSale", label: "Last purchase", kind: "str" },
    { key: "daysSince", label: "Days since last purchase", num: true },
  ];
  const nCols = baseCols.length + sizeGroups.length * 2 + restCols.length;
  const sortLabel = [...baseCols, ...sizeGroups.flatMap((g) => g.cols.map((c) => ({ ...c, label: `${g.label} ${c.label.toLowerCase()}` }))), ...restCols].find((c) => c.key === sort.key)?.label ?? sort.key;

  const onSort = (col) =>
    setSort((s) =>
      s.key === col.key ? { key: s.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: col.key, dir: col.kind === "str" && !col.key.startsWith("first") && !col.key.startsWith("last") ? "asc" : "desc" }
    );

  const totalOf = (key) => sorted.reduce((t, r) => t + Number(sortValue(r, key) ?? 0), 0);

  /* ---- charts ---- */
  const freq = frequencyCounts(shown);
  const freqRows = [
    ["1 paid order", freq.one],
    ["2 paid orders", freq.two],
    ["3+ paid orders", freq.threePlus],
  ];
  const buckets = bucketCounts(shown);
  const top = topByPaidPacks(shown, 10);
  const sizeTxt = (r) =>
    model.sizes.filter((g) => r.bySize[g].sale > 0).map((g) => `${g}g × ${r.bySize[g].sale}`).join(", ");
  const sizeMax = Math.max(1, ...model.sizes.flatMap((g) => [sum.bySize[g].sample, sum.bySize[g].sale]));
  const freqMax = Math.max(1, ...freqRows.map((x) => x[1]));
  const bucketMax = Math.max(1, ...BUCKETS.map((b) => buckets[b.id]));
  const topMax = Math.max(1, ...top.map((r) => r.packsSale));

  /* ---- notes (the whole dataset, whatever the filters say) ---- */
  const n = model.notes;
  const flagged = n.multiName.length + n.anomalies.length + n.badDates.length;

  // The detail: a customer row, or someone from the Other list (their row if
  // they have orders, else just what the Other list knows).
  const openRow = openOther
    ? model.rows.find((r) => r.customerId === openOther.id && !r.deleted) ?? {
        key: `other:${openOther.id}`, customerId: openOther.id, name: openOther.name, phone: openOther.phone,
        community: isHouse(openOther) ? housePlace(openOther) : "Other",
        address: (isHouse(openOther) ? houseAddress(openOther) : typedText(openOther)) || null, orders: 0, paidOrders: 0, openOrders: [], due: 0, deleted: false,
      }
    : openKey ? model.rows.find((r) => r.key === openKey) ?? null : null;
  const closeDetail = () => { setOpenKey(null); setOpenOther(null); };
  const detail = openRow && (
    <CustomerDetail
      row={openRow}
      other={otherById.get(openRow.customerId)}
      onClose={closeDetail}
      onExpired={onExpired}
      onMoved={() => Promise.all([loadOthers(), onRefresh()])}
      onDeleted={async (row) => {
        closeDetail();
        setDeletedMsg(`${row.name} was deleted. Their orders now read "Deleted customer".`);
        await Promise.all([loadOthers(), onRefresh()]);
      }}
    />
  );
  const apartmentChips = (
    <Chips
      label="Show"
      options={[
        { id: "all", label: "All" },
        { id: "houses", label: `Individual houses${houses ? ` (${houses.length})` : ""}` },
        { id: "other", label: `Other${unsorted ? ` (${unsorted.length})` : ""}` },
      ]}
      value={apartment}
      onChange={setApartment}
    />
  );
  const listOnly = apartment !== "all"; // Individual houses or Other: a plain list, no figures
  const PlaceList = apartment === "houses" ? HouseList : OtherList;
  const otherList = (
    <PlaceList rows={apartment === "houses" ? houses : unsorted} error={othersErr} loading={othersLoading} onReload={loadOthers} onOpen={(c) => setOpenOther(c)} />
  );

  if ((!orders || orders.length === 0) && !listOnly) {
    return (
      <section className="ad-section">
        <div className="ad-orders-head">
          <h2 className="ad-h">Customers</h2>
          <button type="button" className="ad-refresh" onClick={onRefresh} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
        <div className="ad-empty">{loading ? "Loading orders…" : "No orders yet, so no customers to show."}</div>
      </section>
    );
  }

  return (
    <section className="ad-section ad-cu">
      <div className="ad-orders-head">
        <h2 className="ad-h">Customers</h2>
        <button type="button" className="ad-refresh" onClick={onRefresh} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <p className="ad-note">
        One row per phone number, read live from your orders as of {fmtDate(today)}. Samples and
        sales are counted separately throughout. Cancelled orders are left out.
      </p>

      {deletedMsg && (
        <div className="ad-notice" role="status">
          {deletedMsg}
        </div>
      )}
      <p className="ad-note">Tap a name for that customer&apos;s details.</p>

      {!listOnly && <DueToReorder rows={model.rows.filter((r) => !r.deleted)} today={today} />}

      {/* filters */}
      <div className="ad-cu-filters">
        {apartmentChips}
        {listOnly ? null : (<>
        <div className="field ad-cu-community">
          <label htmlFor="cu-community">Community</label>
          <select id="cu-community" value={filters.community} onChange={(e) => setFilter("community")(e.target.value)}>
            <option value="all">All communities ({model.rows.length})</option>
            {communities.some(([name]) => inPlace(name, ALL_HOUSES)) && [ALL_APARTMENTS, ALL_HOUSES].map((kind) => (
              <option key={kind} value={kind}>
                {kind === ALL_HOUSES ? "All individual houses" : "All apartments"} ({model.rows.filter((r) => inPlace(r.community, kind)).length})
              </option>
            ))}
            {communities.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
        </div>
        <Chips label="Pack size" options={sizeOptions} value={filters.size} onChange={setFilter("size")} />
        <Chips label="Order type" options={TYPE_OPTIONS} value={filters.type} onChange={setFilter("type")} />
        <Chips
          label="Last purchase"
          options={[{ id: "all", label: "Any time" }, ...BUCKETS.map((b) => ({ id: b.id, label: b.label }))]}
          value={filters.bucket}
          onChange={setFilter("bucket")}
        />
        <div className="ad-cu-filterline" aria-live="polite">
          <span>
            Showing <b>{shown.length}</b> of <b>{model.rows.length}</b> customers
            {dirty ? ". Summary, charts and table follow the filters." : "."}
          </span>
          {dirty && (
            <button type="button" className="ad-refresh" onClick={() => setFilters(DEFAULT_FILTERS)}>
              Reset filters
            </button>
          )}
        </div>
        </>)}
      </div>

      {listOnly ? otherList : (<>
      {/* summary */}
      <section className="ad-money ad-cu-sum" aria-label="Summary">
        <div className="ad-money-head">
          <h2 className="ad-h">Summary</h2>
          <span className="ad-money-scope">{dirty ? "filtered" : "all customers"}</span>
        </div>
        <div className="ad-money-row">
          <div className="ad-money-fig">
            <div className="n">{sum.customers}</div>
            <div className="l">unique customers, by phone</div>
          </div>
        </div>
        <div className="ad-money-row">
          <Split total={sum.ordSample + sum.ordSale} label="orders" sample={sum.ordSample} sale={sum.ordSale} />
          <Split total={sum.packSample + sum.packSale} label="packs" sample={sum.packSample} sale={sum.packSale} />
        </div>
        <div className="ad-money-row ad-cu-sizes">
          <table className="ad-cu-sizetable">
            <caption>Customers per pack size</caption>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">Pack size</span></th>
                <th scope="col" className="num"><Dot kind="sample" />Sample</th>
                <th scope="col" className="num"><Dot kind="sale" />Sale</th>
              </tr>
            </thead>
            <tbody>
              {model.sizes.map((g) => (
                <tr key={g}>
                  <th scope="row">{g}g</th>
                  <td className="num">{sum.bySize[g].sample}</td>
                  <td className="num">{sum.bySize[g].sale}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* charts */}
      <div className="ad-cu-charts">
        <ChartCard
          id="size"
          title="Customers by pack size"
          sub="Customers who received or bought each size"
          showTable={!!tables.size}
          onToggle={toggleTable}
          cols={["Pack size", "Sample customers", "Sale customers"]}
          rows={model.sizes.map((g) => [`${g}g`, sum.bySize[g].sample, sum.bySize[g].sale])}
        >
          <div className="ad-cu-legend"><span><Dot kind="sample" />Sample</span><span><Dot kind="sale" />Sale</span></div>
          {model.sizes.map((g) => (
            <div key={g} className="ad-cu-group">
              <h4>{g}g</h4>
              <Bar label="Sample" value={sum.bySize[g].sample} max={sizeMax} kind="sample" title={`${sum.bySize[g].sample} customers received ${g}g as a sample`} />
              <Bar label="Sale" value={sum.bySize[g].sale} max={sizeMax} kind="sale" title={`${sum.bySize[g].sale} customers bought ${g}g`} />
            </div>
          ))}
        </ChartCard>

        <ChartCard
          id="freq"
          title="Paid orders per customer"
          sub="Customers with at least one paid order"
          showTable={!!tables.freq}
          onToggle={toggleTable}
          cols={["Paid orders", "Customers"]}
          rows={freqRows}
        >
          {freqRows.map(([label, v]) => (
            <Bar key={label} label={label} value={v} max={freqMax} kind="sale" />
          ))}
          <p className="ad-cu-fine">
            {freq.none ? `${plural(freq.none, "customer")} with no paid orders ${freq.none === 1 ? "is" : "are"} not shown.` : "Every customer here has a paid order."}
          </p>
        </ChartCard>

        <ChartCard
          id="rec"
          title="Time since last purchase"
          sub={`Days from last paid order to ${fmtDate(today)}`}
          showTable={!!tables.rec}
          onToggle={toggleTable}
          cols={["Bucket", "Customers"]}
          rows={BUCKETS.map((b) => [b.short, buckets[b.id]])}
        >
          {BUCKETS.filter((b) => b.id !== "never").map((b) => (
            <Bar key={b.id} label={b.short} value={buckets[b.id]} max={bucketMax} kind="sale" />
          ))}
          <div className="ad-cu-rule" />
          <Bar label="Never purchased" value={buckets.never} max={bucketMax} kind="sample" title="Customers who have had a sample and no paid order" />
          <p className="ad-cu-fine">Customers who only had a sample sit in Never purchased, not in a time bucket.</p>
        </ChartCard>

        <ChartCard
          id="top"
          title="Top customers by paid packs"
          sub="Packs bought across all sizes, samples excluded"
          showTable={!!tables.top}
          onToggle={toggleTable}
          cols={["Customer", "Phone", "Paid packs", "By size"]}
          rows={top.map((r) => [r.name, r.phone, r.packsSale, sizeTxt(r)])}
        >
          {top.length === 0 ? (
            <p className="ad-cu-empty">No paid packs in this view.</p>
          ) : (
            top.map((r) => (
              <Bar key={r.key} label={r.name} sub={`…${r.phone.slice(-4)}`} value={r.packsSale} max={topMax} kind="sale" title={`${r.name} · ${r.phone} · ${r.community} · ${sizeTxt(r)}`} />
            ))
          )}
        </ChartCard>
      </div>

      {/* table */}
      <h2 className="ad-h ad-cu-tablehead">Every customer</h2>
      <p className="ad-note">
        Sorted by {sortLabel.toLowerCase()}, {sort.dir === "asc" ? "lowest" : "highest"} first. Blank values always stay at the bottom.
      </p>
      {sorted.length === 0 ? (
        <div className="ad-empty">
          No customers match these filters.{" "}
          <button type="button" className="ad-cu-link" onClick={() => setFilters(DEFAULT_FILTERS)}>Reset filters</button>
        </div>
      ) : (
        <div className="ad-tablewrap">
          <table className="ad-table ad-cu-table">
            <caption className="sr-only">One row per customer phone number. Use the column buttons to sort.</caption>
            <thead>
              <tr>
                {baseCols.map((c) => <SortTh key={c.key} col={c} sort={sort} onSort={onSort} rowSpan={2} />)}
                {sizeGroups.map((g) => (
                  <th key={g.label} scope="colgroup" colSpan={2} className="ad-cu-grouphead">{g.label}</th>
                ))}
                {restCols.map((c) => <SortTh key={c.key} col={c} sort={sort} onSort={onSort} rowSpan={2} />)}
              </tr>
              <tr>
                {sizeGroups.flatMap((g) => g.cols).map((c) => <SortTh key={c.key} col={c} sort={sort} onSort={onSort} />)}
              </tr>
            </thead>
            <tbody>
              {sorted.flatMap((r, i) => {
                const out = [];
                const sepLabel = SEP_LABEL[sort.key];
                if (sepLabel && i > 0 && sortValue(r, sort.key) === null && sortValue(sorted[i - 1], sort.key) !== null) {
                  out.push(
                    <tr key="sep" className="ad-cu-sep">
                      {/* The span is what stays put when the table is scrolled
                          sideways; the cell itself is as wide as the table. */}
                      <td colSpan={nCols}><span>{sepLabel} · {sorted.length - i}</span></td>
                    </tr>
                  );
                }
                const num = (v) => (v === 0 ? <span className="soft">0</span> : v);
                out.push(
                  <tr key={r.key} className={r.deleted ? "is-deleted" : undefined}>
                    <th scope="row" title={r.deleted ? "Deleted customer" : r.name}>
                      <button type="button" className="ad-cu-name" onClick={() => setOpenKey(r.key)}>
                        {r.deleted ? "Deleted customer" : r.name}
                      </button>
                      {r.address && <span className="ad-table-sub">{r.address}</span>}
                    </th>
                    <td>{r.deleted ? "—" : r.phone}</td>
                    <td>{r.community}</td>
                    {model.sizes.flatMap((g) => [
                      <td key={`${g}s`} className="num">{num(r.bySize[g].sample)}</td>,
                      <td key={`${g}b`} className="num">{num(r.bySize[g].sale)}</td>,
                    ])}
                    <td className="num">{num(r.packsTotal)}</td>
                    <td className="num">{num(r.orders)}</td>
                    <td className="num">{num(r.paidOrders)}</td>
                    <td>{fmtDate(r.firstSample)}</td>
                    <td>{fmtDate(r.firstSale)}</td>
                    <td>{fmtDate(r.lastSale)}</td>
                    <td className="num">{r.daysSince === null ? "" : r.daysSince}</td>
                  </tr>
                );
                return out;
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total · {sorted.length}</th>
                <td />
                <td />
                {model.sizes.flatMap((g) => [
                  <td key={`${g}s`} className="num">{totalOf(`s:${g}:sample`)}</td>,
                  <td key={`${g}b`} className="num">{totalOf(`s:${g}:sale`)}</td>,
                ])}
                <td className="num">{totalOf("packsTotal")}</td>
                <td className="num">{totalOf("orders")}</td>
                <td className="num">{totalOf("paidOrders")}</td>
                <td colSpan={restCols.length - 3} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* notes — last on the page on purpose: they are for checking the data,
          not for reading before the figures. Rendered after both the table and
          the "no customers match" message so they are always at the bottom. */}
      <details className="ad-cu-notes" open={notesOpen} onToggle={(e) => setNotesOpen(e.currentTarget.open)}>
        <summary>
          Data notes <span>{flagged ? `${flagged} to look at` : "nothing to flag"}</span>
        </summary>
        <ul>
          {n.multiName.length > 0 && (
            <li>{ICON.warn}<span><b>One phone, more than one name.</b> {n.multiName.map((m) => `${m.phone}: ${m.text}`).join(" ")}</span></li>
          )}
          {n.anomalies.length > 0 && (
            <li>{ICON.crit}<span><b>Sale dated before sample.</b> {n.anomalies.map((r) => `${r.name} (${r.phone})`).join(", ")}.</span></li>
          )}
          {n.badDates.length > 0 && (
            <li>{ICON.crit}<span><b>Unreadable dates on {n.badDates.join(", ")}.</b> Those orders are counted but have no date.</span></li>
          )}
          <li>{ICON.info}<span><b>{plural(n.cancelled, "cancelled order")} left out</b> of every count and date. Dates are delivery dates.</span></li>
          <li>{ICON.info}<span><b>Pack sizes found:</b> {model.sizes.length ? model.sizes.map((g) => `${g}g`).join(", ") : "none"}. Columns and filters follow whatever sizes appear.</span></li>
          <li>{ICON.info}<span>Filters choose which customers are shown; each customer&apos;s own figures stay complete.</span></li>
        </ul>
      </details>
      </>)}
      {detail}
    </section>
  );
}
