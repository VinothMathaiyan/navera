// Quick date choices for the All Orders tab (2026-12-12, founder request:
// "usually we check 1 or 2 days, today and yesterday"). Pure, no clock —
// "today" is passed in, already resolved through settings.timezone, so a
// laptop in another zone can't shift a day.
//
// Every choice is a DELIVERY-date range, the same column the From / to inputs
// have always filtered on. Dates are plain YYYY-MM-DD strings throughout.

export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export const DATE_PRESETS = [
  { key: "all", label: "All dates" },
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "2days", label: "Yesterday + today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "7days", label: "Last 7 days" },
  { key: "custom", label: "Pick dates" },
];

// The { from, to } a preset stands for. "" means that end is open.
// "custom" returns null: the caller uses its own From / to values.
export function presetRange(key, today) {
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case "2days":
      return { from: addDays(today, -1), to: today };
    case "tomorrow": {
      const t = addDays(today, 1);
      return { from: t, to: t };
    }
    case "7days":
      return { from: addDays(today, -6), to: today };
    case "all":
      return { from: "", to: "" };
    default:
      return null;
  }
}

// Packs in a set of orders, by size: { total, sizes: [[grams, qty], …] },
// smallest size first. Pack sizes come from the data, so a new size shows up
// on its own.
export function countPacks(orders) {
  const bySize = new Map();
  let total = 0;
  for (const o of orders) {
    for (const item of o.items ?? []) {
      const q = Number(item.quantity) || 0;
      bySize.set(item.weight_grams, (bySize.get(item.weight_grams) ?? 0) + q);
      total += q;
    }
  }
  return { total, sizes: [...bySize.entries()].sort((a, b) => a[0] - b[0]) };
}
