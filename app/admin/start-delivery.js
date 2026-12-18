// Start delivery (Deliver & Remind, 2026-12-18, founder request): ONE action
// for the evening, never one per customer. The admin ticks the apartments the
// round is leaving for, confirms once, and every confirmed / preparing order
// of those apartments on that date becomes `dispatched` in a single update.
// The database's orders_z_notify trigger then sends each app customer
// "On the way 🚚" (once per order: it is keyed on the order, so starting the
// same order again after an Undo sends nothing new).
//
// The update also stamps dispatched_at, which the customer app's tracker
// shows and which this screen reads back as "On the way ✓ 6:42 pm".
//
// Nothing else about the round changes: dispatched orders are still "to
// deliver" on Deliver, and Delivered / paid at the door write exactly as
// before.
//
// Pure apart from startDelivery / undoStartDelivery, which take `db` (lib/admin's)
// as an argument so they can be tested without a network.

import { areaOf, byCommunity, isOtherOrder, OTHER_AREA } from "./deliver-round";

export const STARTABLE = ["confirmed", "preparing"];
const isStartable = (o) => STARTABLE.includes(o?.status);

// One date's orders, by apartment (the same grouping as the round: "Other"
// addresses are one group, last). Cancelled orders are left out.
//   startable   orders this action would move (confirmed / preparing)
//   onTheWay    orders already dispatched
//   delivered   orders already delivered
//   startedAt   the latest dispatched_at among dispatched / delivered orders
export function deliveryGroups(orders, date) {
  const map = new Map();
  for (const o of orders ?? []) {
    if (o?.delivery_date !== date || o.status === "cancelled") continue;
    const name = isOtherOrder(o) ? OTHER_AREA : areaOf(o);
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(o);
  }
  return [...map.entries()]
    .sort((a, b) => byCommunity(a[0], b[0]))
    .map(([name, list]) => {
      const stamps = list
        .filter((o) => (o.status === "dispatched" || o.status === "delivered") && o.dispatched_at)
        .map((o) => o.dispatched_at)
        .sort();
      return {
        name,
        isOther: name === OTHER_AREA,
        total: list.length,
        startable: list.filter(isStartable).map((o) => o.id),
        onTheWay: list.filter((o) => o.status === "dispatched").length,
        delivered: list.filter((o) => o.status === "delivered").length,
        startedAt: stamps.length ? stamps[stamps.length - 1] : null,
      };
    });
}

// Everything that has something to start is ticked to begin with. An
// apartment already on its way is ticked again only when orders were added
// after it was started.
export const defaultTicks = (groups) =>
  new Set((groups ?? []).filter((g) => g.startable.length > 0).map((g) => g.name));

// What the confirm will do for the ticked apartments.
export function startPlan(groups, ticked) {
  const chosen = (groups ?? []).filter((g) => ticked?.has(g.name) && g.startable.length > 0);
  return {
    ids: chosen.flatMap((g) => g.startable),
    places: chosen.length,
    names: chosen.map((g) => g.name),
  };
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const ordersText = (n) => plural(n, "order");

export const confirmText = ({ ids, places }) =>
  `Start delivery for ${ordersText(ids.length)} in ${plural(places, "apartment")}?`;

export const startedText = (moved, places) =>
  `Delivery started: ${ordersText(moved)} in ${plural(places, "apartment")} on the way.`;

// "6:42 pm" in the kitchen's timezone.
export function timeText(ts, timezone = "Asia/Kolkata") {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true })
      .format(new Date(ts))
      .replace(/\s?([ap])\.?m\.?$/i, (_, x) => ` ${x.toLowerCase()}m`);
  } catch {
    return "";
  }
}

// The line under an apartment's name in the sheet.
export function groupStatus(g, timezone) {
  const parts = [];
  if (g.onTheWay > 0 || g.startedAt) {
    const t = timeText(g.startedAt, timezone);
    parts.push(`On the way ✓${t ? ` ${t}` : ""}`);
  }
  if (g.startable.length > 0) {
    parts.push(parts.length ? `${plural(g.startable.length, "new order")} to start` : ordersText(g.startable.length));
  } else if (!parts.length) {
    parts.push(g.delivered === g.total ? "All delivered" : "Nothing to start");
  }
  return parts.join(" · ");
}

const idList = (ids) => `id=in.(${ids.map((i) => `"${i}"`).join(",")})`;

// The one update. Reads the chosen orders first, so Undo knows each one's
// status and dispatched_at from just before, then moves every one that is
// still confirmed / preparing — an order that moved on meanwhile (delivered,
// cancelled) is left alone by the status filter.
export async function startDelivery(db, ids, at = new Date().toISOString()) {
  if (!ids?.length) return { at, moved: [] };
  const fresh = await db(`orders?${idList(ids)}&status=in.(${STARTABLE.join(",")})&select=id,status,dispatched_at`);
  if (!fresh?.length) return { at, moved: [] };
  const rows = await db(`orders?${idList(fresh.map((o) => o.id))}&status=in.(${STARTABLE.join(",")})&select=id`, {
    method: "PATCH",
    body: { status: "dispatched", dispatched_at: at },
    prefer: "return=representation",
  });
  const done = new Set((rows ?? []).map((o) => o.id));
  return { at, moved: fresh.filter((o) => done.has(o.id)) };
}

// Undo: each order back to the status and dispatched_at it had, but only if
// it is still dispatched (one already marked delivered stays delivered).
// Returns how many were put back.
export async function undoStartDelivery(db, moved) {
  const groups = new Map();
  for (const o of moved ?? []) {
    const k = `${o.status}|${o.dispatched_at ?? ""}`;
    if (!groups.has(k)) groups.set(k, { status: o.status, dispatched_at: o.dispatched_at ?? null, ids: [] });
    groups.get(k).ids.push(o.id);
  }
  let n = 0;
  for (const g of groups.values()) {
    const rows = await db(`orders?${idList(g.ids)}&status=eq.dispatched&select=id`, {
      method: "PATCH",
      body: { status: g.status, dispatched_at: g.dispatched_at },
      prefer: "return=representation",
    });
    n += rows?.length ?? 0;
  }
  return n;
}
