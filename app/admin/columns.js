// Which All Orders columns an admin sees (2026-12-19, founder request: the
// table should fit a phone without sideways scrolling). Pure apart from the
// two storage helpers, which take the Storage object as an argument.
//
// Hiding a column only hides it from view. Sorting, filters, counts, the Money
// panel and the CSV export all keep working on every column, and a sort on a
// column that is then hidden is left as it is.

// Same keys, same order as SORT_COLUMNS in ./orders-sort.js.
export const COLUMN_KEYS = [
  "reference", "placed", "delivery", "customer", "community",
  "pack", "status", "payment", "source", "total",
];

// "Order" carries the row's tick-box and NAV number — needed to identify and
// select an order — so it can never be hidden.
export const LOCKED_COLUMNS = ["reference"];

export const PHONE_COLUMNS = [
  "reference", "delivery", "customer", "community", "status", "payment",
];

// Under md (768px) counts as a phone, the same line admin.css draws.
export const PHONE_MAX = 767;

export function defaultColumns(width) {
  return Number.isFinite(width) && width <= PHONE_MAX
    ? [...PHONE_COLUMNS]
    : [...COLUMN_KEYS];
}

// Any list → known keys only, in table order, locked ones always present.
export function normaliseColumns(list) {
  const want = new Set(Array.isArray(list) ? list : []);
  LOCKED_COLUMNS.forEach((k) => want.add(k));
  return COLUMN_KEYS.filter((k) => want.has(k));
}

export function toggleColumn(list, key) {
  if (LOCKED_COLUMNS.includes(key) || !COLUMN_KEYS.includes(key)) {
    return normaliseColumns(list);
  }
  return normaliseColumns(
    list.includes(key) ? list.filter((k) => k !== key) : [...list, key]
  );
}

export function sameColumns(a, b) {
  const x = normaliseColumns(a);
  const y = normaliseColumns(b);
  return x.length === y.length && x.every((k, i) => k === y[i]);
}

// One saved view per signed-in admin on each device. The email is lower-cased
// so "Name@x" and "name@x" are the same admin.
export function columnsKey(email) {
  const who = String(email ?? "").trim().toLowerCase() || "unknown";
  return `navera.admin.columns.v1:${who}`;
}

// The saved list, or the default for this width when nothing usable is saved.
// Storage that throws (Safari private mode) is treated as empty.
export function loadColumns(storage, email, width) {
  try {
    const raw = storage?.getItem(columnsKey(email));
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) return normaliseColumns(list);
    }
  } catch {
    // fall through to the default
  }
  return defaultColumns(width);
}

// Saving the default for this width removes the entry, so Reset (and ticking
// back to the default) means "follow the default" again.
export function saveColumns(storage, email, list, width) {
  try {
    const key = columnsKey(email);
    if (sameColumns(list, defaultColumns(width))) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(normaliseColumns(list)));
  } catch {
    // Not being able to remember must never break the table.
  }
}
