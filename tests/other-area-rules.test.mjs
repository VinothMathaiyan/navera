// Customers on "Other" → a real apartment. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import {
  flatArg,
  isOtherName,
  moveConfirmText,
  movedManyText,
  movedText,
  moveManyConfirmText,
  moveTargets,
  NO_MATCH,
  searchWord,
  typedText,
} from "../app/admin/other-area-rules.js";

test("Other is the apartment named other, as _is_other_area reads it", () => {
  assert.equal(isOtherName("Other"), true);
  assert.equal(isOtherName("OTHER"), true);
  assert.equal(isOtherName("Other Towers"), false);
  assert.equal(isOtherName(null), false);
});

test("move targets: active apartments, never Other, by name", () => {
  const areas = [
    { id: 3, name: "Zen Park", is_active: true },
    { id: 1, name: "Other", is_active: true },
    { id: 2, name: "Abhinav Garden", is_active: true },
    { id: 4, name: "Closed Court", is_active: false },
  ];
  assert.deepEqual(moveTargets(areas).map((a) => a.name), ["Abhinav Garden", "Zen Park"]);
  assert.deepEqual(moveTargets(null), []);
});

test("what they typed: the apartment name, else the address line", () => {
  assert.equal(typedText({ other_area_name: " Abhinav garden ", address_line: "x" }), "Abhinav garden");
  assert.equal(typedText({ other_area_name: "  ", address_line: "12 Main St" }), "12 Main St");
  assert.equal(typedText({}), "");
});

test("search word: the first word of the new apartment's name, no punctuation", () => {
  assert.equal(searchWord("Abhinav Garden"), "Abhinav");
  assert.equal(searchWord("  Abhinav Garden (TEST)"), "Abhinav");
  assert.equal(searchWord("(Casagrand) Irene"), "Casagrand");
  assert.equal(searchWord("Sri-Sai Homes"), "Sri-Sai");
  assert.equal(searchWord("—"), "");
});

test("wording", () => {
  assert.equal(moveConfirmText("Anu", "Abhinav Garden"), "Move Anu to Abhinav Garden? Their upcoming orders will move too.");
  assert.equal(moveManyConfirmText(2, "Abhinav Garden"), "Move 2 customers to Abhinav Garden? Their upcoming orders will move too.");
  assert.equal(moveManyConfirmText(1, "X"), "Move 1 customer to X? Their upcoming orders will move too.");
  assert.equal(movedText({ ok: true, orders_moved: 3 }), "Moved. 3 upcoming orders updated.");
  assert.equal(movedText({ ok: true, orders_moved: 1 }), "Moved. 1 upcoming order updated.");
  assert.equal(movedText({ ok: true, orders_moved: 0 }), "Moved. 0 upcoming orders updated.");
  assert.equal(movedManyText(2, 1), "Moved 2 customers. 1 upcoming order updated.");
  assert.equal(NO_MATCH, "No customers on Other match this name.");
});

test("flat: blank keeps the current one (null), otherwise trimmed", () => {
  assert.equal(flatArg("  "), null);
  assert.equal(flatArg(undefined), null);
  assert.equal(flatArg(" B-204 "), "B-204");
});
