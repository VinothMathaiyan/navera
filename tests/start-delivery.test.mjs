// Start delivery: one action for the round, per apartment, with Undo.
// Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import {
  confirmText,
  defaultTicks,
  deliveryGroups,
  groupStatus,
  startDelivery,
  startPlan,
  timeText,
  undoStartDelivery,
} from "../app/admin/start-delivery.js";
import { buildRound } from "../app/admin/deliver-round.js";

const D = "2026-12-18";
const o = (id, area, status, extra = {}) => ({
  id,
  status,
  delivery_date: D,
  dispatched_at: null,
  delivery_address: null,
  customer: { name: id, flat: "A1", area: { name: area } },
  ...extra,
});

// A fake PostgREST over an in-memory orders table: id=in.(…), status=in.(…),
// status=eq.…, select. GET returns the matching rows; PATCH writes the body.
function fakeDb(rows) {
  const calls = [];
  const db = async (path, opts = {}) => {
    const method = opts.method ?? "GET";
    calls.push({ method, path, body: opts.body });
    const q = new URLSearchParams(path.split("?")[1]);
    const list = (v) => v.slice(4, -1).split(",").map((s) => s.replace(/"/g, ""));
    const hit = rows.filter((r) => {
      for (const [k, v] of q) {
        if (k === "select") continue;
        if (v.startsWith("in.(")) { if (!list(v).includes(String(r[k]))) return false; }
        else if (v.startsWith("eq.")) { if (String(r[k]) !== v.slice(3)) return false; }
        else throw new Error("filter not faked: " + k + "=" + v);
      }
      return true;
    });
    if (method === "PATCH") hit.forEach((r) => Object.assign(r, opts.body));
    return hit.map((r) => ({ id: r.id, status: r.status, dispatched_at: r.dispatched_at }));
  };
  return { db, calls };
}

const rows = () => [
  o("a1", "Irene", "confirmed"),
  o("a2", "Irene", "preparing"),
  o("a3", "Irene", "delivered", { dispatched_at: "2026-12-18T12:00:00.000Z" }),
  o("b1", "Airview", "dispatched", { dispatched_at: "2026-12-18T13:12:00.000Z" }),
  o("b2", "Airview", "confirmed"), // added after Airview was started
  o("c1", "Woodside", "dispatched", { dispatched_at: "2026-12-18T13:00:00.000Z" }),
  o("x1", "Other", "confirmed", { delivery_address: "12 Lake Rd" }),
  o("x2", "Irene", "confirmed", { delivery_address: "Gate 2, house 4" }), // typed address → Other
  o("z1", "Irene", "cancelled"),
  o("t1", "Irene", "confirmed", { delivery_date: "2026-12-19" }),
];

test("groups follow the round: apartments by name, Other last, cancelled and other dates left out", () => {
  const g = deliveryGroups(rows(), D);
  assert.deepEqual(g.map((x) => x.name), ["Airview", "Irene", "Woodside", "Other"]);
  const round = buildRound(rows(), D);
  assert.deepEqual(g.map((x) => x.name), round.communities.map((c) => c.name), "same groups as the round");
  const by = Object.fromEntries(g.map((x) => [x.name, x]));
  assert.deepEqual(by.Irene.startable, ["a1", "a2"]);
  assert.deepEqual(by.Other.startable, ["x1", "x2"]);
  assert.deepEqual(by.Airview.startable, ["b2"]);
  assert.equal(by.Airview.onTheWay, 1);
  assert.equal(by.Airview.startedAt, "2026-12-18T13:12:00.000Z");
  assert.deepEqual(by.Woodside.startable, []);
});

test("ticked by default: everything with something to start; already-started apartments only for new orders", () => {
  const g = deliveryGroups(rows(), D);
  assert.deepEqual([...defaultTicks(g)].sort(), ["Airview", "Irene", "Other"]);
  const plan = startPlan(g, defaultTicks(g));
  assert.deepEqual(plan.ids.sort(), ["a1", "a2", "b2", "x1", "x2"]);
  assert.equal(plan.places, 3);
  assert.equal(confirmText(plan), "Start delivery for 5 orders in 3 apartments?");
  assert.equal(confirmText(startPlan(g, new Set(["Airview"]))), "Start delivery for 1 order in 1 apartment?");
  // a ticked apartment with nothing to start adds nothing
  assert.equal(startPlan(g, new Set(["Woodside"])).places, 0);
});

test("status line: On the way ✓ with the time, and new orders after a start", () => {
  const g = Object.fromEntries(deliveryGroups(rows(), D).map((x) => [x.name, x]));
  assert.equal(timeText("2026-12-18T13:12:00.000Z", "Asia/Kolkata"), "6:42 pm");
  assert.equal(groupStatus(g.Woodside, "Asia/Kolkata"), "On the way ✓ 6:30 pm");
  assert.equal(groupStatus(g.Airview, "Asia/Kolkata"), "On the way ✓ 6:42 pm · 1 new order to start");
  assert.equal(groupStatus(g.Irene, "Asia/Kolkata"), "On the way ✓ 5:30 pm · 2 new orders to start", "a delivered order carries the start time");
  const fresh = deliveryGroups([o("n1", "Castle", "confirmed"), o("n2", "Castle", "confirmed")], D)[0];
  assert.equal(groupStatus(fresh, "Asia/Kolkata"), "2 orders");
  const done = deliveryGroups([o("d1", "Castle", "delivered")], D)[0];
  assert.equal(groupStatus(done, "Asia/Kolkata"), "All delivered");
});

test("one update moves the chosen confirmed/preparing orders to dispatched and stamps dispatched_at", async () => {
  const table = rows();
  const { db, calls } = fakeDb(table);
  const at = "2026-12-18T13:30:00.000Z";
  // b1 is already dispatched and z1 cancelled: passing them changes nothing for them
  const r = await startDelivery(db, ["a1", "a2", "b1", "z1"], at);
  const patches = calls.filter((c) => c.method === "PATCH");
  assert.equal(patches.length, 1, "exactly one write");
  assert.deepEqual(patches[0].body, { status: "dispatched", dispatched_at: at });
  assert.match(patches[0].path, /status=in\.\(confirmed,preparing\)/);
  assert.deepEqual(r.moved.map((m) => [m.id, m.status]), [["a1", "confirmed"], ["a2", "preparing"]]);
  const by = Object.fromEntries(table.map((x) => [x.id, x]));
  assert.equal(by.a1.status, "dispatched");
  assert.equal(by.a2.dispatched_at, at);
  assert.equal(by.b1.dispatched_at, "2026-12-18T13:12:00.000Z", "an earlier start is not re-stamped");
  assert.equal(by.z1.status, "cancelled");
});

test("Undo puts each order back to its own status, but leaves one already delivered", async () => {
  const table = rows();
  const { db } = fakeDb(table);
  const r = await startDelivery(db, ["a1", "a2", "x1"], "2026-12-18T13:30:00.000Z");
  const by = Object.fromEntries(table.map((x) => [x.id, x]));
  by.x1.status = "delivered"; // handed over within the 10 seconds
  const n = await undoStartDelivery(db, r.moved);
  assert.equal(n, 2);
  assert.equal(by.a1.status, "confirmed");
  assert.equal(by.a2.status, "preparing");
  assert.equal(by.a1.dispatched_at, null);
  assert.equal(by.x1.status, "delivered");
});

test("nothing chosen, or nothing left to start: no write", async () => {
  const { db, calls } = fakeDb(rows());
  assert.deepEqual((await startDelivery(db, [])).moved, []);
  assert.deepEqual((await startDelivery(db, ["b1", "a3"])).moved, []);
  assert.equal(calls.filter((c) => c.method === "PATCH").length, 0);
});
