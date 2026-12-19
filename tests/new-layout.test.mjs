// The app features on the new admin layout (2026-12-16): Deliver's wallet and
// "Other" address rules, bulk updates leaving wallet orders alone, the
// wallet-aware payment reminder, and what the customer detail shows before a
// delete. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import {
  addressLine,
  buildCollect,
  buildRound,
  isOtherOrder,
  owes,
  payState,
  rowKind,
} from "../app/admin/deliver-round.js";
import { planBulk } from "../app/admin/bulk.js";
import { reminderMessage } from "../app/admin/reminder-rules.js";
import { buildCustomerModel } from "../app/admin/customers-stats.js";
import { paymentWrite, PICKABLE_PAYMENT_CHOICES } from "../app/admin/payments.js";

const D = "2026-12-17";
let n = 0;
const o = (extra = {}) => ({
  id: `o${++n}`,
  reference: `NAV-${n}`,
  delivery_date: D,
  status: "confirmed",
  order_type: "sale",
  payment_status: "pending",
  payment_method: null,
  total: "170",
  customer: { id: `c${n}`, name: `Cust ${n}`, phone: `90000000${String(n).padStart(2, "0")}`, flat: "B303", area: { name: "Airview" } },
  items: [{ weight_grams: 200, quantity: 1 }],
  ...extra,
});

test("wallet order: Paid from wallet, only Delivered, nothing to collect", () => {
  const w = o({ payment_choice: "wallet", wallet_short: false });
  assert.equal(rowKind(w), "wallet");
  assert.equal(payState(w), "Paid from wallet");
  assert.equal(owes(w), false);
  assert.equal(buildRound([w], D).toCollect, 0);
});

test("wallet-short order gets the normal pay buttons", () => {
  const s = o({ payment_choice: "cod", wallet_short: true });
  assert.equal(rowKind(s), "pay");
  assert.equal(buildRound([s], D).toCollect, 170);
});

test("delivered wallet order paid by the trigger reads Paid from wallet", () => {
  const p = o({ status: "delivered", payment_choice: "wallet", payment_status: "paid", payment_method: "wallet" });
  assert.equal(payState(p), "Paid from wallet");
  assert.equal(buildCollect([p]).length, 0);
});

test("Other orders: their own group, last, with the address; empty says WhatsApp", () => {
  const other = o({ customer: { name: "Ravi", phone: "9000000099", flat: null, area: { name: "Other" } }, delivery_address: "12 Gandhi St, Tambaram" });
  const bare = o({ customer: { name: "Meena", phone: "9000000098", flat: null, area: { name: "Other" } } });
  const apt = o();
  const z = o({ customer: { name: "Zed", phone: "9000000097", flat: "A1", area: { name: "Zeta Towers" } } });
  const r = buildRound([other, bare, apt, z], D);
  assert.deepEqual(r.communities.map((c) => c.name), ["Airview", "Zeta Towers", "Other"]);
  const last = r.communities.at(-1);
  assert.equal(last.isOther, true);
  assert.equal(last.blocks.length, 1);
  assert.equal(addressLine(other), "12 Gandhi St, Tambaram");
  assert.equal(addressLine(bare), "Address on WhatsApp");
  assert.equal(addressLine(apt), "");
  assert.equal(isOtherOrder(apt), false);
});

test("bulk payment actions leave wallet orders alone; Mark delivered still applies", () => {
  const held = o({ payment_choice: "wallet", wallet_short: false });
  const paid = o({ status: "delivered", payment_status: "paid", payment_method: "wallet" });
  const cod = o();
  const upi = planBulk([held, paid, cod], "paid:upi");
  assert.deepEqual(upi.apply.map((x) => x.id), [cod.id]);
  assert.equal(upi.skipped.length, 2);
  const unpaid = planBulk([paid], "pending");
  assert.equal(unpaid.apply.length, 0);
  assert.deepEqual(planBulk([held], "delivered").apply.map((x) => x.id), [held.id]);
});

test("wallet is never pickable or writable as a payment", () => {
  assert.ok(!PICKABLE_PAYMENT_CHOICES.some((c) => c.value === "paid:wallet"));
  assert.throws(() => paymentWrite("paid:wallet"));
});

test("payment reminder says it is settled instead of chasing money", () => {
  const day = () => "Thu 17 Dec";
  const wallet = reminderMessage({ kind: "payment" }, o({ payment_choice: "wallet", wallet_short: false }), day);
  assert.match(wallet, /Paid from your Navera wallet\./);
  assert.doesNotMatch(wallet, /pending/);
  const upi = reminderMessage({ kind: "payment" }, o({ payment_status: "paid", payment_method: "upi" }), day);
  assert.match(upi, /Already paid\./);
  const owing = reminderMessage({ kind: "payment" }, o({ status: "delivered" }), day);
  assert.match(owing, /₹170 for NAV-\d+ \(Thu 17 Dec\) is still pending/);
});

test("customer detail: open orders, money due, deleted flag and latest address", () => {
  const cust = { id: "cx", name: "Asha", phone: "9000000050", flat: null, area: { name: "Other" } };
  const rows = [
    o({ customer: cust, status: "delivered", delivery_date: "2026-12-10", delivery_address: "Old address" }),
    o({ customer: cust, status: "delivered", delivery_date: "2026-12-12", payment_status: "paid", payment_method: "upi", delivery_address: "New address" }),
    o({ customer: cust, status: "confirmed", delivery_date: "2026-12-19" }),
    o({ customer: cust, status: "cancelled", delivery_date: "2026-12-20" }),
  ];
  const { rows: model } = buildCustomerModel(rows, { today: "2026-12-16" });
  assert.equal(model.length, 1);
  const r = model[0];
  assert.equal(r.customerId, "cx");
  assert.equal(r.due, 170);
  assert.deepEqual(r.openOrders.map((x) => x.ref), [rows[2].reference]);
  assert.equal(r.address, "New address");
  assert.equal(r.deleted, false);
  const gone = buildCustomerModel(
    [o({ customer: { id: "cy", name: "Deleted customer", phone: "deleted-abc", deleted_at: "2026-12-16T10:00:00Z" }, status: "delivered" })],
    { today: "2026-12-16" }
  ).rows[0];
  assert.equal(gone.deleted, true);
});
