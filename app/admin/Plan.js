"use client";

// Plan (2026-12-12, founder request): Dashboard and Production merged into one
// screen for everything BEFORE the round — taking orders in, and knowing what
// to buy and make. Delivery status and payment are not changed here any more;
// that is the Deliver tab's job (and All Orders for corrections).
//
// What it reuses rather than re-implements, so the rules cannot drift:
//   - the milk / lemon / pack figures: buildProductionSummary → computeForecast
//     (still-to-make = confirmed only, so milk is never bought twice);
//   - Start batch: the same bulk PATCH confirmed → preparing as Production,
//     with the same undo;
//   - Add order: the existing ManualEntry form (phone-first, "Already added"
//     warning), rendered by the parent;
//   - Edit: the existing EditOrder form, rendered by the parent;
//   - Cancel (2026-12-16): admin_cancel_order. The order stays as Cancelled, a
//     wallet hold is released and a wallet payment goes back to the wallet. Since
//     2026-12-22 a UPI or cash payment is refunded by hand (refund_due), and a
//     cancelled order paid that way is restored only after a warning.
//     Restore before the cutoff; Delete for good only for unpaid orders that
//     never touched the wallet (admin_delete_order). Rules in order-rules.js.

import { isHouse } from "./place";
import { useMemo, useState } from "react";
import { adminRpc, db, SessionExpired } from "../../lib/admin";
import { buildProductionSummary, STATUS_LABEL } from "./production-summary";
import { startBatch as startBatchWrites, undoStart } from "./start-batch";
import {
  OTHER_AREA,
  OTHER_BLOCK,
  addressLine,
  areaOf,
  blockOf,
  byCommunity,
  groupOf,
  packText,
} from "./deliver-round";
import {
  canDelete,
  cancelMoneyLine,
  cancelledMessage,
  isWalletHeld,
  isWalletPaid,
  isWalletShort,
  nowInZone,
  PAYMENT_CHOICE_LABEL,
  refundDueNote,
  refundOnCancel,
  restoreCheck,
  restoreWrite,
  SOURCE_BADGE,
} from "./order-rules";


const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dt = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const short = (iso) => `${DOW[dt(iso).getDay()]} ${dt(iso).getDate()} ${MON[dt(iso).getMonth()]}`;
const long = (iso) => `${DOW_LONG[dt(iso).getDay()]} ${dt(iso).getDate()} ${MON[dt(iso).getMonth()]}`;
function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");
const kg = (n) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const sizes = (bySize) =>
  [...(bySize ?? [])].sort((a, b) => b[0] - a[0]).map(([g, n]) => `${g}g × ${n}`).join(", ");

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function payText(o) {
  if (o.order_type === "sample") return "Sample";
  if (o.status === "cancelled" && refundOnCancel(o) > 0) return `Refunded ${rupees(refundOnCancel(o))} to wallet`;
  if (refundDueNote(o)) return refundDueNote(o);
  if (isWalletPaid(o)) return "Paid from wallet";
  if (o.payment_status === "paid") return o.payment_method === "cash" ? "Paid (Cash)" : "Paid (UPI)";
  if (isWalletHeld(o)) return "Wallet";
  if (o.says_paid) return "Says paid, check"; // an "I've paid" not checked yet (Deliver › Payments to check)
  return "Unpaid";
}

// One day's orders in the same community → block → flat order as Deliver, so
// the two lists read the same way.
function groupDay(list) {
  const byArea = new Map();
  for (const o of list) {
    const a = groupOf(o);
    if (!byArea.has(a)) byArea.set(a, []);
    byArea.get(a).push(o);
  }
  return [...byArea.entries()]
    .sort((a, b) => byCommunity(a[0], b[0]))
    .map(([area, orders]) => ({
      area,
      orders: orders.sort((x, y) => {
        const bx = blockOf(x.customer?.flat), by = blockOf(y.customer?.flat);
        if (bx !== by) return bx === OTHER_BLOCK ? 1 : by === OTHER_BLOCK ? -1 : bx.localeCompare(by);
        return collator.compare(x.customer?.flat ?? "", y.customer?.flat ?? "") ||
          collator.compare(x.customer?.name ?? "", y.customer?.name ?? "");
      }),
    }));
}

function OrderLine({ order, showDate, busy, settings, onEdit, onCancel, onDelete, onRestore }) {
  const [menu, setMenu] = useState(false);
  // null | "cancel" | "delete" | "restore" — which two-step question is open.
  const [confirm, setConfirm] = useState(null);
  const c = order.customer ?? {};
  const cancelled = order.status === "cancelled";
  const sale = order.order_type !== "sample";
  const address = addressLine(order);
  const pay = payText(order);
  const deletable = canDelete(order);
  const restore = cancelled
    ? restoreCheck(order, settings, nowInZone(settings?.timezone ?? "Asia/Kolkata"))
    : { ok: false, reason: null, warn: null };
  const money = cancelMoneyLine(order);
  const close = () => {
    setConfirm(null);
    setMenu(false);
  };
  return (
    <li className={"ad-pl-row" + (cancelled ? " is-cancelled" : "") + (c.deleted_at ? " is-deleted" : "")}>
      <div className="ad-pl-who">
        <div className="ad-dl-name">
          {c.flat && !isHouse(c) ? <><strong>{c.flat}</strong> · </> : address ? null : <><strong>—</strong> · </>}
          {c.name ?? "—"}
        </div>
        {address && <div className="ad-dl-addr">{address}</div>}
        <div className="ad-dl-meta">
          {showDate && <>{short(order.delivery_date)} · </>}
          {packText(order.items) || "no packs"}
          {sale && <> · {rupees(order.total ?? 0)}</>}
        </div>
        <div className="ad-pl-tags">
          <span className={"ad-pl-tag" + (order.status === "delivered" ? " is-done" : "") + (cancelled ? " is-cancel" : "")}>
            {STATUS_LABEL[order.status] ?? order.status}
          </span>
          <span className={"ad-pl-tag" + (pay === "Unpaid" ? " is-owe" : "")}>{pay}</span>
          {SOURCE_BADGE[order.source] && (
            <span className={"ad-pl-tag is-src src-" + order.source}>{SOURCE_BADGE[order.source]}</span>
          )}
          {sale && order.payment_choice && (
            <span className="ad-pl-tag">Chose {PAYMENT_CHOICE_LABEL[order.payment_choice] ?? order.payment_choice}</span>
          )}
          {isWalletShort(order) && <span className="ad-pl-tag is-short">Wallet short — collect on delivery</span>}
          {showDate && areaOf(order) && <span className="ad-pl-tag">{areaOf(order)}</span>}
        </div>
      </div>
      {(!cancelled || restore.ok || restore.reason || deletable) && (
        <button
          type="button"
          className="ad-pl-more"
          aria-expanded={menu}
          aria-label={`More for ${order.reference}`}
          onClick={() => {
            setMenu((m) => !m);
            setConfirm(null);
          }}
        >
          ⋯
        </button>
      )}
      {menu && !confirm && (
        <div className="ad-pl-menu">
          {!cancelled && (
            <>
              <button type="button" className="ad-dl-btn" disabled={busy} onClick={() => { setMenu(false); onEdit(order); }}>
                Edit order
              </button>
              <button type="button" className="ad-dl-btn is-danger" disabled={busy} onClick={() => setConfirm("cancel")}>
                Cancel order
              </button>
            </>
          )}
          {cancelled && restore.ok && (
            <button type="button" className="ad-dl-btn" disabled={busy}
              onClick={() => (restore.warn ? setConfirm("restore") : (close(), onRestore(order)))}>
              Restore to confirmed
            </button>
          )}
          {cancelled && !restore.ok && restore.reason && <p className="ad-pl-why">{restore.reason}</p>}
          {deletable && (
            <button type="button" className="ad-pl-delete" disabled={busy} onClick={() => setConfirm("delete")}>
              Delete for good
            </button>
          )}
        </div>
      )}
      {menu && confirm === "cancel" && (
        <div className="ad-confirm ad-pl-menu" role="alert">
          <span>
            Cancel {order.reference}? It stays on record as cancelled and stops counting toward
            the milk and paneer.
            {money
              ? ` ${money}`
              : isWalletHeld(order)
                ? " The wallet hold is released."
                : ""}{" "}
            You can restore it until the cutoff.
          </span>
          <div className="ad-confirm-actions">
            <button type="button" className="ad-step is-danger" disabled={busy} onClick={() => { close(); onCancel(order); }}>
              {busy ? "Cancelling…" : "Yes, cancel it"}
            </button>
            <button type="button" className="ad-step" onClick={close}>
              Keep it
            </button>
          </div>
        </div>
      )}
      {menu && confirm === "restore" && (
        <div className="ad-confirm ad-pl-menu" role="alert">
          <span>{restore.warn}</span>
          <div className="ad-confirm-actions">
            <button type="button" className="ad-step" disabled={busy} onClick={() => { close(); onRestore(order); }}>
              {busy ? "Restoring…" : "Yes, restore it"}
            </button>
            <button type="button" className="ad-step" onClick={close}>
              Keep it cancelled
            </button>
          </div>
        </div>
      )}
      {menu && confirm === "delete" && (
        <div className="ad-confirm ad-pl-menu" role="alert">
          <span>
            Delete {order.reference} for good? It is removed from the records and can&apos;t be
            restored.
          </span>
          <div className="ad-confirm-actions">
            <button type="button" className="ad-step is-danger" disabled={busy} onClick={() => { close(); onDelete(order); }}>
              {busy ? "Deleting…" : "Yes, delete for good"}
            </button>
            <button type="button" className="ad-step" onClick={close}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function Plan({
  settings,
  today,
  weekDates,
  weekOrders,
  date,
  onDate,
  dayOrders,
  allOrders,
  entryOpen,
  onAdd,
  onRegulars,
  entry,
  onEdit,
  onChanged,
  onExpired,
  onOldView,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [lastBulk, setLastBulk] = useState(null);
  const [query, setQuery] = useState("");

  const { rows } = useMemo(
    () => buildProductionSummary(weekOrders, settings, weekDates),
    [weekOrders, settings, weekDates]
  );

  async function run(fn) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Same writes as the Production tab's Start (./start-batch.js): every
  // still-confirmed order for that delivery date → preparing, and sourced_at
  // stamped on that date's confirmed and preparing orders still without one, so
  // the app's tracker shows "Milk sourced". Milk-to-buy is unchanged by the stamp (status alone counts).
  // Undo puts back exactly what this Start changed.
  function startBatch(d) {
    run(async () => {
      const b = await startBatchWrites(db, d);
      setLastBulk(b.ids.length ? b : null);
    });
  }
  function undoBulk() {
    const b = lastBulk;
    if (!b) return;
    setLastBulk(null);
    run(() => undoStart(db, b));
  }

  // Cancel keeps the order (2026-12-16 on this tab). Money only moves inside
  // the database: admin_cancel_order releases a wallet hold, refunds a wallet
  // payment to the wallet, and says what was paid by UPI or cash (refund_due),
  // which is returned by hand.
  const [notice, setNotice] = useState(null);
  function cancelOrder(order) {
    const wasHeld = isWalletHeld(order);
    setNotice(null);
    run(async () => {
      const r = await adminRpc("admin_cancel_order", { p_order_id: order.id });
      setNotice(`${order.reference}: ${cancelledMessage(r, order, wasHeld)}`);
    });
  }
  // Unpaid orders that never touched the wallet. The database has the last
  // word and its refusal is shown as written.
  function deleteOrder(order) {
    setNotice(null);
    run(async () => {
      await adminRpc("admin_delete_order", { p_order_id: order.id });
      setNotice(`${order.reference} deleted for good.`);
    });
  }
  // Back to confirmed, before the cutoff only. A wallet order takes its hold
  // back, so the wallet is checked first; if it no longer covers the order it
  // comes back marked short (restoreWrite).
  function restoreOrder(order) {
    setNotice(null);
    run(async () => {
      let available = 0;
      if (order.payment_choice === "wallet" && !order.wallet_short) {
        const w = await adminRpc("admin_wallet_summary", {
          p_customer_id: order.customer?.id ?? order.customer_id,
        });
        available = (Number(w?.balance) || 0) - (Number(w?.reserved) || 0);
      }
      const body = restoreWrite(order, available);
      const rows = await db(`orders?id=eq.${order.id}&status=eq.cancelled&select=id`, {
        method: "PATCH",
        body,
        prefer: "return=representation",
      });
      if (!rows || rows.length === 0) throw new Error(`${order.reference} was not restored. Tap Refresh.`);
      setNotice(
        `${order.reference} restored to confirmed.` +
          (body.wallet_short ? " The wallet no longer covers it, so it is marked Wallet short — collect on delivery." : "")
      );
    });
  }

  const groups = useMemo(() => groupDay(dayOrders ?? []), [dayOrders]);

  // Search: name, phone, flat or order number, across orders from a week ago
  // onwards, so "change my order" messages can be found without knowing the day.
  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!q) return [];
    const from = addDays(today, -7);
    return (allOrders ?? [])
      .filter((o) => o.delivery_date >= from)
      .filter((o) => {
        const c = o.customer ?? {};
        return [c.name, c.phone, c.flat, o.reference, areaOf(o), addressLine(o)].some((v) => (v ?? "").toLowerCase().includes(q));
      })
      .sort((a, b) => b.delivery_date.localeCompare(a.delivery_date))
      .slice(0, 30);
  }, [q, allOrders, today]);

  const inWeek = weekDates.includes(date);

  return (
    <section className="ad-section ad-pl">
      {entryOpen ? (
        entry
      ) : (
        <>
          <button type="button" className="ad-add ad-pl-add" onClick={onRegulars}>
            + Regular customers
          </button>
          <button type="button" className="ad-add ad-pl-add" onClick={onAdd}>
            + Add WhatsApp order
          </button>
        </>
      )}

      {error && <div className="ad-err">{error}</div>}
      {notice && (
        <div className="ad-notice" role="status">
          {notice}
        </div>
      )}

      <h2 className="ad-h ad-pl-h">Milk to buy, paneer to make</h2>
      <div className="ad-pl-days">
        {rows.map((r, i) => {
          // Empty future days fold into one line below, so a phone reaches the
          // order list without scrolling past cards that say nothing. The next
          // delivery day always gets its card, even when empty.
          if (i > 0 && r.orders === 0) return null;
          const started = r.toMake === 0 && r.done > 0;
          return (
            <div
              key={r.date}
              className={"ad-pl-day" + (i === 0 ? " is-next" : "") + (date === r.date ? " is-chosen" : "")}
            >
              <button type="button" className="ad-pl-day-pick" onClick={() => onDate(r.date)} aria-pressed={date === r.date}>
                <span className="ad-pl-day-t">
                  {i === 0 && <span className="ad-pl-next">Next</span>}
                  {r.date === today ? `Today, ${short(r.date)}` : long(r.date)}
                </span>
                <span className="ad-pl-day-n">
                  {r.orders} order{r.orders === 1 ? "" : "s"} · {r.customers} customer{r.customers === 1 ? "" : "s"}
                </span>
              </button>

              {r.orders === 0 ? (
                <p className="ad-pl-quiet">No orders yet.</p>
              ) : started ? (
                <p className="ad-pl-quiet">
                  Batch started · milk already bought for {r.done} order{r.done === 1 ? "" : "s"}.
                </p>
              ) : (
                <>
                  <div className="ad-pl-buy">
                    <span><strong>{r.milk}</strong> L milk</span>
                    <span><strong>{r.lemons}</strong> lemon{r.lemons === 1 ? "" : "s"}</span>
                    <span><strong>{kg(r.kg)}</strong> kg paneer</span>
                  </div>
                  <div className="ad-pl-packs">{sizes(r.bySize)}</div>
                  {r.done > 0 && (
                    <div className="ad-pl-quiet">{r.done} already started, not counted above.</div>
                  )}
                </>
              )}

              {r.notStarted > 0 && (
                <button type="button" className="ad-dl-btn is-main ad-pl-start" disabled={busy} onClick={() => startBatch(r.date)}>
                  Start batch ({r.notStarted})
                </button>
              )}
              {lastBulk?.date === r.date && (
                <div className="ad-pl-undo">
                  Started {lastBulk.ids.length} order{lastBulk.ids.length === 1 ? "" : "s"}.{" "}
                  <button type="button" className="ad-mini" disabled={busy} onClick={undoBulk}>
                    Undo
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rows.some((r, i) => i > 0 && r.orders === 0) && (
        <p className="ad-pl-quiet ad-pl-empties">
          No orders yet for{" "}
          {rows.filter((r, i) => i > 0 && r.orders === 0).map((r) => short(r.date)).join(", ")}.
        </p>
      )}
      <p className="ad-note">
        Milk and lemons count only orders not yet started, so a batch is never bought
        twice. Start batch marks that day&apos;s orders as being made.
      </p>

      <div className="ad-orders-head ad-pl-ordhead">
        <h2 className="ad-h">Orders</h2>
        <button type="button" className="ad-refresh" onClick={onChanged} disabled={busy}>
          Refresh
        </button>
      </div>

      <div className="field ad-pl-search">
        <label htmlFor="pl-search">Find an order</label>
        <input
          id="pl-search"
          type="search"
          value={query}
          placeholder="Name, phone, flat or NAV number"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {q ? (
        <>
          <p className="ad-note">
            {results.length === 0
              ? "No orders match, from the last 7 days onward."
              : `${results.length} match${results.length === 1 ? "" : "es"}, from the last 7 days onward.`}
          </p>
          <ul className="ad-dl-list">
            {results.map((o) => (
              <OrderLine key={o.id} order={o} showDate busy={busy} settings={settings} onEdit={onEdit} onCancel={cancelOrder} onDelete={deleteOrder} onRestore={restoreOrder} />
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="ad-pl-forday">
            <span>
              For <strong>{date ? long(date) : "—"}</strong> · {(dayOrders ?? []).length} order
              {(dayOrders ?? []).length === 1 ? "" : "s"}
            </span>
            <label className="ad-pl-other">
              <span className="ad-pl-other-l">Other day</span>
              <input
                type="date"
                value={inWeek ? "" : date ?? ""}
                aria-label="Another date"
                onChange={(e) => e.target.value && onDate(e.target.value)}
              />
            </label>
          </div>
          {(dayOrders ?? []).length === 0 && <div className="ad-empty">No orders for this day yet.</div>}
          {groups.map((g) => (
            <div key={g.area} className="ad-dl-comm">
              <h3 className="ad-dl-comm-h">
                <span>{g.area === OTHER_AREA ? "Other addresses" : g.area || "No community"}</span>
                <span className="ad-dl-comm-n">{g.orders.length}</span>
              </h3>
              <ul className="ad-dl-list">
                {g.orders.map((o) => (
                  <OrderLine key={o.id} order={o} busy={busy} settings={settings} onEdit={onEdit} onCancel={cancelOrder} onDelete={deleteOrder} onRestore={restoreOrder} />
                ))}
              </ul>
            </div>
          ))}
        </>
      )}

      <p className="ad-pl-old">
        Older screens, kept for now:{" "}
        <button type="button" className="ad-editlink" onClick={() => onOldView("dashboard")}>
          Old dashboard
        </button>{" "}
        ·{" "}
        <button type="button" className="ad-editlink" onClick={() => onOldView("production")}>
          Old production table
        </button>
      </p>
    </section>
  );
}
