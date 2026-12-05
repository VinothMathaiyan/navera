// The All Orders Status picker's rules, kept out of the component so they can
// be run without rendering anything.
//
// The picker remembers what is UNTICKED, not what is ticked. An empty list is
// "everything", unticking Delivered leaves whatever else there is, and no
// status ever has to be ticked one by one.

import { STATUS_FLOW, STATUS_LABEL } from "./production-summary";

// A cancelled order is not waiting to be delivered, so it is left out too.
export const NOT_DELIVERED_HIDDEN = ["delivered", "cancelled"];

export const matchesStatus = (order, hidden) => !hidden.includes(order.status);

// Cancelling deletes an order, so "Cancelled" is only listed while an old
// cancelled row still exists.
export function statusOptions(orders) {
  return orders.some((o) => o.status === "cancelled")
    ? [...STATUS_FLOW, "cancelled"]
    : [...STATUS_FLOW];
}

const ticked = (hidden, options) => options.filter((s) => !hidden.includes(s));

export const isAllStatuses = (hidden, options) =>
  ticked(hidden, options).length === options.length;

export function isNotDelivered(hidden, options) {
  const wanted = options.filter((s) => !NOT_DELIVERED_HIDDEN.includes(s));
  const shown = ticked(hidden, options);
  return shown.length === wanted.length && wanted.every((s) => shown.includes(s));
}

// What the closed picker says, and what the Money panel's scope line repeats.
export function statusSummary(hidden, options) {
  if (isAllStatuses(hidden, options)) return "All statuses";
  if (isNotDelivered(hidden, options)) return "Not delivered";
  const shown = ticked(hidden, options);
  if (shown.length === 0) return "No status ticked";
  return shown.map((s) => STATUS_LABEL[s] ?? s).join(" + ");
}

// The status part of the CSV filename.
export function statusSlug(hidden, options) {
  if (isAllStatuses(hidden, options)) return "all";
  if (isNotDelivered(hidden, options)) return "not-delivered";
  return ticked(hidden, options).join("+") || "none";
}
