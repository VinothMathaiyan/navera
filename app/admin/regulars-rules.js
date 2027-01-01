// Regular customers (2027-01-01, founder request): tick who confirmed on
// WhatsApp, and every order is saved in one go with last time's packs.
// Pure: no clock, no fetch. "today" and the new ids are passed in.
//
// A regular is someone with at least two sales, the same rule as "Due to
// reorder" (reorder.js). Samples and cancelled orders never count. Nobody gets
// an order unless they are ticked: "Prepared after your order" still holds.

import { unitPrice } from "./pricing";
import { nameKey } from "./duplicates";
import { homeOf, placeOf } from "./place";
import { blockOf, byCommunity, OTHER_AREA, OTHER_BLOCK } from "./deliver-round";

export const QUIET_DAYS = 30;
export const MAX_QTY = 50;

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const isLive = (o) => o.status !== "cancelled";
const isLiveSale = (o) => isLive(o) && o.order_type === "sale";

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// { productId: quantity } from an order's lines, keeping only packs still on
// sale. A pack since switched off is left out, never swapped for another.
export function packsFrom(items, products) {
  const onSale = new Set((products ?? []).map((p) => p.id));
  const out = {};
  for (const it of items ?? []) {
    const n = Number(it.quantity) || 0;
    if (n > 0 && onSale.has(it.product_id)) {
      out[it.product_id] = Math.min(MAX_QTY, (out[it.product_id] ?? 0) + n);
    }
  }
  return out;
}

export const hasPacks = (packs) => Object.values(packs ?? {}).some((n) => n > 0);

// The order lines for these packs, priced from the products table exactly as
// the single-order form prices them.
export function linesFor(packs, products, isSubscriber) {
  return (products ?? [])
    .filter((p) => (packs?.[p.id] ?? 0) > 0)
    .map((p) => ({
      product_id: p.id,
      quantity: packs[p.id],
      unit_price: unitPrice(p, isSubscriber),
      weight_grams: p.weight_grams,
    }));
}

export const subtotalOf = (lines) => lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);

// One row per regular for the chosen delivery date.
export function buildRegulars(customers, { products, date, today }) {
  // Everyone with a live order that day, by name, regular or not.
  const onDay = new Map();
  for (const c of customers ?? []) {
    if (!(c.orders ?? []).some((o) => isLive(o) && o.delivery_date === date)) continue;
    const k = nameKey(c.name);
    if (k) onDay.set(k, [...(onDay.get(k) ?? []), c]);
  }

  const rows = [];
  for (const c of customers ?? []) {
    const sales = (c.orders ?? []).filter(isLiveSale);
    if (sales.length < 2) continue;
    const last = sales.reduce((a, b) =>
      (b.delivery_date.localeCompare(a.delivery_date) ||
        String(b.created_at).localeCompare(String(a.created_at))) > 0 ? b : a
    );
    const already = (c.orders ?? []).find((o) => isLive(o) && o.delivery_date === date) ?? null;
    rows.push({
      id: c.id,
      name: c.name ?? "",
      phone: c.phone ?? "",
      flat: homeOf(c),
      community: placeOf(c),
      isSubscriber: Boolean(c.is_subscriber),
      lastDate: last.delivery_date,
      packs: packsFrom(last.items, products),
      quiet: daysBetween(last.delivery_date, today) > QUIET_DAYS,
      already,
      // Same name, another number: two people, or one entered twice. Said, not blocked.
      sameName: already ? null : (onDay.get(nameKey(c.name)) ?? []).find((x) => x.id !== c.id) ?? null,
    });
  }
  return rows;
}

// Communities in the order Deliver and Plan use, then block, then flat.
export function groupRegulars(rows) {
  const map = new Map();
  for (const r of rows) map.set(r.community, [...(map.get(r.community) ?? []), r]);
  const rank = (r) => (blockOf(r.flat) === OTHER_BLOCK ? 1 : 0);
  return [...map.entries()]
    .sort((a, b) => byCommunity(a[0], b[0]))
    .map(([name, list]) => ({
      name: name === OTHER_AREA ? "Other addresses" : name || "No community",
      rows: [...list].sort(
        (a, b) => rank(a) - rank(b) || collator.compare(a.flat, b.flat) || collator.compare(a.name, b.name)
      ),
    }));
}

export function matches(row, query) {
  const q = String(query ?? "").trim().toLowerCase();
  return !q || [row.name, row.flat, row.phone].some((v) => v.toLowerCase().includes(q));
}

// The two bodies to write. Ids are made here rather than by the database, so a
// save whose reply is lost on a weak signal can still be found and removed.
export function buildWrites(chosen, { products, date, deliveryCharge, newId }) {
  const orders = [];
  const items = [];
  for (const { row, packs } of chosen) {
    const lines = linesFor(packs, products, row.isSubscriber);
    if (lines.length === 0) continue;
    const id = newId();
    const subtotal = subtotalOf(lines);
    orders.push({
      id,
      customer_id: row.id,
      delivery_date: date,
      source: "whatsapp",
      subtotal,
      delivery_charge: deliveryCharge,
      total: subtotal + deliveryCharge,
      order_type: "sale",
      payment_status: "pending",
    });
    items.push(...lines.map((l) => ({ order_id: id, ...l })));
  }
  return { orders, items };
}

const inList = (ids) => `in.(${ids.map((i) => `"${i}"`).join(",")})`;

// All or nothing. Returns { saved } or { clash: [customer ids] } when someone
// ticked already has an order that day (added on another phone meanwhile), in
// which case nothing at all is written. An order with no packs would quietly
// under-count the milk, so any failure removes the whole batch again.
export async function saveRegulars(db, chosen, options) {
  const { orders, items } = buildWrites(chosen, options);
  if (orders.length === 0) return { saved: 0 };

  const there = await db(
    `orders?select=customer_id&delivery_date=eq.${options.date}&status=neq.cancelled` +
      `&customer_id=${inList(orders.map((o) => o.customer_id))}`
  );
  if (there?.length) return { clash: [...new Set(there.map((o) => o.customer_id))] };

  try {
    await db("orders", { method: "POST", body: orders, prefer: "return=minimal" });
    await db("order_items", { method: "POST", body: items, prefer: "return=minimal" });
  } catch (e) {
    try {
      await db(`orders?id=${inList(orders.map((o) => o.id))}`, {
        method: "DELETE",
        prefer: "return=minimal",
      });
    } catch {
      throw new Error(
        "The save was interrupted and some orders may be there without packs. Check this day's orders on Plan before trying again."
      );
    }
    throw new Error(`Nothing was saved. Please try again. (${e.message})`);
  }
  return { saved: orders.length };
}
