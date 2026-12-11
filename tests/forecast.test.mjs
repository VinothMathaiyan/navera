// Forecast maths: what Gowri buys milk and lemons against. Run with `npm test`.
// Rows are shaped the way PostgREST returns them — numerics as strings.

import test from "node:test";
import assert from "node:assert/strict";
import { computeForecast, isDone, isNotStarted, isToMake } from "../app/admin/forecast.js";
import { buildProductionSummary, summariseDate } from "../app/admin/production-summary.js";

const settings = { litres_per_kg: "8.5", lemons_per_litre: "1" };

let n = 0;
const order = (status, grams, extra = {}) => ({
  id: `o${++n}`,
  status,
  delivery_date: "2026-12-13",
  customer: { id: extra.customerId ?? `c${n}` },
  items: [{ weight_grams: grams, quantity: "1" }],
  ...extra,
});

test("founder's measured batch: 1 kg → 8.5 L → 9 L to buy, 9 lemons", () => {
  const f = computeForecast([order("confirmed", 500), order("confirmed", 500)], settings);
  assert.equal(f.kg, 1);
  assert.equal(f.litres, 8.5);
  assert.equal(f.milk, 9);
  assert.equal(f.lemons, 9);
});

test("only confirmed counts toward milk; preparing and later are handled; cancelled is excluded", () => {
  const f = computeForecast(
    [
      order("confirmed", 200),
      order("preparing", 500),
      order("dispatched", 500),
      order("delivered", 500),
      order("cancelled", 500),
    ],
    settings
  );
  assert.equal(f.kg, 0.2);
  assert.equal(f.toMakeCount, 1);
  assert.equal(f.doneCount, 3);
  assert.equal(f.orderCount, 4);
  assert.equal(f.cancelled, 1);
});

/* ---- milk sourced (founder decision, 2026-12-11) ---- */

test("a confirmed order with sourced_at no longer counts toward milk to buy", () => {
  const sourced = order("confirmed", 500, { sourced_at: "2026-12-12T12:30:00Z" });
  const open = order("confirmed", 200);
  const f = computeForecast([sourced, open], settings);
  assert.equal(f.kg, 0.2);
  assert.equal(f.milk, Math.ceil(0.2 * 8.5));
  assert.equal(f.toMakeCount, 1);
  assert.equal(f.doneCount, 1);
  assert.deepEqual(f.bySize, [[200, 1]]);
});

test("a sourced order stays in the order and customer counts", () => {
  const f = computeForecast(
    [
      order("confirmed", 500, { sourced_at: "2026-12-12T12:30:00Z", customerId: "same" }),
      order("confirmed", 200, { customerId: "same" }),
      order("confirmed", 200, { sourced_at: "2026-12-12T12:30:00Z", customerId: "other" }),
    ],
    settings
  );
  assert.equal(f.orderCount, 3);
  assert.equal(f.customerCount, 2);
  assert.equal(f.gross.kg, 0.9);
});

test("a day whose milk is all sourced asks for nothing, but Start can still move it", () => {
  const rows = [
    order("confirmed", 500, { sourced_at: "2026-12-12T12:30:00Z" }),
    order("confirmed", 200, { sourced_at: "2026-12-12T12:31:00Z" }),
  ];
  const f = computeForecast(rows, settings);
  assert.equal(f.milk, 0);
  assert.equal(f.lemons, 0);
  assert.equal(f.toMakeCount, 0);
  assert.equal(f.notStartedCount, 2);
});

test("toMake and done partition the live orders; notStarted is every confirmed order", () => {
  const rows = [
    order("confirmed", 200),
    order("confirmed", 200, { sourced_at: "2026-12-12T12:30:00Z" }),
    order("preparing", 200, { sourced_at: "2026-12-12T12:30:00Z" }),
    order("delivered", 200),
    order("cancelled", 200, { sourced_at: "2026-12-12T12:30:00Z" }),
  ];
  const live = rows.filter((o) => o.status !== "cancelled");
  for (const o of live) assert.notEqual(isToMake(o), isDone(o), o.id);
  assert.deepEqual(
    live.filter(isNotStarted).map((o) => o.id),
    live.filter((o) => o.status === "confirmed").map((o) => o.id)
  );
  for (const o of live.filter(isToMake)) assert.ok(isNotStarted(o));
});

test("dashboard and production give the same figures for the same day", () => {
  const rows = [
    order("confirmed", 500, { sourced_at: "2026-12-12T12:30:00Z" }),
    order("confirmed", 500),
    order("preparing", 200),
  ];
  const f = computeForecast(rows, settings);
  const d = summariseDate(rows, settings);
  assert.deepEqual(
    { orders: d.orders, done: d.done, toMake: d.toMake, kg: d.kg, milk: d.milk, lemons: d.lemons },
    { orders: f.orderCount, done: f.doneCount, toMake: f.toMakeCount, kg: f.kg, milk: f.milk, lemons: f.lemons }
  );
  assert.equal(d.unsourced, 1);
  assert.equal(d.confirmed, 2);
});

test("samples and app/weekly orders count like any other order", () => {
  const f = computeForecast(
    [
      order("confirmed", 100, { order_type: "sample" }),
      order("confirmed", 200, { source: "app" }),
      order("confirmed", 200, { source: "weekly" }),
    ],
    settings
  );
  assert.equal(f.kg, 0.5);
  assert.equal(f.orderCount, 3);
});

test("the week's total counts a customer once across days", () => {
  const rows = [
    order("confirmed", 200, { customerId: "x", delivery_date: "2026-12-13" }),
    order("confirmed", 200, { customerId: "x", delivery_date: "2026-12-14" }),
  ];
  const { totals } = buildProductionSummary(rows, settings, ["2026-12-13", "2026-12-14"]);
  assert.equal(totals.orders, 2);
  assert.equal(totals.customers, 1);
});
