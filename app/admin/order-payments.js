// "Payments to check" (Deliver tab) and Settings › Payments: the rules, kept out of the components so they can be tested
// without rendering anything (tests/order-payments.test.mjs).
//
// The list comes from the database function admin_order_payments(), open ones first. Each payment is one of:
//   method 'direct'   the customer paid our UPI ID and tapped "I've paid" (app_claim_paid). Nothing is paid until an
//                     admin checks PhonePe and taps Received (admin_review_payment true), or Not found (false).
//   method 'cashfree' Pay now. The server marks the orders paid itself once Cashfree says PAID.
// needs_action says what the team has to do:
//   confirm  a claim to check in PhonePe
//   review   Cashfree's amount did not match: check it in Cashfree, then Sorted out (admin_payment_settled)
//   refund   money came in that could not be put on an order (already paid, cancelled or changed): give it back by
//            hand, then Done (admin_payment_settled)

export const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

export const needsAction = (list) => (list ?? []).filter((p) => !!p.needs_action);
// The Deliver tab's badge and the section's count: the same number.
export const toCheckCount = (list) => needsAction(list).length;
export const recentPayments = (list, n = 20) => (list ?? []).filter((p) => !p.needs_action).slice(0, n);

// The name to say to the team: the name on their UPI account if they typed one, else the customer's name.
export const payerOf = (p) => (p?.payer_name || "").trim() || p?.customer?.name || "the customer";

export function actionText(p) {
  if (p.needs_action === "confirm") return `Says paid ${rupees(p.amount)}. Check PhonePe first.`;
  if (p.needs_action === "review") return "Amount doesn't match. Check in Cashfree.";
  if (p.needs_action === "refund")
    return `${rupees(p.unapplied)} was received but couldn't be put on an order (already paid, cancelled or changed). Give it back by hand.`;
  return "";
}

// A claimed order whose total is not what it was when the customer paid (an item changed since): said before Received.
export function changedOrders(p) {
  return (p?.orders ?? []).filter((o) => o.total_now != null && Number(o.total_now) !== Number(o.amount));
}
export const changedText = (o) =>
  `${o.reference} is now ${rupees(o.total_now)}, not ${rupees(o.amount)} as when they paid.`;

// The second question each button asks before it runs.
export function askReceived(p) {
  const changed = changedOrders(p).map(changedText);
  return [`Did you see ${rupees(p.amount)} from ${payerOf(p)} in PhonePe?`, ...changed].join("\n");
}
export const askNotFound = (p) => `Tell ${payerOf(p)} we couldn't find it?`;

export const methodLabel = (p) => (p.method === "cashfree" ? "Pay now" : "UPI ID");
export function resultLabel(p) {
  if (p.needs_action === "refund") return "Give back by hand";
  if (Number(p.unapplied) > 0) return "Given back";
  return (
    {
      claimed: "Waiting for a check",
      confirmed: "Marked paid",
      rejected: "Not found",
      succeeded: "Paid",
      review: "Checking in Cashfree",
      created: "Not finished",
      pending: "Not finished",
      failed: "Didn't go through",
      expired: "Didn't go through",
    }[p.status] ?? p.status
  );
}

export function ago(iso, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
export const shortDate = (iso) =>
  new Date(iso + (iso.length === 10 ? "T00:00:00Z" : "")).toLocaleDateString("en-IN", {
    weekday: "short", day: "numeric", month: "short", timeZone: iso.length === 10 ? "UTC" : "Asia/Kolkata",
  });
export const ordersLine = (p) => (p?.orders ?? []).map((o) => `${o.reference} (${shortDate(o.date)})`).join(", ");

// Orders with a claim not checked yet: the order lists say "Says paid, check" on them. Marking such an order paid the
// usual way still works; the claim then stays in Payments to check until someone taps Received or Not found.
export function claimedOrderIds(list) {
  const ids = new Set();
  for (const p of list ?? []) if (p.needs_action === "confirm") for (const o of p.orders ?? []) ids.add(o.id);
  return ids;
}
export const SAYS_PAID = "Says paid, check";
export const markSaysPaid = (orders, ids) =>
  !ids?.size ? orders : (orders ?? []).map((o) => (ids.has(o.id) && o.payment_status !== "paid" ? { ...o, says_paid: true } : o));

// Settings › Payments. "Customers can pay to our UPI ID" cannot be saved on without a UPI ID and a name, and the ID
// must look like name@bank.
export const UPI_ID_SHAPE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;
export function payProblems({ direct, upiId, upiName, qrPath }) {
  const id = String(upiId ?? "").trim(), name = String(upiName ?? "").trim(), qr = String(qrPath ?? "").trim();
  return [
    direct && !id && "Add the UPI ID before switching this on.",
    id && !UPI_ID_SHAPE.test(id) && "The UPI ID should look like name@bank.",
    direct && !name && "Add the name customers see before switching this on.",
    name.length > 60 && "Keep the name to 60 characters.",
    qr && !/^\/[A-Za-z0-9._\-/]+$/.test(qr) && !/^https:\/\//.test(qr) && "The QR picture path should start with / (for example /upi-qr.jpg).",
  ].filter(Boolean);
}
export function payBody({ direct, online, upiId, upiName, qrPath }) {
  return {
    pay_direct_enabled: !!direct,
    pay_online_enabled: !!online,
    pay_upi_id: String(upiId ?? "").trim() || null,
    pay_upi_name: String(upiName ?? "").trim() || null,
    pay_qr_path: String(qrPath ?? "").trim() || null,
  };
}
