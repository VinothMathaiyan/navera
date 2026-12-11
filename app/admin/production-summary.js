// Seven-day production summary. Pure maths, no React, so the numbers Gowri
// buys milk against can be tested on their own.
//
// Named with a hyphen rather than `production.js` on purpose: the component
// next to it is `Production.js`, and Windows filesystems are case-insensitive,
// so those two would be the same file.
//
// THE COUNTING RULE (still to make = 'confirmed') now lives in ./forecast.js,
// next to the arithmetic it governs, and is applied there. This file used to
// apply it here as well — which is precisely how the dashboard came to disagree
// with this screen: both called computeForecast, so the maths could not drift,
// but only one of them filtered, so the inputs did. Pass orders in raw.

import { computeForecast, countCustomers, isCancelled } from "./forecast";

// The status vocabulary is defined with the maths it governs and re-exported
// here, so a component still has one import site for all of it.
export { CANCELLED, isCancelled, isDone, isNotStarted, isToMake } from "./forecast";

// The order of orders.status, matching the CHECK constraint. 'cancelled' is
// deliberately not in this list — it is a departure from the flow, not a step
// along it, and is reached only through its own confirmed action.
export const STATUS_FLOW = ["confirmed", "preparing", "dispatched", "delivered"];

export const STATUS_LABEL = {
  confirmed: "Confirmed",
  preparing: "Preparing",
  dispatched: "Dispatched",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const nextStatus = (s) => {
  const i = STATUS_FLOW.indexOf(s);
  return i >= 0 && i < STATUS_FLOW.length - 1 ? STATUS_FLOW[i + 1] : null;
};
export const prevStatus = (s) => {
  const i = STATUS_FLOW.indexOf(s);
  return i > 0 ? STATUS_FLOW[i - 1] : null;
};

/* ---------------------------------------------- dates */

const parts = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const toISO = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// The next `count` delivery days, today included.
//
// Counted in DELIVERY days, not calendar days. A fixed seven-calendar-day
// window changed shape depending on which day it was opened — on a Saturday it
// covered one weekend run with the next one invisible, so a forward order on
// the following Sunday simply could not appear; on a Tuesday it covered a whole
// run with room to spare. An operational screen should look the same whenever
// it is opened.
//
// The delivery weekdays come from settings, and nothing here assumes how many
// there are per week: six dates are returned whether the business delivers on
// one day a week or on all seven.
//
// Days with no orders still get a row — a missing row reads exactly like a zero
// row, but hides the fact that the day was considered at all.
export function nextDeliveryDates(deliveryDays, fromISO, count = 6) {
  const set = new Set((deliveryDays ?? []).map(Number));
  const out = [];
  if (set.size === 0 || count <= 0) return out;

  const d = parts(fromISO);
  // A year of walking is far more than six deliveries can need — even at a
  // single delivery day a week that is 42 days — and it bounds the loop so a
  // bad settings row can never spin forever.
  for (let i = 0; i < 370 && out.length < count; i++) {
    if (set.has(d.getDay())) out.push(toISO(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/* ---------------------------------------------- one day */

export function summariseDate(ordersForDate, settings) {
  // Raw orders in, including cancelled ones: computeForecast owns both the
  // counting rule and the rounding, so this screen and the dashboard cannot
  // hold different opinions about the same evening. Nothing here re-derives a
  // figure it could read.
  const f = computeForecast(ordersForDate, settings);

  // Confirmed orders whose milk is not marked sourced yet — what the row's
  // "Mark milk sourced" button acts on. A mark, not a status: it does not
  // change any figure above, which follow status alone.
  const confirmed = (ordersForDate ?? []).filter((o) => o.status === "confirmed");
  const unsourced = confirmed.filter((o) => !o.sourced_at).length;

  return {
    orders: f.orderCount, // cancelled excluded from the headline count
    customers: f.customerCount, // distinct people behind those orders
    done: f.doneCount,
    toMake: f.toMakeCount,
    // What Start can still act on — see isNotStarted. Not the same as toMake
    // now that 'preparing' counts as still to make.
    notStarted: f.notStartedCount,
    confirmed: confirmed.length,
    unsourced,
    cancelled: f.cancelled,
    kg: f.kg,
    litres: f.litres,
    milk: f.milk,
    lemons: f.lemons,
    bySize: f.bySize,
  };
}

/* ---------------------------------------------- the week */

export function buildProductionSummary(orders, settings, dates) {
  const rows = (dates ?? []).map((date) => ({
    date,
    ...summariseDate((orders ?? []).filter((o) => o.delivery_date === date), settings),
  }));

  // Milk and lemons total the per-day ROUNDED figures rather than rounding a
  // grand total: these are separate evening batches bought separately, so the
  // sum of what she actually buys is the honest number. kg stays exact.
  const totals = rows.reduce(
    (t, r) => ({
      orders: t.orders + r.orders,
      done: t.done + r.done,
      toMake: t.toMake + r.toMake,
      notStarted: t.notStarted + r.notStarted,
      kg: t.kg + r.kg,
      milk: t.milk + r.milk,
      lemons: t.lemons + r.lemons,
    }),
    { orders: 0, customers: 0, done: 0, toMake: 0, notStarted: 0, kg: 0, milk: 0, lemons: 0 }
  );

  // Customers are the one column that must NOT be summed: someone who orders
  // for Saturday and again for Sunday is one customer across the window, and
  // adding the two days would count her twice. So the total is a fresh count
  // of distinct customers over every live order on the dates shown.
  const shown = new Set(dates ?? []);
  totals.customers = countCustomers(
    (orders ?? []).filter((o) => shown.has(o.delivery_date) && !isCancelled(o))
  );

  return { rows, totals };
}
