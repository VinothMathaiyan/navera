// Cancel, restore, delete and wallet rules for one order. Pure functions, no
// React and no clock of their own ("now" is passed in), so they can be tested
// without rendering anything — same reason forecast.js and payments.js exist.
//
// CANCEL (decision 2026-12-11) replaced "Cancel deletes for good". Cancel now
// goes through the admin_cancel_order database function: the order stays,
// marked cancelled; a wallet hold is released (the hold is computed from live
// orders, so cancelling is what releases it); and money already paid from the
// wallet goes back to the customer's wallet. Since 2026-12-22 money paid by UPI
// or cash does NOT go to the wallet: admin_cancel_order returns it as
// refund_due, to be returned by hand (UPI outside the app, or the existing
// wallet adjustment in More). "Delete for good" is a
// separate action for unpaid orders only, through admin_delete_order, which
// refuses anything with a payment record.

/* ------------------------------------------------ the clock */

// "Now" in the kitchen's timezone as { date: 'YYYY-MM-DD', time: 'HH:MM' }.
export function nowInZone(timezone, at = new Date()) {
  try {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at);
    return { date, time };
  } catch {
    const p = (n) => String(n).padStart(2, "0");
    return {
      date: `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`,
      time: `${p(at.getHours())}:${p(at.getMinutes())}`,
    };
  }
}

function dayBefore(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return t.toISOString().slice(0, 10);
}

// The same rule customers order under: the day before delivery at
// settings.cutoff_time ("18:00:00"), in settings.timezone.
export function isPastCutoff(deliveryISO, settings, now) {
  if (!deliveryISO) return true;
  const cutoffDay = dayBefore(deliveryISO);
  const cutoffTime = String(settings?.cutoff_time ?? "18:00").slice(0, 5);
  if (now.date !== cutoffDay) return now.date > cutoffDay;
  return now.time >= cutoffTime;
}

/* ------------------------------------------------ wallet */

export const PAYMENT_CHOICE_LABEL = {
  cod: "Pay on delivery",
  wallet: "Wallet",
  upi: "UPI",
};

const num = (v) => Number(v) || 0;

export const isWalletPaid = (o) =>
  o?.payment_status === "paid" && o?.payment_method === "wallet";

// Short: the wallet cannot cover the order. wallet_short is set when the order
// is made without enough in the wallet, and — since 2026-12-11 — by the
// Delivered trigger when the debit fails (it also logs wallet_debit_failures).
// A delivered, still-pending wallet order is treated as short too: that covers
// any row from before the trigger set the flag.
export const isWalletShort = (o) =>
  o?.status !== "cancelled" &&
  o?.payment_status === "pending" &&
  (o?.wallet_short === true ||
    (o?.payment_choice === "wallet" && o?.status === "delivered"));

// Money held in the wallet and taken by the database on Delivered. There is
// nothing for anyone to mark here: a manual "paid" would just confuse the
// ledger, so no payment control is offered while this is true.
export const isWalletHeld = (o) =>
  o?.payment_choice === "wallet" &&
  o?.payment_status === "pending" &&
  !o?.wallet_short &&
  o?.status !== "delivered" &&
  o?.status !== "cancelled";

const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

// Mirrors admin_cancel_order (2026-12-22): only an order paid from the wallet
// goes back to the wallet (refunded_to_wallet).
export function refundOnCancel(o) {
  if (o?.payment_status !== "paid" || o?.payment_method !== "wallet") return 0;
  return num(o?.total) > 0 ? num(o.total) : 0;
}

// Mirrors admin_cancel_order's refund_due: money paid any other way (UPI or
// cash) is returned by hand. The app does not move it anywhere.
export function refundDueOnCancel(o) {
  if (o?.payment_status !== "paid" || o?.payment_method === "wallet") return 0;
  return num(o?.total) > 0 ? num(o.total) : 0;
}

// "UPI", "cash": how a paid order was paid, for the refund lines below
export const paidWith = (o) =>
  o?.payment_method === "upi" ? "UPI" : o?.payment_method === "cash" ? "cash" : o?.payment_method || "UPI or cash";

// The confirm question says which of the two will happen before a paid order
// is cancelled; empty when no money has been paid.
export function cancelMoneyLine(o) {
  const back = refundOnCancel(o), due = refundDueOnCancel(o);
  if (back > 0) return `${rupees(back)} paid from the wallet goes back to their wallet.`;
  if (due > 0) return `${rupees(due)} was paid by ${paidWith(o)}. It does not go to the wallet: you refund it by hand.`;
  return "";
}

// What to say once admin_cancel_order has answered.
export function cancelledMessage(r, o, wasHeld = false) {
  const back = num(r?.refunded_to_wallet), due = num(r?.refund_due);
  if (back > 0) return `Refunded ${rupees(back)} to wallet.`;
  if (due > 0) return `Cancelled. ${rupees(due)} was paid by ${paidWith(o)}. Please refund it by hand.`;
  return wasHeld ? "Cancelled. Wallet hold released." : "Cancelled.";
}

// On a cancelled order paid outside the wallet, said from the row itself so it
// is still true after a reload. Empty for anything else.
export function refundDueNote(o) {
  if (o?.status !== "cancelled") return "";
  const due = refundDueOnCancel(o);
  return due > 0 ? `${rupees(due)} was paid. Refund by hand if you haven't yet.` : "";
}

/* ------------------------------------------------ the actions */

// Delete for good is offered only where there is no money to account for:
// unpaid, and never touched the wallet (not a wallet choice, not paid or
// refunded through it, not marked short after a failed debit). The database
// decides in the end (admin_delete_order also refuses an order with any wallet
// ledger entry) and its message is shown if it says no.
export const canDelete = (o) =>
  o?.payment_status !== "paid" &&
  o?.payment_method !== "wallet" &&
  o?.payment_choice !== "wallet" &&
  o?.wallet_short !== true;

// Restore puts a cancelled order back to confirmed. Not past the cutoff —
// the batch for that day is already being bought — and never one that was
// refunded to the wallet, which would give the customer the paneer and the
// money both. One paid by UPI or cash may already have been refunded by hand,
// which the app cannot know: it can be restored, but only after `warn` has
// been shown and answered (never with one tap).
export function restoreCheck(o, settings, now) {
  if (o?.status !== "cancelled") return { ok: false, reason: null, warn: null };
  if (refundOnCancel(o) > 0) {
    return {
      ok: false,
      reason: "Refunded to the wallet, so it can't be restored. Add a new order instead.",
      warn: null,
    };
  }
  if (isPastCutoff(o.delivery_date, settings, now)) {
    return { ok: false, reason: "Past the cutoff for this day, so it can't be restored.", warn: null };
  }
  const due = refundDueOnCancel(o);
  return {
    ok: true,
    reason: null,
    warn: due > 0
      ? `${rupees(due)} was paid by ${paidWith(o)}. It may already have been refunded by hand. Restore anyway?`
      : null,
  };
}

// What restoring writes. A wallet order takes its hold back; if the wallet no
// longer covers it, it is marked short the same way the weekly job marks one
// (payment_choice 'cod', wallet_short true), so it reads "Wallet short —
// collect on delivery" instead of a hold the balance cannot meet.
// `available` is balance minus reserved, from admin_wallet_summary.
export function restoreWrite(o, available) {
  const body = { status: "confirmed" };
  if (o?.payment_choice === "wallet" && o?.payment_status === "pending" && !o?.wallet_short) {
    if (num(available) < num(o.total)) {
      body.payment_choice = "cod";
      body.wallet_short = true;
    }
  }
  return body;
}

/* ------------------------------------------------ WhatsApp wording */

// The money sentence in the Confirm / Reminder / Dispatch templates (founder
// decision, 2026-12-11). "₹X to pay on delivery" is wrong for an order the
// customer has already paid for, or one their wallet will cover:
//   paid from the wallet, or wallet choice and not short → wallet line
//   paid by UPI                                          → "Already paid."
//   anything else                                        → to pay on delivery
export function paymentSentence(o, rupees) {
  if (isWalletPaid(o)) return "Paid from your Navera wallet.";
  if (o?.payment_choice === "wallet" && !o?.wallet_short && !isWalletShort(o)) {
    return "Paid from your Navera wallet.";
  }
  if (o?.payment_status === "paid" && o?.payment_method === "upi") return "Already paid.";
  return `${rupees(o?.total ?? 0)} to pay on delivery.`;
}

/* ------------------------------------------------ editing */

// A paid order's items and total are locked (founder decision, 2026-12-11),
// whatever the method: changing them after the money is in leaves the order
// and the payment disagreeing, and for a wallet order the ledger already holds
// the old amount. The delivery date can still be moved.
export const isEditLocked = (o) => o?.payment_status === "paid";
export const EDIT_LOCKED_MESSAGE =
  "This order is paid. To change it, cancel it and add a new order.";

/* ------------------------------------------------ badges */

// The source chips worth a glance on a row: orders the customer app and the
// weekly job made by themselves. Website / WhatsApp / manual get no chip.
export const SOURCE_BADGE = { app: "App", weekly: "Weekly" };
