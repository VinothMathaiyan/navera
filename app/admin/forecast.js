// Production forecast maths, kept out of the dashboard component on purpose:
// these numbers decide how much milk gets bought and how many lemons get cut,
// so they need to be readable and testable on their own rather than buried in
// a useMemo next to the JSX.
//
// Everything here is derived from `settings` — litres per kg and lemons per
// litre are both admin-editable rows, never constants in the code. The
// fallbacks below exist only so a missing column can't render NaN on a kitchen
// screen at 5 a.m.; they are not the source of truth.
//
// THE COUNTING RULE lives here, and here only:
//
//   still to make   = status 'confirmed' and sourced_at not set
//   already handled = 'confirmed' with sourced_at set
//                     | 'preparing' | 'dispatched' | 'delivered'
//   excluded        = 'cancelled'
//
// Milk, lemons, paneer and pack counts are computed from STILL TO MAKE alone.
// A figure that silently includes finished batches is worse than no figure,
// because it looks authoritative while telling Gowri to buy the same milk
// twice — which is exactly what the dashboard did until 2026-08-19, when it
// asked for 10.2 litres for a batch that had already been dispatched.
//
// 'preparing' counts as ALREADY HANDLED, and the reason is purchasing rather
// than production. Gowri buys the milk and then presses Start, so an order in
// 'preparing' has had its milk bought already. Counting it would tell her to
// buy the same litres twice — the identical double-count this rule removes at
// 'dispatched', one status earlier. The figure these screens carry is a
// shopping number, so it follows the money, not the paneer.
//
// MILK SOURCED follows the same reasoning one step earlier (founder decision,
// 2026-12-11). "Milk sourced" sets sourced_at and leaves the status at
// 'confirmed', so a status-only rule would keep asking Gowri to buy milk she
// has just bought. A sourced order therefore counts as already handled for
// milk, lemons, paneer and packs. It stays in orderCount and customerCount —
// it is still an order, and still a household.
//
// This was briefly reversed on 2026-08-20 and reverted the same day. If it is
// ever proposed again, the question to settle first is whether the headline
// means "milk to buy" or "paneer still to make"; those are different numbers
// the moment a batch is underway, and the label on the dashboard says milk.
//
// The rule sits in this module rather than in each screen because it used to
// sit in neither: the production tab filtered, the dashboard did not, and both
// called this file, so the maths agreed while the inputs did not. Any screen
// that wants these numbers passes its orders in RAW — cancelled ones included —
// and reads the fields below. Do not filter by status before calling in, and do
// not re-implement the predicates at a call site.

export const DEFAULT_LITRES_PER_KG = 0;
export const DEFAULT_LEMONS_PER_LITRE = 1;

export const CANCELLED = "cancelled";

export const isCancelled = (o) => o.status === CANCELLED;
export const isSourced = (o) => Boolean(o.sourced_at);
export const isToMake = (o) => o.status === "confirmed" && !isSourced(o);
export const isDone = (o) =>
  (o.status === "confirmed" && isSourced(o)) ||
  o.status === "preparing" ||
  o.status === "dispatched" ||
  o.status === "delivered";

// A different QUESTION from isToMake, and since 2026-12-11 a different SET.
//
// isToMake asks "is there milk still to buy for this?"; this asks "can Start
// still move this row?" — Start PATCHes status=eq.confirmed, so a day whose
// orders are all 'preparing' has nothing left for it to do, and a button that
// does nothing is worse than no button.
//
// They used to select the same orders. Milk sourced split them: a confirmed
// order whose milk is sourced has nothing left to buy (not toMake) but Start
// can still move it (notStarted). So notStarted ⊇ toMake, and the Start button
// must read notStarted — reading toMake would hide Start on an evening whose
// milk is all bought, which is exactly the evening it is pressed. Do not
// collapse them.
export const isNotStarted = (o) => o.status === "confirmed";

// CUSTOMERS, as opposed to orders. Added 2026-10-25 so the admin can see how
// many households are actually coming in, which orders alone hide: someone who
// places two orders for the same evening is two orders and one customer.
//
// The identity is the customer row, never the name or the order. Phone is the
// customer's identity in the database, so it is the fallback if an order ever
// arrives without a joined customer id. An order with neither is counted as its
// own customer rather than dropped — an unknown person is still somebody
// arriving, and a count that silently skips them would read low.
export const customerKey = (o) =>
  o.customer?.id ?? o.customer_id ?? o.customer?.phone ?? `order:${o.id}`;

// Distinct customers across ANY set of orders. Takes the orders as given, so
// the caller decides whether cancelled ones are in; computeForecast passes it
// live orders only. Exported because a total over several days cannot be built
// by adding the per-day counts — a customer who orders for Saturday and Sunday
// is one customer in that window, and adding would count her twice.
export const countCustomers = (orders) =>
  new Set((orders ?? []).map(customerKey)).size;

// The arithmetic for one set of orders. Private: callers get it through
// computeForecast, which decides which orders belong in the set.
function tally(orders, settings) {
  const bySize = new Map();
  let grams = 0;
  let packs = 0;

  for (const order of orders) {
    for (const item of order.items ?? []) {
      const qty = Number(item.quantity) || 0;
      bySize.set(item.weight_grams, (bySize.get(item.weight_grams) ?? 0) + qty);
      grams += Number(item.weight_grams) * qty;
      packs += qty;
    }
  }

  const kg = grams / 1000;
  const perKg = Number(settings?.litres_per_kg ?? DEFAULT_LITRES_PER_KG) || 0;
  const litres = kg * perKg;

  // Always round UP to a whole lemon. Founder's call, from a real batch: five
  // lemons did not set 8.5 L, seven to eight did. One-per-litre rounded up puts
  // 8.5 L at nine — deliberately a little over. Short fails the batch; over
  // costs a few rupees. Do not "improve" this to Math.round.
  const perLitre =
    Number(settings?.lemons_per_litre ?? DEFAULT_LEMONS_PER_LITRE) ||
    DEFAULT_LEMONS_PER_LITRE;
  const lemons = litres > 0 ? Math.ceil(litres * perLitre) : 0;

  return {
    bySize: [...bySize.entries()].sort((a, b) => a[0] - b[0]),
    kg,
    packs,
    // The exact figure, kept because kg × yield is what the arithmetic
    // produces and a test should be able to see it. It is NOT what any screen
    // shows — see `milk`.
    litres,
    // What Gowri actually buys, and the only milk figure any screen may
    // render. Whole litres, always up: you cannot buy 0.2 of a litre, and a
    // dashboard reading 10.2 next to a production tab reading 11 for the same
    // evening is two numbers for one purchase.
    milk: Math.ceil(litres),
    lemons,
    perKg,
    perLitre,
  };
}

export function computeForecast(orders, settings) {
  const all = orders ?? [];
  const live = all.filter((o) => !isCancelled(o));
  const toMake = live.filter(isToMake);
  const done = live.filter(isDone);
  const notStarted = live.filter(isNotStarted);

  return {
    // The headline figures — still to make, i.e. what has yet to be bought for.
    ...tally(toMake, settings),

    // The same arithmetic over every live order, finished ones included. Only
    // for a screen that labels it as such; it is never the purchasing number.
    gross: tally(live, settings),

    orderCount: live.length, // cancelled excluded, as the counts always were
    // Distinct customers behind those same live orders. Same set as orderCount
    // on purpose, so "3 orders · 2 customers" is always one sentence about one
    // group of orders. Samples count: a sample is somebody arriving too.
    customerCount: countCustomers(live),
    toMakeCount: toMake.length,
    doneCount: done.length,
    // Orders the Start action would actually move: every confirmed order,
    // sourced or not. A superset of toMake since milk sourced.
    notStartedCount: notStarted.length,
    cancelled: all.length - live.length,
  };
}
