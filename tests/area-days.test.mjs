// Delivery days per apartment. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import * as d from "../app/admin/area-days.js";

const global = [0, 1, 2, 3, 6];

test("null follows the global days; an array is the apartment's own", () => {
  assert.equal(d.hasOwnDays({ delivery_days: null }), false);
  assert.equal(d.hasOwnDays({ delivery_days: [4] }), true);
  assert.deepEqual(d.effectiveDays({ delivery_days: null }, global), global);
  assert.deepEqual(d.effectiveDays({ delivery_days: [6, 4, 4] }, global), [4, 6]);
});

test("saving: global writes null, own days need at least one, never []", () => {
  assert.deepEqual(d.areaDaysWrite("global", []), { ok: true, value: null });
  assert.deepEqual(d.areaDaysWrite("own", [6, 2]), { ok: true, value: [2, 6] });
  const refused = d.areaDaysWrite("own", []);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /at least one day/);
  assert.equal(d.areaDaysWrite("own", [9, -1]).ok, false);
});

test("removed days and the plain-words note", () => {
  assert.deepEqual(d.removedDays(global, [0, 6]), [1, 2, 3]);
  assert.deepEqual(d.removedDays([4], global), [4]);
  assert.deepEqual(d.removedDays([0], [0, 1]), []);
  assert.equal(d.removalNote("Airview", []), null);
  const note = d.removalNote("Airview", [2]);
  assert.match(note, /Airview will no longer get deliveries on Tuesday/);
  assert.match(note, /Weekly plans on that day move to another day automatically/);
  assert.match(note, /Day requests/);
});

test("the admin's date lists walk global days plus active apartments' own days", () => {
  const areas = [
    { is_active: true, delivery_days: null },
    { is_active: true, delivery_days: [4] },
    { is_active: false, delivery_days: [5] },
  ];
  assert.deepEqual(d.allDeliveryDays(global, areas), [0, 1, 2, 3, 4, 6]);
  assert.deepEqual(d.allDeliveryDays(global, []), global);
});

test("day lists read Sun-first", () => {
  assert.equal(d.dayList([6, 0, 2]), "Sun, Tue, Sat");
  assert.equal(d.dayList([]), "none");
});
