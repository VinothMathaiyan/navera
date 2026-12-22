// Profit & loss (2026-12-12, founder request). Pure: no clock, no fetch.
//
// Revenue comes from orders (already in the admin); costs from three admin-only
// tables: batches (paneer made by our team at a rate per kg, stored as kind
// 'bought', or made from milk + lemons),
// expenses (transport, wages, packaging other than labels, other) and
// cost_rates (label and pouch cost per pack).
//
//   billed        = sum(total) of sales delivered in the period (paid or not)
//   collected     = the paid part of that; outstanding = the rest
//   paneer cost   = batches whose delivery date (or batch date) is in the period
//   per-pack cost = every pack sent out (sales AND samples) × (label + pouch)
//   per-batch     = each batch's own transport_cost + labour_cost (filled in
//                   from cost_rates when the batch is added, editable per batch;
//                   per batch, not per month — founder, 2026-12-12)
//   expenses      = by category, by expense date (anything extra)
//   profit        = billed − all costs
//
// Samples are NOT subtracted again: the paneer they used is already inside the
// paneer cost. Their cost is shown on its own for information only.
//
// Wastage = kg of paneer paid for − kg actually packed (sales + samples). If
// more was packed than paid for, a batch is probably missing from the records,
// and that is reported as missing, never as negative wastage.

export const EXPENSE_CATEGORIES = [
  { key: "transport", label: "Transport" },
  { key: "wages", label: "Labour" },
  { key: "packaging", label: "Packaging (boxes, ice, other)" },
  { key: "other", label: "Other" },
];

const num = (v) => Number(v ?? 0) || 0;
const inRange = (d, from, to) => !!d && d >= from && d <= to;
export const batchDay = (b) => b.for_delivery_date || b.batch_date;

export function monthRange(ym) {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
}

// The last `n` months ending with the one `today` is in, newest first.
export function recentMonths(today, n = 6) {
  let [y, m] = today.slice(0, 7).split("-").map(Number);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}

export function computePnl({ orders, batches, expenses, rates, from, to }) {
  const live = (orders ?? []).filter((o) => o.status !== "cancelled" && inRange(o.delivery_date, from, to));
  const sales = live.filter((o) => o.order_type !== "sample");
  const samples = live.filter((o) => o.order_type === "sample");

  const packsOf = (list) => list.reduce((t, o) => t + (o.items ?? []).reduce((s, i) => s + num(i.quantity), 0), 0);
  const kgOf = (list) =>
    list.reduce((t, o) => t + (o.items ?? []).reduce((s, i) => s + num(i.quantity) * num(i.weight_grams), 0), 0) / 1000;

  const billed = sales.reduce((t, o) => t + num(o.total), 0);
  const collected = sales.filter((o) => o.payment_status === "paid").reduce((t, o) => t + num(o.total), 0);

  const packs = packsOf(live);
  const kgSold = kgOf(sales);
  const kgSample = kgOf(samples);
  const kgPacked = kgSold + kgSample;

  const bIn = (batches ?? []).filter((b) => inRange(batchDay(b), from, to));
  const kgBought = bIn.reduce((t, b) => t + num(b.kg), 0);
  const paneerCost = bIn.reduce((t, b) => t + num(b.total_cost), 0);
  const costPerKg = kgBought > 0 ? paneerCost / kgBought : null;

  const batchTransport = bIn.reduce((t, b) => t + num(b.transport_cost), 0);
  const batchLabour = bIn.reduce((t, b) => t + num(b.labour_cost), 0);

  const labelCost = packs * num(rates?.label_per_pack);
  const pouchCost = packs * num(rates?.pouch_per_pack);

  const eIn = (expenses ?? []).filter((e) => inRange(e.expense_date, from, to));
  const byCat = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.key, 0]));
  for (const e of eIn) byCat[e.category] = (byCat[e.category] ?? 0) + num(e.amount);
  const extraExpenses = { ...byCat };
  byCat.transport += batchTransport;
  byCat.wages += batchLabour;

  const totalCosts = paneerCost + labelCost + pouchCost + Object.values(byCat).reduce((a, b) => a + b, 0);
  const profit = billed - totalCosts;

  const diff = kgBought - kgPacked;
  const round3 = (x) => Math.round(x * 1000) / 1000;
  return {
    from, to,
    orders: live.length,
    saleOrders: sales.length,
    referralDiscount: sales.reduce((sum, o) => sum + num(o.reward_discount), 0),
    billed, collected, outstanding: billed - collected,
    packs, kgSold: round3(kgSold), kgSample: round3(kgSample), kgPacked: round3(kgPacked),
    batches: bIn.length, kgBought: round3(kgBought), paneerCost, costPerKg,
    labelCost, pouchCost,
    expenses: byCat, extraExpenses, batchTransport, batchLabour,
    totalCosts, profit,
    marginPct: billed > 0 ? profit / billed : null,
    profitPerKgSold: kgSold > 0 ? profit / kgSold : null,
    wastageKg: diff > 0.0005 ? round3(diff) : 0,
    wastageValue: diff > 0.0005 && costPerKg != null ? diff * costPerKg : 0,
    missingKg: diff < -0.0005 ? round3(-diff) : 0,
    sampleCostAtCost: costPerKg != null ? kgSample * costPerKg : null,
  };
}

// A batch's total: kind 'bought' (shown as "Our team (rate per kg)", paid at a rate
// per kg) → kg × rate; made → milk + lemons.
// Such a batch entered from the form carries rate_per_kg (kg × rate);
// saved rows carry total_cost.
export function batchTotal({ kind, kg, rate_per_kg, total_cost, milk_litres, milk_rate, lemons, lemon_rate }) {
  if (kind === "bought") return rate_per_kg != null && rate_per_kg !== "" ? num(kg) * num(rate_per_kg) : num(total_cost);
  return num(milk_litres) * num(milk_rate) + num(lemons) * num(lemon_rate);
}

// What each batch sold (founder request, 2026-12-19). A batch covers orders
// DELIVERED from its day (for_delivery_date, else batch_date) up to the day
// before the next batch's day; the newest batch has no end. Batches that share
// a day share one window, so their orders are not counted twice: each of them
// shows the same figures, against the kg of all of them together.
//
// Only status 'delivered' counts. Sales and samples are kept apart: packs and
// kg are sales; samples are a count of sample orders. Ghee lines are not
// paneer and are left out (items without a kind are paneer, as before kinds).
const addDay = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

export function batchSales(batches, orders) {
  const days = [...new Set((batches ?? []).map(batchDay).filter(Boolean))].sort();
  const delivered = (orders ?? []).filter((o) => o.status === "delivered" && o.delivery_date);
  const byDay = new Map();
  days.forEach((from, i) => {
    const to = i + 1 < days.length ? addDay(days[i + 1], -1) : null;
    const group = (batches ?? []).filter((b) => batchDay(b) === from);
    const inWin = delivered.filter((o) => o.delivery_date >= from && (to == null || o.delivery_date <= to));
    const sizes = new Map();
    let packs = 0;
    let grams = 0;
    for (const o of inWin) {
      if (o.order_type === "sample") continue;
      for (const it of o.items ?? []) {
        if (it.product?.kind === "ghee") continue;
        const q = num(it.quantity);
        const g = num(it.weight_grams);
        packs += q;
        grams += q * g;
        sizes.set(g, (sizes.get(g) ?? 0) + q);
      }
    }
    byDay.set(from, {
      from, to,
      batches: group.length,
      kgMade: Math.round(group.reduce((t, b) => t + num(b.kg), 0) * 1000) / 1000,
      orders: inWin.filter((o) => o.order_type !== "sample").length,
      packs,
      sizes: [...sizes].filter(([, n]) => n > 0).sort((a, b) => b[0] - a[0]).map(([grams, n]) => ({ grams, n })),
      kgSold: Math.round(grams) / 1000,
      samples: inWin.filter((o) => o.order_type === "sample").length,
    });
  });
  return new Map((batches ?? []).filter((b) => batchDay(b)).map((b) => [b.id, byDay.get(batchDay(b))]));
}
