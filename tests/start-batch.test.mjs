// Start batch also stamps sourced_at (founder decision 2026-12-16), and the
// milk-to-buy figures do not change because of it. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { startBatch, undoStart } from "../app/admin/start-batch.js";
import { computeForecast } from "../app/admin/forecast.js";

// A fake PostgREST over an in-memory orders table: enough of the filter
// syntax for the two writes Start makes.
function fakeDb(rows) {
  const calls = [];
  const db = async (path, { method, body }) => {
    calls.push({ path, body });
    const q = new URLSearchParams(path.split("?")[1]);
    const match = (o) => {
      for (const [k, v] of q) {
        if (k === "select") continue;
        if (k === "id") {
          const ids = v.slice(4, -1).split(",").map((s) => s.replace(/"/g, ""));
          if (!ids.includes(o.id)) return false;
        } else if (v === "is.null") {
          if (o[k] != null) return false;
        } else if (v.startsWith("not.in.(")) {
          if (v.slice(8, -1).split(",").includes(String(o[k]))) return false;
        } else if (v.startsWith("eq.")) {
          if (String(o[k]) !== v.slice(3)) return false;
        }
      }
      return true;
    };
    assert.equal(method, "PATCH");
    const hit = rows.filter(match);
    hit.forEach((o) => Object.assign(o, body));
    return hit.map((o) => ({ id: o.id }));
  };
  return { db, calls };
}

const D = "2026-12-18";
const settings = { litres_per_kg: "8.5", lemons_per_litre: "1" };
const row = (id, status, extra = {}) => ({
  id,
  status,
  delivery_date: D,
  sourced_at: null,
  customer: { id: `c-${id}` },
  items: [{ weight_grams: 500, quantity: "1" }],
  ...extra,
});

test("Start stamps the date's unstamped confirmed and preparing orders, never later or cancelled ones", async () => {
  const earlier = "2026-12-17T10:00:00.000Z";
  const rows = [
    row("a", "confirmed"),
    row("b", "confirmed", { sourced_at: earlier }),
    row("c", "cancelled"),
    row("d", "delivered"),
    row("e", "confirmed", { delivery_date: "2026-12-19" }),
    row("f", "preparing"),
    row("g", "dispatched"),
  ];
  const { db } = fakeDb(rows);
  const at = "2026-12-17T12:30:00.000Z";
  const b = await startBatch(db, D, at);
  assert.deepEqual(b.ids.sort(), ["a", "b"]);
  assert.deepEqual(b.stamped.sort(), ["a", "f"], "confirmed (now preparing) and already-preparing orders");
  assert.equal(rows[0].status, "preparing");
  assert.equal(rows[0].sourced_at, at);
  assert.equal(rows[1].sourced_at, earlier, "an earlier stamp is kept");
  assert.equal(rows[2].sourced_at, null);
  assert.equal(rows[2].status, "cancelled");
  assert.equal(rows[3].sourced_at, null, "delivered is never stamped");
  assert.equal(rows[3].status, "delivered");
  assert.equal(rows[5].sourced_at, at);
  assert.equal(rows[5].status, "preparing");
  assert.equal(rows[6].sourced_at, null, "dispatched is never stamped");
  assert.equal(rows[6].status, "dispatched");
  assert.equal(rows[4].status, "confirmed");
  assert.equal(rows[4].sourced_at, null);

  await undoStart(db, b);
  assert.equal(rows[0].status, "confirmed");
  assert.equal(rows[0].sourced_at, null);
  assert.equal(rows[1].status, "confirmed");
  assert.equal(rows[1].sourced_at, earlier, "undo leaves an earlier stamp alone");
  assert.equal(rows[5].sourced_at, null, "undo clears the stamp it added on the preparing order");
  assert.equal(rows[5].status, "preparing", "undo does not move an order Start did not move");
});

test("milk to buy is the same with or without the sourced_at stamp", async () => {
  const plain = [row("a", "preparing"), row("b", "confirmed"), row("c", "confirmed")];
  const stamped = plain.map((o) => ({ ...o, sourced_at: "2026-12-17T12:30:00.000Z" }));
  const f1 = computeForecast(plain, settings);
  const f2 = computeForecast(stamped, settings);
  for (const k of ["milk", "lemons", "kg", "toMakeCount", "doneCount", "notStartedCount", "orderCount", "customerCount"]) {
    assert.equal(f2[k], f1[k], k);
  }
  assert.deepEqual(f2.bySize, f1.bySize);
});

test("nothing confirmed: no second write", async () => {
  const rows = [row("a", "preparing")];
  const { db, calls } = fakeDb(rows);
  const b = await startBatch(db, D);
  assert.deepEqual(b, { date: D, ids: [], stamped: [] });
  assert.equal(calls.length, 1);
});

test("an order placed between the two writes is neither moved nor stamped", async () => {
  const rows = [row("a", "confirmed")];
  const { db } = fakeDb(rows);
  const racing = async (path, opts) => {
    const r = await db(path, opts);
    if (opts.body?.status === "preparing") rows.push(row("late", "confirmed"));
    return r;
  };
  const b = await startBatch(racing, D);
  assert.deepEqual(b.ids, ["a"]);
  assert.deepEqual(b.stamped, ["a"]);
  assert.equal(rows[1].status, "confirmed");
  assert.equal(rows[1].sourced_at, null);
});

test("milk to buy before Start equals what Start removes, stamp or not", async () => {
  const rows = [row("a", "confirmed"), row("b", "preparing"), row("c", "delivered"), row("d", "cancelled")];
  const { db } = fakeDb(rows);
  const before = computeForecast(rows.map((o) => ({ ...o })), settings);
  await startBatch(db, D);
  const after = computeForecast(rows, settings);
  const unstamped = computeForecast(rows.map((o) => ({ ...o, sourced_at: null })), settings);
  for (const k of ["milk", "lemons", "kg", "toMakeCount", "doneCount", "notStartedCount", "orderCount", "customerCount"]) {
    assert.equal(after[k], unstamped[k], `${k}: the stamp itself changes nothing`);
  }
  assert.equal(before.milk > 0, true);
  assert.equal(after.milk, 0, "status change (as before this feature) is what takes the milk out");
});
