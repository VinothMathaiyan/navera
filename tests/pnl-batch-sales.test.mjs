// Each P&L batch card's "packs delivered · kg sold" line. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { batchSales } from "../app/admin/pnl-maths.js";

const item = (q, g, kind) => ({ quantity: String(q), weight_grams: g, ...(kind ? { product: { kind } } : {}) });
const order = (date, status, items, order_type = "sale") => ({ delivery_date: date, status, order_type, items });

const batches = [
  { id: "a", batch_date: "2026-12-01", for_delivery_date: "2026-12-02", kg: "5" },
  { id: "b", batch_date: "2026-12-05", for_delivery_date: null, kg: "4.5" },
  { id: "c", batch_date: "2026-12-09", for_delivery_date: "2026-12-10", kg: "3" },
  { id: "d", batch_date: "2026-12-10", for_delivery_date: null, kg: "2" }, // same day as c
];

const orders = [
  order("2026-12-01", "delivered", [item(1, 200)]),             // before any batch
  order("2026-12-02", "delivered", [item(2, 200), item(1, 500)]),
  order("2026-12-04", "delivered", [item(1, 500)]),              // last day of a
  order("2026-12-04", "dispatched", [item(5, 200)]),             // not delivered
  order("2026-12-03", "cancelled", [item(5, 500)]),
  order("2026-12-03", "delivered", [item(1, 100)], "sample"),
  order("2026-12-05", "delivered", [item(3, 200), item(1, 250, "ghee")]), // first day of b
  order("2026-12-20", "delivered", [item(1, 500)]),              // newest batch, no end
];

test("windows run from a batch's day to the day before the next", () => {
  const s = batchSales(batches, orders);
  assert.deepEqual(
    [s.get("a").from, s.get("a").to, s.get("b").from, s.get("b").to, s.get("c").to],
    ["2026-12-02", "2026-12-04", "2026-12-05", "2026-12-09", null]
  );
});

test("counts delivered sales only, sizes biggest first, samples apart", () => {
  const a = batchSales(batches, orders).get("a");
  assert.equal(a.packs, 4);
  assert.deepEqual(a.sizes, [{ grams: 500, n: 2 }, { grams: 200, n: 2 }]);
  assert.equal(a.kgSold, 1.4);
  assert.equal(a.kgMade, 5);
  assert.equal(a.samples, 1);
  assert.equal(a.orders, 2);
});

test("ghee is not paneer", () => {
  const b = batchSales(batches, orders).get("b");
  assert.equal(b.packs, 3);
  assert.equal(b.kgSold, 0.6);
  assert.deepEqual(b.sizes, [{ grams: 200, n: 3 }]);
  assert.equal(b.samples, 0);
});

test("batches on one day share one window and their kg", () => {
  const s = batchSales(batches, orders);
  assert.equal(s.get("c"), s.get("d"));
  assert.equal(s.get("c").batches, 2);
  assert.equal(s.get("c").kgMade, 5);
  assert.equal(s.get("c").kgSold, 0.5);
});

test("nothing delivered yet reads as zero, not missing", () => {
  const s = batchSales([{ id: "x", batch_date: "2027-01-01", kg: "2" }], orders).get("x");
  assert.deepEqual([s.packs, s.kgSold, s.sizes.length, s.samples], [0, 0, 0, 0]);
});
