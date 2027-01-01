// Regular customers: who is listed, what is filled in, and a save that is all
// or nothing. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { buildRegulars, buildWrites, groupRegulars, packsFrom, saveRegulars } from "../app/admin/regulars-rules.js";

const products = [
  { id: "p2", weight_grams: 200, price: "165", subscriber_price: "160" },
  { id: "p5", weight_grams: 500, price: "400", subscriber_price: null },
];
const sale = (delivery_date, items, extra = {}) => ({
  delivery_date, created_at: `${delivery_date}T00:00:00Z`, status: "delivered", order_type: "sale",
  items: items.map(([product_id, quantity]) => ({ product_id, quantity })), ...extra,
});
const cust = (id, orders, extra = {}) => ({ id, name: id, phone: "9000000000", flat: "B1", area: { name: "Castle" }, orders, ...extra });
const opts = { products, date: "2027-01-03", today: "2027-01-01" };
const two = [sale("2026-12-12", [["p5", 1]]), sale("2026-12-19", [["p2", 2]])];

test("a regular has two live sales; samples and cancelled do not count", () => {
  const rows = buildRegulars([
    cust("yes", two),
    cust("one", [two[0]]),
    cust("sample", [two[0], sale("2026-12-19", [["p2", 1]], { order_type: "sample" })]),
    cust("cancelled", [two[0], sale("2026-12-19", [["p2", 1]], { status: "cancelled" })]),
  ], opts);
  assert.deepEqual(rows.map((r) => r.id), ["yes"]);
  assert.deepEqual(rows[0].packs, { p2: 2 });
  assert.equal(rows[0].lastDate, "2026-12-19");
});

test("already on the day, quiet, and a same name under another number", () => {
  const rows = buildRegulars([
    cust("a", [...two, sale("2027-01-03", [["p2", 1]], { status: "confirmed" })], { name: "Aishwarya" }),
    cust("b", two, { name: "aishwarya " }),
    cust("c", [...two, sale("2027-01-03", [["p2", 1]], { status: "cancelled" })]),
    cust("q", [sale("2026-10-01", [["p2", 1]]), sale("2026-11-01", [["p2", 1]])]),
  ], opts);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.ok(by.a.already);
  assert.equal(by.b.already, null);
  assert.equal(by.b.sameName.id, "a");
  assert.equal(by.c.already, null);
  assert.equal(by.q.quiet, true);
  assert.equal(by.b.quiet, false);
});

test("a pack no longer on sale is left out, not swapped", () => {
  assert.deepEqual(packsFrom([{ product_id: "gone", quantity: 3 }, { product_id: "p5", quantity: 1 }], products), { p5: 1 });
});

test("flats sort naturally inside a community", () => {
  const rows = buildRegulars([cust("x", two, { flat: "B10" }), cust("y", two, { flat: "B2" }), cust("z", two, { flat: "Villa" })], opts);
  assert.deepEqual(groupRegulars(rows)[0].rows.map((r) => r.id), ["y", "x", "z"]);
});

let n = 0;
const write = { products, date: "2027-01-03", deliveryCharge: 0, newId: () => `o${++n}` };
const picked = () => buildRegulars([cust("a", two), cust("s", two, { is_subscriber: true })], opts).map((row) => ({ row, packs: row.packs }));

test("prices come from products, with the subscriber price for a flagged customer", () => {
  const { orders, items } = buildWrites(picked(), write);
  assert.deepEqual(orders.map((o) => o.total), [330, 320]);
  assert.deepEqual(items.map((i) => i.order_id), orders.map((o) => o.id));
  assert.ok(orders.every((o) => o.source === "whatsapp" && o.payment_status === "pending"));
});

function fake({ there = [], failOn = [] } = {}) {
  const calls = [];
  const db = async (path, { method = "GET", body } = {}) => {
    calls.push({ method, path, body });
    if (method === "GET") return there;
    if (failOn.includes(`${method} ${path.split("?")[0]}`)) throw new Error("offline");
    return null;
  };
  return { db, calls };
}

test("saves everyone in two writes", async () => {
  const { db, calls } = fake();
  assert.deepEqual(await saveRegulars(db, picked(), write), { saved: 2 });
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path.split("?")[0]}`), ["GET orders", "POST orders", "POST order_items"]);
});

test("someone already added means nothing is written", async () => {
  const { db, calls } = fake({ there: [{ customer_id: "a" }] });
  assert.deepEqual(await saveRegulars(db, picked(), write), { clash: ["a"] });
  assert.equal(calls.length, 1);
});

for (const at of ["POST orders", "POST order_items"]) {
  test(`a failure at ${at} removes the whole batch`, async () => {
    const { db, calls } = fake({ failOn: [at] });
    await assert.rejects(saveRegulars(db, picked(), write), /Nothing was saved/);
    const del = calls.at(-1);
    assert.equal(del.method, "DELETE");
    for (const o of calls.find((c) => c.path === "orders").body) assert.ok(del.path.includes(o.id));
  });
}

test("if the clean-up fails too, it says to check", async () => {
  const { db } = fake({ failOn: ["POST order_items", "DELETE orders"] });
  await assert.rejects(saveRegulars(db, picked(), write), /Check this day's orders/);
});
