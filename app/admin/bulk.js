// Bulk update on All Orders (2026-12-12, founder request: "change the status
// and payments all in one go"). Pure: decides, for a set of picked orders and
// one action, which orders the action applies to, which it skips and why, the
// one body to write, and how to undo it. No fetch, no React.
//
// Same two axes as the single-row drop-downs, and the same writes:
//   status  → { status } only
//   payment → { payment_status, payment_method } only (paid always has a method)
// Samples have nothing to collect and are skipped by payment actions; the
// database would refuse to mark one paid anyway. Cancelled orders are skipped
// by everything.

import { isSale, paymentChoice, paymentWrite } from "./payments";
import { isWalletHeld, isWalletPaid } from "./order-rules";

export const BULK_ACTIONS = [
  { key: "delivered", label: "Mark delivered", verb: "mark as delivered", done: "marked delivered" },
  { key: "paid:upi", label: "Paid (UPI)", verb: "mark as paid by UPI", done: "marked paid by UPI" },
  { key: "paid:cash", label: "Paid (Cash)", verb: "mark as paid in cash", done: "marked paid in cash" },
  { key: "pending", label: "Mark unpaid", verb: "mark as unpaid (pending)", done: "marked unpaid" },
];

const isCancelled = (o) => o.status === "cancelled";

// → { apply: [orders], skipped: [{ reason, count }], body, field }
export function planBulk(orders, action) {
  const apply = [];
  const why = new Map();
  const skip = (reason) => why.set(reason, (why.get(reason) ?? 0) + 1);

  for (const o of orders) {
    if (isCancelled(o)) { skip("cancelled"); continue; }
    if (action === "delivered") {
      if (o.status === "delivered") skip("already delivered");
      else apply.push(o);
      continue;
    }
    if (!isSale(o)) { skip("samples have nothing to collect"); continue; }
    // Wallet money moves only through the database (2026-12-16): never mark a
    // wallet order paid or unpaid by hand.
    if (isWalletPaid(o)) { skip("paid from the wallet"); continue; }
    if (isWalletHeld(o)) { skip("the wallet pays when delivered"); continue; }
    if (paymentChoice(o) === action) {
      skip(action === "pending" ? "already unpaid" : "already marked that way");
      continue;
    }
    apply.push(o);
  }

  const field = action === "delivered" ? "status" : "payment";
  const body = field === "status" ? { status: "delivered" } : paymentWrite(action);
  return {
    apply,
    skipped: [...why.entries()].map(([reason, count]) => ({ reason, count })),
    body,
    field,
  };
}

// Undo: put back exactly what each order had, for the columns this action
// wrote. Orders that had the same old values share one write.
export function undoWrites(applied, field) {
  const groups = new Map();
  for (const o of applied) {
    const body =
      field === "status"
        ? { status: o.status }
        : { payment_status: o.payment_status, payment_method: o.payment_method ?? null };
    const k = JSON.stringify(body);
    if (!groups.has(k)) groups.set(k, { body, ids: [] });
    groups.get(k).ids.push(o.id);
  }
  return [...groups.values()];
}

// PostgREST filter for a set of ids, in chunks short enough for a URL.
export function idChunks(ids, size = 80) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}
export const idFilter = (ids) => `id=in.(${ids.map((i) => `"${i}"`).join(",")})`;
