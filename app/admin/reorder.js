// "Due to reorder" (2026-12-12, founder request). Pure. Built from the rows
// buildCustomerModel already makes, so it counts sales exactly the way the
// Customers table does (cancelled left out, samples apart).
//
// Who is on it: someone who has bought at least twice (a regular, not a
// one-off), whose last paid order is `days` or more days ago, with nothing
// booked since — an upcoming order makes their last sale today-or-later, so
// daysSince is 0 and they drop off on their own. Default gap 14 days: a
// weekly customer who has skipped two weeks (founder decision).

export const REORDER_GAPS = [7, 14, 21, 30];
export const DEFAULT_GAP = 14;

export function dueToReorder(rows, days = DEFAULT_GAP) {
  return (rows ?? [])
    .filter((r) => r.paidOrders >= 2 && r.daysSince !== null && r.daysSince >= days && /^\d{10}$/.test(r.phone ?? ""))
    .sort((a, b) => a.daysSince - b.daysSince || String(a.name).localeCompare(String(b.name)));
}

// Plain, warm, no pressure, and no promise of a day or time — the real day is
// agreed on WhatsApp, as with every order.
export function nudgeText(name) {
  const first = String(name ?? "").trim().split(/\s+/)[0] || "there";
  return [
    `Hi ${first}, this is Navera. Hope you enjoyed the paneer!`,
    "",
    "If you'd like some again, just reply with the pack size and the day that suits you. Prepared after your order, as always.",
    "",
    "Thank you!",
  ].join("\n");
}
