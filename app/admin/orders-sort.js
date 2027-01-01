// Column sorting for the All Orders table. Pure, so it can be exercised
// without rendering. It only reorders rows: which orders are listed, and every
// figure in the Money panel, are decided before this runs.
//
// Ties keep the order the rows arrived in (newest delivery date, then newest
// placed), because Array sort is stable. So sorting by customer lists each
// customer's orders together, newest delivery first. Two customers who share a
// name are kept apart by phone, never interleaved.
//
// Blank values sit at the bottom whichever way a column is turned, the same
// rule the Customers view follows.

import { homeOf, placeOf } from "./place";
import { STATUS_FLOW } from "./production-summary";

const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

const text = (v) => String(v ?? "").trim() || null;

const compare = (a, b) =>
  typeof a === "number" ? a - b : collator.compare(a, b);

const STATUS_RANK = [...STATUS_FLOW.filter((s) => s !== "cancelled"), "cancelled"];

const name = (o) => text(o.customer?.name);
const phone = (o) => text(o.customer?.phone);
const flat = (o) => text(homeOf(o.customer));

// first: the direction a first tap gives. asc / desc: how each direction is
// described on screen. then: tie-breaks, always ascending.
export const SORT_COLUMNS = [
  {
    key: "reference", label: "Order", first: "desc",
    asc: "oldest first", desc: "newest first",
    value: (o) => text(o.reference),
  },
  {
    key: "placed", label: "Placed", first: "desc",
    asc: "oldest first", desc: "newest first",
    value: (o) => Date.parse(o.created_at) || null,
  },
  {
    key: "delivery", label: "Delivery", first: "desc",
    asc: "oldest first", desc: "newest first",
    value: (o) => text(o.delivery_date),
  },
  {
    key: "customer", label: "Customer", first: "asc",
    asc: "A to Z", desc: "Z to A",
    value: name,
    then: [phone],
  },
  {
    key: "community", label: "Community", first: "asc",
    asc: "A to Z", desc: "Z to A",
    value: (o) => text(placeOf(o.customer)),
    then: [flat, name, phone],
  },
  {
    key: "pack", label: "Pack", first: "desc",
    asc: "smallest total weight first", desc: "largest total weight first",
    value: (o) =>
      (o.items ?? []).reduce(
        (g, i) => g + Number(i.weight_grams) * Number(i.quantity),
        0
      ),
  },
  {
    key: "status", label: "Status", first: "asc",
    asc: "Confirmed first", desc: "furthest along first",
    value: (o) => {
      const i = STATUS_RANK.indexOf(o.status);
      return i < 0 ? null : i;
    },
  },
  {
    // Matches what the cell shows: a sample reads "—", so it counts as blank.
    key: "payment", label: "Payment", first: "asc",
    asc: "Pending first", desc: "Paid first",
    value: (o) =>
      o.order_type === "sample" ? null : o.payment_status === "paid" ? 1 : 0,
  },
  {
    key: "source", label: "Source", first: "asc",
    asc: "A to Z", desc: "Z to A",
    value: (o) => text(o.source),
  },
  {
    key: "total", label: "Total", first: "desc", num: true,
    asc: "lowest first", desc: "highest first",
    value: (o) => Number(o.total ?? 0),
  },
];

export const DEFAULT_SORT = { key: "delivery", dir: "desc" };

const columnFor = (key) => SORT_COLUMNS.find((c) => c.key === key);

export function nextSort(current, key) {
  if (current.key === key) {
    return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  }
  return { key, dir: columnFor(key).first };
}

// One comparison with blanks pushed to the bottom; `sign` flips the rest.
function order(a, b, sign) {
  if (a === null || b === null) {
    return a === b ? 0 : a === null ? 1 : -1;
  }
  return sign * compare(a, b);
}

export function sortOrders(rows, { key, dir }) {
  const col = columnFor(key);
  const sign = dir === "asc" ? 1 : -1;
  return rows.slice().sort((a, b) => {
    let c = order(col.value(a), col.value(b), sign);
    for (const tie of col.then ?? []) {
      if (c) break;
      c = order(tie(a), tie(b), 1);
    }
    return c;
  });
}

export function describeSort({ key, dir }) {
  const col = columnFor(key);
  return `Sorted by ${col.label.toLowerCase()}: ${col[dir]}.`;
}
