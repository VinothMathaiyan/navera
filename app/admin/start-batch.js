// Start batch (Plan, and the old Production table): the evening's milk is
// bought and the batch is under way. Founder decision 2026-12-16: Start also
// stamps orders.sourced_at, so the customer app's tracker shows "Milk sourced".
//
// The milk-to-buy figures do NOT change because of this. computeForecast
// counts by status only (still to make = confirmed); Start already moves the
// orders to preparing, which is what takes them out of milk to buy. sourced_at
// is a timestamp for the customer, never a counting input.
//
// Writes, in order:
//   1. status confirmed → preparing for that date (the database skips
//      cancelled and later orders through the status filter);
//   2. sourced_at = now on that date's orders that were confirmed or
//      preparing when Start was pressed and have no stamp yet (founder,
//      2026-12-17). Never dispatched, delivered or cancelled. An earlier
//      stamp is never overwritten. After write 1 every one of those orders is
//      `preparing`, so the filter is status=eq.preparing: a row still
//      `confirmed` at this point can only be an order placed between the two
//      writes, which Start did not move, so it is left unstamped too.
// Undo puts back exactly what moved: status on the moved ids, and sourced_at
// cleared only on the ids this Start stamped.
//
// `db` is passed in (lib/admin's db) so this can be tested without a network.

const idList = (ids) => `id=in.(${ids.map((i) => `"${i}"`).join(",")})`;

export async function startBatch(db, date, at = new Date().toISOString()) {
  const moved = await db(`orders?delivery_date=eq.${date}&status=eq.confirmed&select=id`, {
    method: "PATCH",
    body: { status: "preparing" },
    prefer: "return=representation",
  });
  const ids = (moved ?? []).map((o) => o.id);
  if (ids.length === 0) return { date, ids, stamped: [] };
  const stampedRows = await db(
    `orders?delivery_date=eq.${date}&status=eq.preparing&sourced_at=is.null&select=id`,
    {
      method: "PATCH",
      body: { sourced_at: at },
      prefer: "return=representation",
    }
  );
  return { date, ids, stamped: (stampedRows ?? []).map((o) => o.id) };
}

export async function undoStart(db, { ids, stamped }) {
  if (ids?.length) {
    await db(`orders?${idList(ids)}`, {
      method: "PATCH",
      body: { status: "confirmed" },
      prefer: "return=minimal",
    });
  }
  if (stamped?.length) {
    await db(`orders?${idList(stamped)}`, {
      method: "PATCH",
      body: { sourced_at: null },
      prefer: "return=minimal",
    });
  }
}
