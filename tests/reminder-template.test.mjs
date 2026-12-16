// The shared pay-later reminder (Deliver → To collect). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_REMINDER_TEMPLATE,
  fillReminder,
  fillValues,
  insertAt,
  sendQueue,
  stepText,
  templateOf,
  waLink,
} from "../app/admin/reminder-template.js";

const day = (iso) => ({ "2026-12-13": "Sat 13 Dec", "2026-12-16": "Tue 16 Dec" })[iso] ?? iso;
const pay = { dayLabel: day, upi: "6385911104-oc5b@ybl", phone: "63859 11104" };
const priya = {
  key: "9876543210",
  name: "Priya Raman",
  phone: "9876543210",
  orders: [
    { delivery_date: "2026-12-16", total: "170", items: [{ weight_grams: 200, quantity: 1 }] },
    { delivery_date: "2026-12-13", total: "160", items: [{ weight_grams: 200, quantity: 1 }] },
  ],
};

test("default message, everything present", () => {
  const msg = fillReminder(DEFAULT_REMINDER_TEMPLATE, fillValues(priya, pay));
  assert.equal(
    msg,
    [
      "Hi Priya, we delivered your fresh paneer on Sat 13 Dec, Tue 16 Dec:",
      "2 × 200 g Paneer",
      "Total: ₹330. Please pay whenever convenient.",
      "UPI ID: 6385911104-oc5b@ybl or pay to 63859 11104.",
      "Thank you! – Navera",
    ].join("\n")
  );
});

test("items: one line per pack size across orders, biggest first", () => {
  const p = { ...priya, orders: [...priya.orders, { delivery_date: "2026-12-16", total: "410", items: [{ weight_grams: 500, quantity: "1" }] }] };
  const v = fillValues(p, pay);
  assert.equal(v.items, "1 × 500 g Paneer\n2 × 200 g Paneer");
  assert.equal(v.amount, "₹740");
});

const NEVER = /undefined|null|NaN|\{(name|items|dates|amount|upi|phone)\}/;

test("missing name: the word is left out, the greeting stays", () => {
  const msg = fillReminder(DEFAULT_REMINDER_TEMPLATE, fillValues({ ...priya, name: undefined }, pay));
  assert.match(msg, /^Hi, we delivered your fresh paneer on Sat 13 Dec, Tue 16 Dec:/);
  assert.doesNotMatch(msg, NEVER);
});

test("missing amount, dates and items: those parts are left out", () => {
  const bare = { key: "x", name: "Ravi", phone: "9000000001", orders: [{ total: null, items: [] }] };
  const msg = fillReminder(DEFAULT_REMINDER_TEMPLATE, fillValues(bare, pay));
  assert.equal(
    msg,
    ["Hi Ravi", "Please pay whenever convenient.", "UPI ID: 6385911104-oc5b@ybl or pay to 63859 11104.", "Thank you! – Navera"].join("\n")
  );
  assert.doesNotMatch(msg, NEVER);
});

test("missing UPI and phone: that line goes", () => {
  const msg = fillReminder(DEFAULT_REMINDER_TEMPLATE, fillValues(priya, { dayLabel: day }));
  assert.doesNotMatch(msg, /UPI ID/);
  assert.doesNotMatch(msg, NEVER);
  assert.match(msg, /Total: ₹330\./);
});

test("nothing at all still gives a clean message", () => {
  const msg = fillReminder(DEFAULT_REMINDER_TEMPLATE, fillValues({}, {}));
  assert.doesNotMatch(msg, NEVER);
  assert.match(msg, /Thank you! – Navera$/);
});

test("garbage values never leak", () => {
  const msg = fillReminder("Hi {name}. Pay {amount}. {items}", { name: "undefined", amount: "NaN", items: null });
  assert.equal(msg, "Hi.");
});

test("a custom template, unknown braces left alone", () => {
  const msg = fillReminder("Dear {name}, {amount} due for {dates}. {note}", fillValues(priya, pay));
  assert.equal(msg, "Dear Priya, ₹330 due for Sat 13 Dec, Tue 16 Dec. {note}");
});

test("null or blank column means the default", () => {
  assert.equal(templateOf({ payment_reminder_template: null }), DEFAULT_REMINDER_TEMPLATE);
  assert.equal(templateOf({ payment_reminder_template: "  " }), DEFAULT_REMINDER_TEMPLATE);
  assert.equal(templateOf({ payment_reminder_template: "Hi {name}" }), "Hi {name}");
  assert.equal(templateOf(null), DEFAULT_REMINDER_TEMPLATE);
});

test("chips insert at the cursor", () => {
  assert.deepEqual(insertAt("Hi , thanks", 3, 3, "name"), { text: "Hi {name}, thanks", cursor: 9 });
  assert.deepEqual(insertAt("Hi X", 3, 4, "name"), { text: "Hi {name}", cursor: 9 });
});

test("send queue: ticked people with a phone; the rest named", () => {
  const a = { key: "a", name: "Priya", phone: "9876543210" };
  const b = { key: "b", name: "No Phone", phone: "" };
  const c = { key: "c", name: "Ravi Kumar", phone: "9000000001" };
  const d = { key: "d", name: "Unticked", phone: "9000000003" };
  const q = sendQueue([a, b, c, d], new Set(["d"]));
  assert.deepEqual(q.send.map((p) => p.key), ["a", "c"]);
  assert.deepEqual(q.noPhone.map((p) => p.key), ["b"]);
  assert.equal(stepText(q.send, 0), "Sent to Priya? Next: Ravi (2 of 2)");
  assert.equal(stepText(q.send, 1), "Sent to Ravi? That was the last one (2 of 2).");
});

test("wa.me link adds 91 and encodes the text", () => {
  assert.equal(waLink("98765 43210", "Hi & bye"), "https://wa.me/919876543210?text=Hi%20%26%20bye");
});

import { payShareText, UPI_ID, PAY_PHONE } from "../app/admin/upi.js";
test("Scan share text comes from upi.js and skips blanks", () => {
  assert.equal(payShareText(), `Pay NAVERA by UPI. UPI ID: ${UPI_ID}. Or pay to ${PAY_PHONE}.`);
  assert.equal(payShareText("", "63859 11104"), "Pay NAVERA by UPI. Or pay to 63859 11104.");
});
