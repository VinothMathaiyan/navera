// More → Send notification. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import {
  BODY_MAX,
  checkNotice,
  confirmText,
  groupAdminMessages,
  historyText,
  recipientsPath,
  sentText,
  TITLE_MAX,
  TYPES,
  DEFAULT_TYPE,
  typeOf,
} from "../app/admin/notify-rules.js";

test("checks mirror admin_send_notification: 1–60 title, 1–300 message, after trimming", () => {
  assert.equal(TITLE_MAX, 60);
  assert.equal(BODY_MAX, 300);
  assert.equal(checkNotice({ title: "  ", body: "x" }), "Add a title.");
  assert.equal(checkNotice({ title: "Hi", body: " " }), "Add a message.");
  assert.match(checkNotice({ title: "x".repeat(61), body: "x" }), /61 characters; the most is 60/);
  assert.match(checkNotice({ title: "x", body: "x".repeat(301) }), /301 characters; the most is 300/);
  assert.equal(checkNotice({ title: "x".repeat(60), body: "x".repeat(300) }), null);
  assert.equal(checkNotice({ title: ` ${"x".repeat(60)} `, body: "ok" }), null, "spaces round it are trimmed");
});

test("recipients: app customers, not deleted, not blocked, optionally one apartment; News / offer only with offers on", () => {
  const base = "customers?select=id&deleted_at=is.null&auth_user_id=not.is.null&is_blocked=eq.false";
  const offers = "&or=(notify_offers.is.null,notify_offers.eq.true)";
  assert.equal(recipientsPath(null), base + offers, "News / offer is the default");
  assert.equal(recipientsPath("a-1", false), base + "&delivery_area_id=eq.a-1" + offers);
  assert.equal(recipientsPath(null, true), base, "Important: everyone");
  assert.equal(recipientsPath("a-1", true), base + "&delivery_area_id=eq.a-1");
});

test("type: two choices, News / offer first and by default; p_important follows it", () => {
  assert.deepEqual(TYPES.map((t) => [t.label, t.important]), [["News / offer", false], ["Important", true]]);
  assert.equal(DEFAULT_TYPE, "offer");
  assert.equal(typeOf("important").important, true);
  assert.equal(typeOf("anything else").important, false, "unknown reads as News / offer, never as Important");
});

test("wording", () => {
  assert.equal(confirmText(12), "Send to 12 customers?");
  assert.equal(confirmText(1), "Send to 1 customer?");
  assert.equal(confirmText(3, "offer"), "News / offer: Send to 3 customers?");
  assert.equal(confirmText(1, "important"), "Important: Send to 1 customer?");
  assert.equal(sentText({ queued: 12, with_phone_app: 5 }), "Sent to 12 customers (5 have the app with notifications).");
  assert.equal(sentText({ queued: 1, with_phone_app: 1 }), "Sent to 1 customer (1 has the app with notifications).");
});

test("history: one row per send (title + message + minute), newest first, at most 20, with how many were pushed", () => {
  const r = (title, body, at, push_result = null) => ({ title, body, created_at: at, push_result });
  const rows = [
    r("Holiday", "Closed Sunday", "2026-12-18T10:05:40.100Z", "sent:1"),
    r("Holiday", "Closed Sunday", "2026-12-18T10:05:40.200Z", "sent:2"),
    r("Holiday", "Closed Sunday", "2026-12-18T10:05:41.000Z", "no_device"),
    r("Holiday", "Closed Sunday", "2026-12-17T09:00:00.000Z", null), // same text, another day: another send
    r("New pack", "Ghee 200 ml", "2026-12-18T11:00:00.000Z", "sent:1"),
  ];
  const g = groupAdminMessages(rows);
  assert.deepEqual(g.map((x) => [x.title, x.queued, x.pushed]), [["New pack", 1, 1], ["Holiday", 3, 2], ["Holiday", 1, 0]]);
  assert.equal(g[1].at, "2026-12-18T10:05:40.100Z");
  assert.equal(historyText(g[1]), "Sent to 3 customers · 2 pushed to a phone");
  const many = Array.from({ length: 25 }, (_, i) => r(`T${i}`, "b", `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`));
  assert.equal(groupAdminMessages(many).length, 20);
  assert.equal(groupAdminMessages(many)[0].title, "T24");
});
