// Packs: kind, unit, add-a-pack. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import * as p from "../app/admin/products-rules.js";

const base = { name: "Fresh Paneer 1kg", kind: "paneer", size: "1000", unit: "g", price: "800", weekly: "", active: true };

test("sizes print with their own unit", () => {
  assert.equal(p.packSize({ weight_grams: 250, unit: "ml" }), "250ml");
  assert.equal(p.packSize({ weight_grams: 200, unit: "g" }), "200g");
  assert.equal(p.packSize({ weight_grams: 200 }), "200g");
});

test("a valid paneer pack, with and without a weekly price", () => {
  const a = p.newPackWrite(base, [], 4);
  assert.deepEqual(a.body, {
    name: "Fresh Paneer 1kg", kind: "paneer", unit: "g", weight_grams: 1000,
    price: 800, subscriber_price: null, is_active: true, sort_order: 5,
  });
  assert.equal(p.newPackWrite({ ...base, weekly: "780" }).body.subscriber_price, 780);
});

test("ghee never has a weekly price", () => {
  assert.equal(p.allowsWeeklyPrice("ghee"), false);
  const g = p.newPackWrite({ ...base, name: "Ghee 1L", kind: "ghee", unit: "ml", weekly: "500" });
  assert.match(g.error, /Ghee has no weekly price/);
  assert.equal(p.newPackWrite({ ...base, name: "Ghee 1L", kind: "ghee", unit: "ml" }).body.subscriber_price, null);
});

test("the existing price rules hold for a new pack", () => {
  assert.match(p.newPackWrite({ ...base, weekly: "900" }).error, /can't be higher/);
  assert.match(p.newPackWrite({ ...base, price: "-1" }).error, /₹0 or more/);
  assert.match(p.newPackWrite({ ...base, price: "" }).error, /₹0 or more/);
  assert.match(p.newPackWrite({ ...base, weekly: "700", active: false }).error, /active pack/);
});

test("name, size, kind and unit are checked", () => {
  assert.match(p.newPackWrite({ ...base, name: "  " }).error, /name/);
  assert.match(p.newPackWrite(base, [{ name: "fresh paneer 1KG" }]).error, /already on the list/);
  assert.match(p.newPackWrite({ ...base, size: "0" }).error, /whole number/);
  assert.match(p.newPackWrite({ ...base, size: "2.5" }).error, /whole number/);
  assert.match(p.newPackWrite({ ...base, kind: "butter" }).error, /paneer or ghee/);
  assert.match(p.newPackWrite({ ...base, unit: "kg" }).error, /g or ml/);
});
