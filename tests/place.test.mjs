// Individual houses beside apartments. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { ALL_APARTMENTS, ALL_HOUSES, apartmentFields, houseAddress, houseArea, houseFields, inPlace, isHouse, placeOf, sameArea, whereText } from "../app/admin/place.js";
import { addressLine, buildRound, groupOf } from "../app/admin/deliver-round.js";
import { deliveryGroups } from "../app/admin/start-delivery.js";
import { buildRegulars, groupRegulars } from "../app/admin/regulars-rules.js";
import { buildCustomerModel, DEFAULT_FILTERS, matchesFilters } from "../app/admin/customers-stats.js";

const house = (name, area, address = null) => ({
  id: name, name, phone: name, flat: null, home_type: "house",
  other_area_name: area, address_line: address, area: { name: "Other" },
});
const flat = (name, area, f) => ({ id: name, name, phone: name, flat: f, area: { name: area } });
const DAY = "2027-01-03";
const order = (customer, over = {}) => ({
  id: `o-${customer.name}`, reference: `NAV-${customer.name}`, customer, delivery_date: DAY,
  status: "confirmed", order_type: "sale", payment_status: "pending", total: 100, items: [], ...over,
});
const A = house("A", "Nungambakkam", "24, 2nd Street");
const B = house("B", " nungambakkam ");
const C = flat("C", "Airview", "B-302");
const D = flat("D", "Other", "Herbby");
const E = house("E", "Tambaram", "5, Lake Road");

test("a house is named by its area, an apartment by its community", () => {
  assert.equal(placeOf(A), "Houses · Nungambakkam");
  assert.equal(placeOf(B), placeOf(A)); // small letters and spaces do not split the group
  assert.equal(placeOf(C), "Airview");
  assert.equal(placeOf(D), "Other");
  assert.equal(placeOf(null), "");
  assert.equal(whereText(A), "Houses · Nungambakkam · 24, 2nd Street");
  // left on a listed apartment, the old mark means nothing
  assert.equal(placeOf({ ...A, area: { name: "Airview" } }), "Airview");
});

test("the round: apartments, then houses by area with no blocks, then Other", () => {
  const round = buildRound([D, E, B, A, C].map((c) => order(c)), DAY);
  assert.deepEqual(round.communities.map((c) => [c.name, c.total, c.noBlocks]), [
    ["Airview", 1, false],
    ["Houses · Nungambakkam", 2, true],
    ["Houses · Tambaram", 1, true],
    ["Other", 1, true],
  ]);
  assert.equal(round.communities[1].blocks.length, 1);
  assert.deepEqual(deliveryGroups([D, E, B, A, C].map((c) => order(c)), DAY).map((g) => g.name),
    round.communities.map((c) => c.name));
});

test("an old order's copied address does not pull a house back into Other", () => {
  const o = order(A, { delivery_address: "24, 2nd street, Jayalakshmipuram" });
  assert.equal(groupOf(o), "Houses · Nungambakkam");
  assert.equal(addressLine(o), "24, 2nd Street");
  assert.equal(addressLine(order(B)), "Address on WhatsApp");
  assert.equal(groupOf(order(C, { delivery_address: "x" })), "Other"); // as before
});

test("the pickers count apartments and houses apart; Other is neither", () => {
  const places = [A, B, C, D, E].map(placeOf);
  const n = (choice) => places.filter((p) => inPlace(p, choice)).length;
  assert.deepEqual([n(""), n(ALL_HOUSES), n(ALL_APARTMENTS), n("Houses · Nungambakkam"), n("Other")], [5, 3, 1, 2, 1]);
});

test("Customers: houses filter by area and show the saved address", () => {
  const { rows } = buildCustomerModel([A, B, C].map((c) => order(c, { delivery_area_id: "x" })), { areaNames: { x: "Other" }, today: DAY });
  const a = rows.find((r) => r.name === "A");
  assert.equal(a.community, "Houses · Nungambakkam");
  assert.equal(a.address, "24, 2nd Street");
  assert.equal(rows.filter((r) => matchesFilters(r, { ...DEFAULT_FILTERS, community: ALL_HOUSES })).length, 2);
});

test("Regular customers lists houses under their area", () => {
  const orders = ["2026-12-01", "2026-12-20"].map((d) => order(A, { delivery_date: d, created_at: d }));
  const rows = buildRegulars([{ ...A, orders }], { products: [], date: DAY, today: DAY });
  assert.deepEqual(groupRegulars(rows).map((g) => [g.name, g.rows[0].flat]), [["Houses · Nungambakkam", "24, 2nd Street"]]);
});

test("saving: a house has no flat, a listed apartment no house address", () => {
  assert.deepEqual(houseFields({ otherAreaId: "o", area: " T  Nagar ", address: " " }), {
    delivery_area_id: "o", home_type: "house", other_area_name: "T Nagar", address_line: null, flat: null,
  });
  assert.deepEqual(apartmentFields({ areaId: "a", flat: " B2 ", onOther: false }), {
    delivery_area_id: "a", home_type: null, flat: "B2", other_area_name: null, address_line: null,
  });
  assert.deepEqual(apartmentFields({ areaId: "o", flat: "B2", onOther: true }), { delivery_area_id: "o", home_type: null, flat: "B2" });
  assert.equal(sameArea("nungambakkam ", ["Nungambakkam"]), "Nungambakkam");
  assert.equal(sameArea("MRC Nagar", []), "MRC Nagar");
});

test("a door number the customer typed in the app's own flat box shows in the address", () => {
  assert.equal(houseAddress({ ...house("X", "Kolapakkam", "3rd Street"), flat: " 12 " }), "12, 3rd Street");
  assert.equal(houseAddress({ ...house("X", "Kolapakkam", "12, 3rd Street"), flat: "12" }), "12, 3rd Street");
  assert.equal(houseAddress({ ...house("X", "Kolapakkam", "124 Main Road"), flat: "12" }), "12, 124 Main Road");
  assert.equal(houseAddress({ ...house("X", "Kolapakkam"), flat: "12" }), "12");
  assert.equal(houseAddress(flat("Y", "Airview", "B2")), "");
});

test("Villupuram is a community of houses: grouped and filtered with them, address from flat", () => {
  const v = flat("V", "Villupuram", "Jewellery Shop");
  assert.equal(isHouse(v), true);
  assert.equal(whereText(v), "Houses · Villupuram · Jewellery Shop");
  assert.equal(houseArea(v), "Villupuram");
  assert.equal(inPlace(placeOf(v), ALL_HOUSES), true);
  assert.equal(inPlace(placeOf(v), ALL_APARTMENTS), false);
  assert.equal(groupOf(order(v)), "Houses · Villupuram");
  assert.equal(addressLine(order(v)), "Jewellery Shop");
  const names = buildRound([order(v), order(B), order(flat("F", "Airview", "B2"))], DAY).communities.map((c) => c.name);
  assert.equal(names[0], "Airview");
  assert.ok(names.includes("Houses · Villupuram"));
  const { rows } = buildCustomerModel([order(v, { delivery_area_id: "v" })], { areaNames: { v: "Villupuram" }, today: DAY });
  assert.equal(rows[0].community, "Houses · Villupuram");
});

test("saving a house in Villupuram keeps it on that community, either spelling", () => {
  const areas = [{ id: "o", name: "Other" }, { id: "v", name: "Villupuram" }];
  const own = { delivery_area_id: "v", home_type: null, other_area_name: null, address_line: null, flat: "9 Advocate Street" };
  for (const area of ["Villupuram", " viluppuram "]) assert.deepEqual(houseFields({ otherAreaId: "o", area, address: "9 Advocate Street", areas }), own);
  assert.equal(houseFields({ otherAreaId: "o", area: "Tambaram", address: "", areas }).delivery_area_id, "o");
});

test("Communities counts houses apart from apartments", async () => {
  const { areaTally, housesLine } = await import("../app/admin/place.js");
  const other = { delivery_area_id: 9, area: { name: "Other" } };
  const t = areaTally([
    { ...other, home_type: "house", other_area_name: "Kolapakkam" },
    { ...other, home_type: "house", other_area_name: "kolapakkam" },
    { ...other, home_type: "house", other_area_name: "Tambaram" },
    { ...other, home_type: null },
    { delivery_area_id: 8, area: { name: "Villupuram" }, home_type: null },
    { delivery_area_id: 1, area: { name: "Airview" }, home_type: null },
  ]);
  assert.equal(housesLine(t[9], true), "3 houses: Kolapakkam 2, Tambaram 1 · 1 not sorted yet");
  assert.equal(housesLine(t[8], false), "1 house");
  assert.equal(t[1].apartments, 1);
});
