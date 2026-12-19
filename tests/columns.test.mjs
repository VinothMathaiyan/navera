// All Orders column chooser. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import {
  COLUMN_KEYS,
  PHONE_COLUMNS,
  columnsKey,
  defaultColumns,
  loadColumns,
  normaliseColumns,
  saveColumns,
  toggleColumn,
} from "../app/admin/columns.js";
import { SORT_COLUMNS } from "../app/admin/orders-sort.js";

function memory() {
  const m = new Map();
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test("column keys match the sortable columns, in order", () => {
  assert.deepEqual(COLUMN_KEYS, SORT_COLUMNS.map((c) => c.key));
});

test("defaults: phone gets six columns, wider screens get all", () => {
  assert.deepEqual(defaultColumns(375), PHONE_COLUMNS);
  assert.deepEqual(defaultColumns(767), PHONE_COLUMNS);
  assert.deepEqual(defaultColumns(768), COLUMN_KEYS);
  assert.deepEqual(defaultColumns(1280), COLUMN_KEYS);
  assert.deepEqual(defaultColumns(undefined), COLUMN_KEYS);
});

test("Order can never be hidden", () => {
  assert.deepEqual(toggleColumn(["reference", "status"], "reference"), ["reference", "status"]);
  assert.deepEqual(normaliseColumns(["status"]), ["reference", "status"]);
  assert.deepEqual(normaliseColumns(null), ["reference"]);
});

test("toggle keeps table order and drops unknown keys", () => {
  assert.deepEqual(toggleColumn(["reference", "total"], "placed"), ["reference", "placed", "total"]);
  assert.deepEqual(toggleColumn(["reference", "placed"], "placed"), ["reference"]);
  assert.deepEqual(normaliseColumns(["total", "bogus", "reference"]), ["reference", "total"]);
});

test("each admin has their own key", () => {
  assert.notEqual(columnsKey("a@x.in"), columnsKey("b@x.in"));
  assert.equal(columnsKey("A@X.in "), columnsKey("a@x.in"));
});

test("save and load per admin; default is not stored", () => {
  const s = memory();
  const mine = COLUMN_KEYS.filter((k) => k !== "placed" && k !== "source");
  saveColumns(s, "a@x.in", mine, 1280);
  assert.deepEqual(loadColumns(s, "a@x.in", 1280), mine);
  assert.deepEqual(loadColumns(s, "b@x.in", 1280), COLUMN_KEYS);
  assert.deepEqual(loadColumns(s, "b@x.in", 375), PHONE_COLUMNS);
  saveColumns(s, "a@x.in", COLUMN_KEYS, 1280); // back to default = forget
  assert.equal(s.m.size, 0);
});

test("broken or throwing storage falls back to the default", () => {
  const s = memory();
  s.setItem(columnsKey("a@x.in"), "{not json");
  assert.deepEqual(loadColumns(s, "a@x.in", 375), PHONE_COLUMNS);
  const bad = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } };
  assert.deepEqual(loadColumns(bad, "a@x.in", 1280), COLUMN_KEYS);
  assert.doesNotThrow(() => saveColumns(bad, "a@x.in", ["reference"], 1280));
});
