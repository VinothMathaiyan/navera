// After merging main (shared reminder) into the wallet branch: the shared
// pay-later message only ever goes to people who really owe. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { buildCollect } from "../app/admin/deliver-round.js";
import { DEFAULT_REMINDER_TEMPLATE, fillReminder, fillValues } from "../app/admin/reminder-template.js";

const base = (id, phone, extra = {}) => ({
  id,
  reference: `NAV-${id}`,
  delivery_date: "2026-12-16",
  status: "delivered",
  order_type: "sale",
  payment_status: "pending",
  payment_method: null,
  payment_choice: "cod",
  wallet_short: false,
  total: "165",
  items: [{ weight_grams: 200, quantity: 1, unit_price: 165 }],
  customer: { name: `Person ${id}`, phone, flat: "A-1", area: { name: "Casagrand Irene" } },
  ...extra,
});

test("wallet orders are not in To collect; wallet short and plain pay-later are", () => {
  const list = buildCollect([
    base(1, "9000000101"),
    // (A delivered wallet order is never left pending: the delivery trigger
    // either takes the money, as below, or sets wallet_short.)
    base(2, "9000000102", { payment_choice: "wallet", status: "dispatched" }), // not delivered yet
    base(3, "9000000103", { payment_status: "paid", payment_method: "wallet" }),
    base(4, "9000000104", { payment_choice: "wallet", wallet_short: true }),
  ]);
  assert.deepEqual(list.map((p) => p.phone).sort(), ["9000000101", "9000000104"]);
});

test("an Other-address person gets the shared message with no gaps", () => {
  const [p] = buildCollect([
    base(5, "9000000105", { delivery_address: "12 Gandhi St, Villupuram", customer: { name: "Kavya R", phone: "9000000105", flat: "", area: { name: "Other" } } }),
  ]);
  assert.match(p.address, /Gandhi St/);
  const msg = fillReminder(DEFAULT_REMINDER_TEMPLATE, fillValues(p, { dayLabel: () => "Wed 16 Dec", upi: "x@ybl", phone: "63859 11104" }));
  assert.match(msg, /^Hi Kavya, we delivered your fresh paneer on Wed 16 Dec:\n1 × 200 g Paneer\nTotal: ₹165\./);
  assert.doesNotMatch(msg, /undefined|\{\w+\}/);
});
