import test from "node:test";
import assert from "node:assert/strict";
import { computePnl } from "../app/admin/pnl-maths.js";

test("sales use the discounted order total once and ignore cancellations", () => {
  const day = "2026-12-18";
  const order = { delivery_date: day, status: "delivered", payment_status: "paid",
    order_type: "sale", subtotal: 100, reward_discount: 20, total: 80, items: [] };
  const result = computePnl({ orders: [order, { ...order, status: "cancelled" }],
    rates: {}, from: day, to: day });
  assert.equal(result.billed, 80);
  assert.equal(result.collected, 80);
  assert.equal(result.referralDiscount, 20);
  assert.equal(result.totalCosts, 0);
  assert.equal(result.profit, 80);
});
