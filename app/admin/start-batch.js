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
//   2. sourced_at = now on every order for that date that is not cancelled
//      and has no stamp yet (founder, 2026-12-17: "that delivery date's
//      orders", not only the ones Start moved). An earlier stamp is never
//      overwritten. `confirmed` is excluded from this write on purpose: the
//      orders Start moved are preparing by now, so a confirmed row here is an
//      order placed between the two writes, which Start did not touch.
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
    `orders?delivery_date=eq.${date}&status=not.in.(cancelled,confirmed)&sourced_at=is.null&select=id`,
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
