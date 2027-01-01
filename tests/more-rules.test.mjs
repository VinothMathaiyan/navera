// The More tab's rules: plans, wallet, day requests, ratings. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import * as m from "../app/admin/more-rules.js";

const product = (grams, price, sub = null) => ({ weight_grams: grams, price: String(price), subscriber_price: sub === null ? null : String(sub) });

/* ---------------- plans */

test("plan price matches _plan_total: subscriber price when set, else price", () => {
  const items = [
    { quantity: 2, product: product(200, 170, 165) },
    { quantity: 1, product: product(500, 410) },
  ];
  assert.equal(m.planPrice(items), 2 * 165 + 410);
  assert.equal(m.planPrice([]), 0);
  assert.equal(m.planPrice([{ quantity: 1, product: product(200, 170, 0) }]), 0);
});

test("plan packs read biggest first", () => {
  assert.equal(
    m.planPacks([{ quantity: 2, product: product(200, 1) }, { quantity: 1, product: product(500, 1) }]),
    "1 × 500g, 2 × 200g"
  );
});

test("plan status text", () => {
  assert.equal(m.planStatusText({ status: "active" }), "Active");
  assert.equal(m.planStatusText({ status: "cancelled" }), "Cancelled");
  assert.equal(m.planStatusText({ status: "paused", paused_until: null }), "Paused until resumed");
  assert.equal(m.planStatusText({ status: "paused", paused_until: "2026-12-26" }), "Paused until Sat 26 Dec");
  assert.equal(
    m.planStatusText({ status: "paused", paused_from: "2026-12-12", paused_until: "2026-12-26" }),
    "Paused from Sat 12 Dec until Sat 26 Dec"
  );
});

test("upcoming skips drop the past and sort", () => {
  const skips = [{ delivery_date: "2026-12-19" }, { delivery_date: "2026-12-05" }, { delivery_date: "2026-12-12" }];
  assert.deepEqual(m.upcomingSkips(skips, "2026-12-12"), ["2026-12-12", "2026-12-19"]);
});

test("moved note only when moved_reason is set", () => {
  assert.equal(m.movedNote({ moved_reason: null }), null);
  assert.equal(
    m.movedNote({ moved_reason: "day_stopped", moved_from_weekday: 2, moved_until: "2027-01-05" }),
    "Moved from Tuesday because the day stopped, until Tue 5 Jan."
  );
  assert.equal(m.movedNote({ moved_reason: "changed_apartment" }), "Moved because they changed apartment.");
});

test("plan filters: default is active and paused; apartment by name", () => {
  const plans = [
    { status: "active", customer: { area: { name: "Airview" } } },
    { status: "paused", customer: { area: { name: "Castle" } } },
    { status: "cancelled", customer: { area: { name: "Airview" } } },
  ];
  assert.equal(m.filterPlans(plans, "live", "").length, 2);
  assert.equal(m.filterPlans(plans, "cancelled", "").length, 1);
  assert.equal(m.filterPlans(plans, "active", "Castle").length, 0);
  assert.equal(m.filterPlans(plans, "live", "Airview").length, 1);
});

/* ---------------- wallet short list */

const ord = (id, extra = {}) => ({
  id, reference: `NAV-${id}`, delivery_date: "2026-12-13", status: "delivered",
  payment_status: "pending", wallet_short: true, total: "165", customer: { name: "Asha K", phone: "9000000001" }, ...extra,
});

test("short list merges short orders and debit failures, one row per order", () => {
  const rows = m.buildShortList(
    [ord("1"), ord("2")],
    [{ order_id: "2", needed: "165", balance: "40", created_at: "2026-12-13T05:00:00Z", order: ord("2") },
     { order_id: "3", needed: "410", balance: "0", order: ord("3", { wallet_short: false, total: "410" }) }]
  );
  assert.deepEqual(rows.map((r) => [r.orderId, r.needed, r.balance]), [["1", 165, null], ["2", 165, 40], ["3", 410, 0]]);
});

test("short list leaves out paid and cancelled orders", () => {
  const rows = m.buildShortList(
    [ord("1", { payment_status: "paid" }), ord("2", { status: "cancelled" }), ord("4", { wallet_short: false })],
    [{ order_id: "3", needed: "1", balance: "0", order: ord("3", { payment_status: "paid" }) }]
  );
  assert.equal(rows.length, 0);
});

test("short message names the order, day and amount, never a token", () => {
  const [row] = m.buildShortList([ord("7")], []);
  assert.equal(
    m.shortMessage(row),
    "Hi Asha, this is Navera. Your wallet didn't have enough for order NAV-7 (Sun 13 Dec), so ₹165 is still to pay. Cash or UPI is fine. Thank you!"
  );
});

/* ---------------- search and credit */

test("customer search strips PostgREST syntax and needs two characters", () => {
  assert.equal(m.customerSearchPath(" a "), null);
  assert.equal(
    m.customerSearchPath("a,b)(or=*.x"),
    "customers?select=id,name,phone,flat,home_type,other_area_name,address_line,area:delivery_areas(name)" +
      "&or=(name.ilike.*aborx*,phone.like.*aborx*)&order=name.asc&limit=20"
  );
  assert.ok(m.customerSearchPath("9000").includes("phone.like.*9000*"));
  assert.ok(m.customerSearchPath("QA  Cust").includes("*QA%20Cust*"));
});

test("credit checks mirror admin_wallet_adjust", () => {
  assert.equal(m.checkCredit({ amount: "50", type: "welcome", note: "First order" }), null);
  assert.equal(m.checkCredit({ amount: "-20", type: "adjustment", note: "Duplicate" }), null);
  assert.equal(m.checkCredit({ amount: "-20", type: "referral", note: "nope" }), "Only an adjustment can take money out.");
  assert.equal(m.checkCredit({ amount: "0", type: "welcome", note: "zero" }), "Please enter an amount.");
  assert.equal(m.checkCredit({ amount: "", type: "welcome", note: "blank" }), "Please enter an amount.");
  assert.equal(m.checkCredit({ amount: "10", type: "welcome", note: " x " }), "Please add a short note.");
  assert.equal(m.checkCredit({ amount: "100001", type: "adjustment", note: "big" }), "That amount is too large.");
  assert.equal(m.checkCredit({ amount: "10", type: "topup", note: "nope" }), "Choose a type.");
});

/* ---------------- day requests */

test("open count and labels", () => {
  const rows = [{ handled_at: null }, { handled_at: "2026-12-11T10:00:00Z" }, {}];
  assert.equal(m.openRequestCount(rows), 2);
  assert.equal(m.REQUEST_REASON_LABEL.one_time_order_on_stopped_day, "One-time order on stopped day");
  assert.equal(m.requestArea({ area: null, customer: { area: { name: "Airview" } } }), "Airview");
  assert.equal(m.requestArea({ area: { name: "Castle" }, customer: { area: { name: "Airview" } } }), "Castle");
  assert.equal(
    m.requestMessage({ preferred_weekday: 4, customer: { name: "Ravi" } }),
    "Hi Ravi, this is Navera, about your delivery day request for Thursday."
  );
});

/* ---------------- ratings */

test("ratings: delivered only, newest first, the rest counted", () => {
  const { shown, hidden } = m.deliveredRatings([
    { id: "a", created_at: "2026-12-10T00:00:00Z", order: { status: "delivered" } },
    { id: "b", created_at: "2026-12-11T00:00:00Z", order: { status: "delivered" } },
    { id: "c", created_at: "2026-12-12T00:00:00Z", order: { status: "dispatched" } },
  ]);
  assert.deepEqual(shown.map((r) => r.id), ["b", "a"]);
  assert.equal(hidden, 1);
  assert.equal(m.stars(4), "★★★★☆");
});

test("timestamps print as the kitchen's date", () => {
  assert.equal(m.stampDate("2026-12-12T19:30:00Z", "Asia/Kolkata"), "Sun 13 Dec");
});

test("plan WhatsApp names the customer and the plan's day", () => {
  assert.equal(
    m.planMessage({ weekday: 0, customer: { name: "Ravi Kumar" } }),
    "Hi Ravi, this is Navera, about your Sunday weekly paneer."
  );
  assert.match(m.planMessage({ weekday: 5 }), /^Hi there,/);
});
