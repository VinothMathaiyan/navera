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

test("Start moves confirmed to preparing and stamps sourced_at on those only", async () => {
  const earlier = "2026-12-17T10:00:00.000Z";
  const rows = [
    row("a", "confirmed"),
    row("b", "confirmed", { sourced_at: earlier }),
    row("c", "cancelled"),
    row("d", "delivered"),
    row("e", "confirmed", { delivery_date: "2026-12-19" }),
  ];
  const { db } = fakeDb(rows);
  const at = "2026-12-17T12:30:00.000Z";
  const b = await startBatch(db, D, at);
  assert.deepEqual(b.ids.sort(), ["a", "b"]);
  assert.deepEqual(b.stamped, ["a"]);
  assert.equal(rows[0].status, "preparing");
  assert.equal(rows[0].sourced_at, at);
  assert.equal(rows[1].sourced_at, earlier, "an earlier stamp is kept");
  assert.equal(rows[2].sourced_at, null);
  assert.equal(rows[2].status, "cancelled");
  assert.equal(rows[4].status, "confirmed");
  assert.equal(rows[4].sourced_at, null);

  await undoStart(db, b);
  assert.equal(rows[0].status, "confirmed");
  assert.equal(rows[0].sourced_at, null);
  assert.equal(rows[1].status, "confirmed");
  assert.equal(rows[1].sourced_at, earlier, "undo leaves an earlier stamp alone");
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
