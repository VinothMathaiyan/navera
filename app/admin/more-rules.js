// The "More" tab: weekly plans, wallet, day requests and ratings. Pure
// functions only — no React, no clock of its own ("today" is passed in as a
// YYYY-MM-DD string in settings.timezone) — so what these screens say can be
// tested without rendering anything. See tests/more-rules.test.mjs.

import { isHouse, placeOf } from "./place";

const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const num = (v) => Number(v) || 0; // PostgREST returns numerics as strings

export const rupees = (n) => "₹" + num(n).toLocaleString("en-IN");
export const weekdayName = (d) => DOW_LONG[Number(d)] ?? "—";

// "Sat 26 Dec" for a plain YYYY-MM-DD date. Read as a calendar date, never
// through a timezone.
export function shortDate(iso) {
  if (!iso) return "—";
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${DOW[t.getUTCDay()]} ${t.getUTCDate()} ${MON[t.getUTCMonth()]}`;
}

// A timestamptz as the kitchen's calendar date, "Sat 26 Dec".
export function stampDate(ts, timezone) {
  if (!ts) return "—";
  try {
    return shortDate(new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(ts)));
  } catch {
    return shortDate(String(ts).slice(0, 10));
  }
}

/* ================================================== weekly plans */

// What one delivery of a plan costs. Same sum as the database's _plan_total —
// subscription_items only, each at the subscriber price when there is one,
// else the standard price — so the screen and the weekly job agree on the
// amount. A plan with no items comes out at 0, which the job skips.
export function planPrice(items) {
  let total = 0;
  for (const i of items ?? []) {
    const p = i.product ?? {};
    const unit = p.subscriber_price === null || p.subscriber_price === undefined
      ? num(p.price)
      : num(p.subscriber_price);
    total += unit * num(i.quantity);
  }
  return total;
}

// "1 × 500g, 2 × 200g", biggest first — the site's one way of writing packs.
export function planPacks(items) {
  return (items ?? [])
    .map((i) => ({ grams: num(i.product?.weight_grams), qty: num(i.quantity) }))
    .filter((i) => i.grams > 0 && i.qty > 0)
    .sort((a, b) => b.grams - a.grams)
    .map((i) => `${i.qty} × ${i.grams}g`)
    .join(", ");
}

export const PLAN_PAYMENT_LABEL = { cod: "Pay on delivery", wallet: "Wallet" };

// paused_until is the day deliveries START again: the database skips a date
// only while `date < paused_until`. null means paused until the customer
// resumes. paused_from, when set, is the first skipped date.
export function planStatusText(plan) {
  if (plan?.status === "cancelled") return "Cancelled";
  if (plan?.status !== "paused") return "Active";
  const from = plan.paused_from ? ` from ${shortDate(plan.paused_from)}` : "";
  return plan.paused_until
    ? `Paused${from} until ${shortDate(plan.paused_until)}`
    : `Paused${from} until resumed`;
}

// Skips still to come, soonest first. A skip in the past changes nothing.
export function upcomingSkips(skips, todayISO) {
  return (skips ?? [])
    .map((s) => s.delivery_date)
    .filter((d) => d && d >= todayISO)
    .sort();
}

const MOVED_REASON = {
  day_stopped: "the day stopped",
  changed_apartment: "they changed apartment",
};

// Only when moved_reason is set: the plan was moved off its old day.
export function movedNote(plan) {
  if (!plan?.moved_reason) return null;
  const from =
    plan.moved_from_weekday === null || plan.moved_from_weekday === undefined
      ? ""
      : ` from ${weekdayName(plan.moved_from_weekday)}`;
  const why = MOVED_REASON[plan.moved_reason] ?? plan.moved_reason;
  const until = plan.moved_until ? `, until ${shortDate(plan.moved_until)}` : "";
  return `Moved${from} because ${why}${until}.`;
}

export const planArea = (plan) => placeOf(plan?.customer);

// Status filter: "live" (active and paused — the default, what is being
// delivered or will be again), or one status. Apartment by name, "" for all.
export function filterPlans(plans, status, area) {
  return (plans ?? []).filter((p) => {
    if (status === "live" ? p.status === "cancelled" : status && p.status !== status) return false;
    if (area && planArea(p) !== area) return false;
    return true;
  });
}

/* ================================================== wallet */

// The "Wallet short" list — what the team collects by hand. One row per
// order, from two sources:
//   orders with wallet_short = true, still unpaid and not cancelled
//   wallet_debit_failures rows, whose order is still unpaid and not cancelled
// An order in both is one row, carrying the failure's figures (what was needed
// and the balance at delivery). A failure whose order has since been paid or
// cancelled is not listed: there is nothing left to collect.
const collectible = (o) => o && o.payment_status === "pending" && o.status !== "cancelled";

export function buildShortList(shortOrders, failures) {
  const rows = new Map();
  for (const o of shortOrders ?? []) {
    if (!o.wallet_short || !collectible(o)) continue;
    rows.set(o.id, {
      orderId: o.id,
      order: o,
      customer: o.customer ?? null,
      needed: num(o.total),
      balance: null,
      failedAt: null,
    });
  }
  for (const f of failures ?? []) {
    const o = f.order;
    if (!collectible(o)) continue;
    rows.set(f.order_id, {
      orderId: f.order_id,
      order: o,
      customer: f.customer ?? o.customer ?? null,
      needed: num(f.needed),
      balance: num(f.balance),
      failedAt: f.created_at ?? null,
    });
  }
  return [...rows.values()].sort(
    (a, b) =>
      String(a.order?.delivery_date ?? "").localeCompare(String(b.order?.delivery_date ?? "")) ||
      String(a.order?.reference ?? "").localeCompare(String(b.order?.reference ?? ""))
  );
}

export function shortMessage(row) {
  const first = (row.customer?.name ?? "").trim().split(" ")[0] || "there";
  const o = row.order ?? {};
  return (
    `Hi ${first}, this is Navera. Your wallet didn't have enough for order ` +
    `${o.reference ?? ""} (${shortDate(o.delivery_date)}), so ${rupees(row.needed)} ` +
    `is still to pay. Cash or UPI is fine. Thank you!`
  );
}

// Customer search, by name or phone. The text goes into a PostgREST or=()
// filter, where commas, parentheses, dots and asterisks are syntax, so only
// letters, digits and spaces survive. Returns null when there is nothing to
// search for.
export function customerSearchPath(q) {
  const clean = String(q ?? "").replace(/[^\p{L}\p{N} ]/gu, "").trim().replace(/\s+/g, " ");
  if (clean.length < 2) return null;
  const like = encodeURIComponent(`*${clean}*`);
  return (
    "customers?select=id,name,phone,flat,home_type,other_area_name,address_line,area:delivery_areas(name)" +
    `&or=(name.ilike.${like},phone.like.${like})&order=name.asc&limit=20`
  );
}

export const ENTRY_LABEL = {
  topup: "Top-up",
  order_debit: "Paid for order",
  refund: "Refund",
  welcome: "Welcome credit",
  referral: "Referral reward",
  adjustment: "Adjustment",
};

export const CREDIT_TYPES = [
  { value: "welcome", label: "Welcome credit" },
  { value: "referral", label: "Referral reward" },
  { value: "adjustment", label: "Adjustment" },
];

// Quick picks for the Add credit note (2026-12-16). Each also sets the type:
// both are "adjustment" — a UPI top-up received by hand is not a welcome or a
// referral, and the ledger type should say what the money really was.
export const NOTE_PICKS = [
  { note: "UPI top-up received", type: "adjustment" },
  { note: "Goodwill credit", type: "adjustment" },
];

// Mirrors admin_wallet_adjust's checks so the form can say what is wrong
// before anything is sent. The database still decides, and its message is
// shown if it refuses something this let through.
export function checkCredit({ amount, type, note }) {
  const a = Number(amount);
  if (!CREDIT_TYPES.some((t) => t.value === type)) return "Choose a type.";
  if (!Number.isFinite(a) || a === 0) return "Please enter an amount.";
  if (Math.abs(a) > 100000) return "That amount is too large.";
  if (a < 0 && type !== "adjustment") return "Only an adjustment can take money out.";
  if (String(note ?? "").trim().length < 3) return "Please add a short note.";
  return null;
}

/* ================================================== day requests */

export const REQUEST_REASON_LABEL = {
  asked: "Asked",
  day_stopped: "Day stopped",
  changed_apartment: "Changed apartment",
  one_time_order_on_stopped_day: "One-time order on stopped day",
};

export const isOpenRequest = (r) => !r?.handled_at;
export const openRequestCount = (rows) => (rows ?? []).filter(isOpenRequest).length;

// The apartment the request was made from; the customer's current one if the
// request carries none.
export const requestArea = (r) => (isHouse(r?.customer) ? "" : r?.area?.name) || placeOf(r?.customer);

// Opening line for a WhatsApp to a weekly-plan customer. Names the plan's day
// so the customer knows which plan it is about; nothing else is pre-filled.
export function planMessage(p) {
  const first = (p?.customer?.name ?? "").trim().split(" ")[0] || "there";
  return `Hi ${first}, this is Navera, about your ${weekdayName(p?.weekday)} weekly paneer.`;
}

export function requestMessage(r) {
  const first = (r?.customer?.name ?? "").trim().split(" ")[0] || "there";
  const day =
    r?.preferred_weekday === null || r?.preferred_weekday === undefined
      ? ""
      : ` for ${weekdayName(r.preferred_weekday)}`;
  return `Hi ${first}, this is Navera, about your delivery day request${day}.`;
}

/* ================================================== ratings */

// Ratings on delivered orders only, newest first. Anything else is counted so
// the screen can say it left some out rather than hiding them silently.
export function deliveredRatings(reviews) {
  const shown = [];
  let hidden = 0;
  for (const r of reviews ?? []) {
    if (r?.order?.status === "delivered") shown.push(r);
    else hidden += 1;
  }
  shown.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return { shown, hidden };
}

export const stars = (n) => "★".repeat(num(n)) + "☆".repeat(Math.max(0, 5 - num(n)));
