// The delivery round (2026-12-12, founder request). Pure: no clock, no fetch —
// "today" is passed in, already resolved through settings.timezone.
//
// How the round actually runs, in the founder's words: they walk into an
// apartment, look at the admin to see who is on which block, hand over the
// packs, and the customer usually pays there and then by scanning the UPI QR.
// About 1 in 5 say "later" and get a reminder. So this groups a day's orders
// by community, then by block, in flat order, and counts what is left.
//
// Status, for this screen only, is two-valued: delivered, or not yet.
// confirmed / preparing / dispatched all mean "still to deliver" here. The
// Production tab's Start button still writes `preparing` in bulk, because the
// milk forecast relies on it (a preparing batch has had its milk bought), so
// the statuses themselves are untouched — this screen just doesn't show them.

import { isCancelled, isPaid, isPending, isSale } from "./payments";

export const isDelivered = (o) => o.status === "delivered";
export const isToDeliver = (o) => !isCancelled(o) && !isDelivered(o);

export const areaOf = (o) => o.customer?.area?.name ?? "";

// "B303" → "B", "h-206" → "H", "C 401" → "C". Anything that does not start
// with a single letter followed by a number ("Villa2", "Tambaram", "Auditor")
// goes to "Other", which always sorts last.
export const OTHER_BLOCK = "Other";
export function blockOf(flat) {
  const m = /^\s*([A-Za-z])[\s\-\/]*\d/.exec(flat ?? "");
  return m ? m[1].toUpperCase() : OTHER_BLOCK;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byFlat = (a, b) =>
  collator.compare(a.customer?.flat ?? "", b.customer?.flat ?? "") ||
  collator.compare(a.customer?.name ?? "", b.customer?.name ?? "") ||
  collator.compare(a.reference ?? "", b.reference ?? "");

// Money still owed on an order: a sale, not cancelled, payment pending.
export const owes = (o) => isSale(o) && !isCancelled(o) && isPending(o);
export const amountOf = (o) => Number(o.total ?? 0);

function blocks(list) {
  const map = new Map();
  for (const o of list) {
    const b = blockOf(o.customer?.flat);
    if (!map.has(b)) map.set(b, []);
    map.get(b).push(o);
  }
  return [...map.entries()]
    .sort((a, b) =>
      a[0] === OTHER_BLOCK ? 1 : b[0] === OTHER_BLOCK ? -1 : a[0].localeCompare(b[0])
    )
    .map(([block, orders]) => ({ block, orders: orders.sort(byFlat) }));
}

// One day's round. Communities in name order, each with its still-to-deliver
// orders grouped by block, its delivered orders (flat order, one list), and
// the counts the header shows. Orders with no community go under "".
export function buildRound(orders, date) {
  const day = (orders ?? []).filter((o) => o.delivery_date === date && !isCancelled(o));
  const map = new Map();
  for (const o of day) {
    const a = areaOf(o);
    if (!map.has(a)) map.set(a, []);
    map.get(a).push(o);
  }
  const communities = [...map.entries()]
    .sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : a[0].localeCompare(b[0])))
    .map(([name, list]) => {
      const left = list.filter(isToDeliver);
      const done = list.filter(isDelivered).sort(byFlat);
      return {
        name,
        total: list.length,
        leftCount: left.length,
        doneCount: done.length,
        toCollect: list.filter(owes).reduce((s, o) => s + amountOf(o), 0),
        blocks: blocks(left),
        done,
      };
    });
  return {
    communities,
    total: day.length,
    leftCount: day.filter(isToDeliver).length,
    doneCount: day.filter(isDelivered).length,
    toCollect: day.filter(owes).reduce((s, o) => s + amountOf(o), 0),
  };
}

// Packs, biggest first, the way every other admin screen writes them.
export function packText(items) {
  const bySize = new Map();
  for (const it of items ?? []) {
    bySize.set(it.weight_grams, (bySize.get(it.weight_grams) ?? 0) + Number(it.quantity || 0));
  }
  return [...bySize.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([g, q]) => `${q} × ${g}g`)
    .join(", ");
}

// What a row offers, decided in one place:
//   "pay"  — a sale still owing: Scan & pay / Cash / Pay later
//   "done" — nothing to collect (sample, or already paid): just Delivered
export const rowKind = (o) => (owes(o) ? "pay" : "done");

// "Payment reminders" (was "To collect"): delivered sales still marked pending — the "I'll pay later"
// customers. Grouped by phone, because a person owing for two evenings is one
// reminder, not two. Oldest debt first. Orders not yet delivered are left out:
// they are collected on the round, not chased.
export function buildCollect(orders) {
  const map = new Map();
  for (const o of orders ?? []) {
    if (!owes(o) || !isDelivered(o)) continue;
    const c = o.customer ?? {};
    const key = c.phone || `order:${o.id}`;
    if (!map.has(key)) {
      map.set(key, { key, name: c.name ?? "—", phone: c.phone ?? "", flat: c.flat ?? "", area: areaOf(o), orders: [] });
    }
    map.get(key).orders.push(o);
  }
  return [...map.values()]
    .map((p) => {
      p.orders.sort((a, b) => a.delivery_date.localeCompare(b.delivery_date));
      p.total = p.orders.reduce((s, o) => s + amountOf(o), 0);
      p.oldest = p.orders[0].delivery_date;
      return p;
    })
    .sort((a, b) => a.oldest.localeCompare(b.oldest) || collator.compare(a.name, b.name));
}

// The reminder a "pay later" customer gets. Plain, warm, no pressure, and no
// token or link — WhatsApp messages get forwarded.
export function reminderText(person, dayLabel, pay = {}) {
  const first = (person.name ?? "").trim().split(/\s+/)[0] || "there";
  const lines = person.orders.map(
    (o) => `• ${o.reference} (${dayLabel(o.delivery_date)}): ₹${amountOf(o).toLocaleString("en-IN")}`
  );
  const total = `₹${person.total.toLocaleString("en-IN")}`;
  return [
    `Hi ${first}, hope you enjoyed the paneer!`,
    "",
    `A gentle reminder that ${total} is still pending:`,
    ...lines,
    "",
    "You can pay by UPI whenever it suits you.",
    ...(pay.phone ? [`Phone number: ${pay.phone}`] : []),
    ...(pay.upi ? [`UPI ID: ${pay.upi}`] : []),
    "Thank you!",
    "– Navera",
  ].join("\n");
}

export { isPaid };
