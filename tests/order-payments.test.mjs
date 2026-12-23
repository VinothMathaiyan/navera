// Payments to check (Deliver) and Settings › Payments. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import * as p from "../app/admin/order-payments.js";

const cust = { id: "c1", name: "Asha", phone: "9000000001" };
const ord = (id, amount, total_now = amount) => ({ id, reference: "NAV-" + id, date: "2026-12-26", amount, total_now, payment_status: "pending" });
const claim = { id: "p1", method: "direct", status: "claimed", amount: 565, unapplied: 0, needs_action: "confirm", payer_name: "", customer: cust, orders: [ord("1", 400), ord("2", 165)], created_at: "2026-12-22T10:00:00Z" };
const review = { id: "p2", method: "cashfree", status: "review", amount: 330, unapplied: 0, needs_action: "review", provider_ref: "cf_123", customer: cust, orders: [ord("3", 330)], created_at: "2026-12-22T09:00:00Z" };
const refund = { id: "p3", method: "cashfree", status: "succeeded", amount: 165, unapplied: 165, needs_action: "refund", customer: cust, orders: [ord("4", 165)], created_at: "2026-12-22T08:00:00Z" };
const done = { id: "p4", method: "cashfree", status: "succeeded", amount: 165, unapplied: 0, needs_action: null, customer: cust, orders: [ord("5", 165)], created_at: "2026-12-21T08:00:00Z" };
const list = [claim, review, refund, done];

test("confirm: says paid, check PhonePe, and both questions", () => {
  assert.equal(p.actionText(claim), "Says paid ₹565. Check PhonePe first.");
  assert.equal(p.askReceived(claim), "Did you see ₹565 from Asha in PhonePe?");
  assert.equal(p.askNotFound(claim), "Tell Asha we couldn't find it?");
  assert.equal(p.askReceived({ ...claim, payer_name: " A Kumar " }), "Did you see ₹565 from A Kumar in PhonePe?");
});
test("confirm: an order whose total changed is said before Received", () => {
  const c = { ...claim, orders: [ord("1", 400, 450), ord("2", 165)] };
  assert.deepEqual(p.changedOrders(c).map((o) => o.id), ["1"]);
  assert.match(p.askReceived(c), /NAV-1 is now ₹450, not ₹400/);
  assert.deepEqual(p.changedOrders(claim), []);
});
test("review: amount doesn't match", () => assert.equal(p.actionText(review), "Amount doesn't match. Check in Cashfree."));
test("refund: give back by hand", () =>
  assert.equal(p.actionText(refund), "₹165 was received but couldn't be put on an order (already paid, cancelled or changed). Give it back by hand."));
test("nothing to do: no text", () => assert.equal(p.actionText(done), ""));

test("badge count equals the open payments", () => {
  assert.equal(p.toCheckCount(list), 3);
  assert.equal(p.toCheckCount([done]), 0);
  assert.equal(p.toCheckCount(null), 0);
  assert.deepEqual(p.needsAction(list).map((x) => x.id), ["p1", "p2", "p3"]);
  assert.deepEqual(p.recentPayments(list).map((x) => x.id), ["p4"]);
});
test("recent payments: method and result", () => {
  assert.equal(p.methodLabel(done), "Pay now");
  assert.equal(p.methodLabel(claim), "UPI ID");
  assert.equal(p.resultLabel(done), "Paid");
  assert.equal(p.resultLabel({ ...claim, status: "confirmed", needs_action: null }), "Marked paid");
  assert.equal(p.resultLabel({ ...claim, status: "rejected", needs_action: null }), "Not found");
  assert.equal(p.resultLabel({ ...refund, needs_action: null }), "Given back");
});
test("orders with an open claim say 'Says paid, check' until paid", () => {
  const ids = p.claimedOrderIds(list);
  assert.deepEqual([...ids], ["1", "2"]);
  const out = p.markSaysPaid([{ id: "1", payment_status: "pending" }, { id: "2", payment_status: "paid" }, { id: "9", payment_status: "pending" }], ids);
  assert.deepEqual(out.map((o) => !!o.says_paid), [true, false, false]);
  const same = [{ id: "1" }];
  assert.equal(p.markSaysPaid(same, new Set()), same);
});
test("how long ago", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(p.ago("2026-12-22T11:59:30Z", now), "just now");
  assert.equal(p.ago("2026-12-22T11:15:00Z", now), "45 min ago");
  assert.equal(p.ago("2026-12-22T09:00:00Z", now), "3 h ago");
  assert.equal(p.ago("2026-12-21T09:00:00Z", now), "yesterday");
  assert.equal(p.ago("2026-12-18T09:00:00Z", now), "4 days ago");
});

const ok = { direct: true, online: false, upiId: "navera@ybl", upiName: "Navera Fresh", qrPath: "/upi-qr.jpg" };
test("settings: valid", () => assert.deepEqual(p.payProblems(ok), []));
test("settings: UPI ID switch needs an ID and a name", () => {
  assert.deepEqual(p.payProblems({ ...ok, upiId: "" }), ["Add the UPI ID before switching this on."]);
  assert.deepEqual(p.payProblems({ ...ok, upiName: " " }), ["Add the name customers see before switching this on."]);
  assert.deepEqual(p.payProblems({ ...ok, direct: false, upiId: "", upiName: "" }), []);
});
test("settings: the ID must look like name@bank", () => {
  for (const bad of ["navera", "navera@", "@ybl", "nav era@ybl", "navera@ybl.com", "a@b@c"])
    assert.deepEqual(p.payProblems({ ...ok, upiId: bad }), ["The UPI ID should look like name@bank."], bad);
  for (const good of ["9000000001@ybl", "navera.fresh@okicici", "shop-1@paytm"]) assert.deepEqual(p.payProblems({ ...ok, upiId: good }), [], good);
});
test("settings: name length and QR path", () => {
  assert.deepEqual(p.payProblems({ ...ok, upiName: "x".repeat(61) }), ["Keep the name to 60 characters."]);
  assert.deepEqual(p.payProblems({ ...ok, qrPath: "upi.jpg" }), ["The QR picture path should start with / (for example /upi-qr.jpg)."]);
  assert.deepEqual(p.payProblems({ ...ok, qrPath: "" }), []);
});
test("settings: what is saved", () =>
  assert.deepEqual(p.payBody({ direct: 1, online: 0, upiId: " navera@ybl ", upiName: "Navera", qrPath: "" }), {
    pay_direct_enabled: true, pay_online_enabled: false, pay_upi_id: "navera@ybl", pay_upi_name: "Navera", pay_qr_path: null,
  }));
