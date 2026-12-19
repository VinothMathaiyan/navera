// More → Send notification (2026-12-18). A message from Navera to the
// customer app: it goes through admin_send_notification (DEV), which checks
// is_admin(), queues one `notifications` row (kind 'admin') per app customer
// — everyone, or one apartment — and says how many have the app with
// notifications on. The push itself is sent by the server.
//
// Pure: no React, no fetch. Pinned by tests/notify-rules.test.mjs.

export const TITLE_MAX = 60;
export const BODY_MAX = 300;

// The same checks the function makes, so the form can say what is wrong
// before sending. The database still decides; its message is shown as written.
export function checkNotice({ title, body }) {
  const t = String(title ?? "").trim();
  const b = String(body ?? "").trim();
  if (!t) return "Add a title.";
  if (t.length > TITLE_MAX) return `The title is ${t.length} characters; the most is ${TITLE_MAX}.`;
  if (!b) return "Add a message.";
  if (b.length > BODY_MAX) return `The message is ${b.length} characters; the most is ${BODY_MAX}.`;
  return null;
}

// The two kinds of message (2026-12-19). admin_send_notification's 4th
// argument, p_important: News / offer (false) goes only to customers who kept
// "News and offers" on; Important (true) goes to everyone.
export const TYPES = [
  { id: "offer", important: false, label: "News / offer", hint: "Only customers who kept “News and offers” on." },
  { id: "important", important: true, label: "Important", hint: "Everyone, e.g. holiday or delivery changes." },
];
export const DEFAULT_TYPE = "offer";
export const typeOf = (id) => TYPES.find((t) => t.id === id) ?? TYPES[0];

// Who the function writes to: app customers (auth_user_id set), not deleted,
// not blocked, in the apartment when one is chosen, and for News / offer only
// those with notify_offers not false (the function reads it as
// coalesce(notify_offers, true)). Read straight from customers to count them
// for "Send to N customers?".
export function recipientsPath(areaId, important = false) {
  const area = areaId ? `&delivery_area_id=eq.${areaId}` : "";
  const offers = important ? "" : "&or=(notify_offers.is.null,notify_offers.eq.true)";
  return `customers?select=id&deleted_at=is.null&auth_user_id=not.is.null&is_blocked=eq.false${area}${offers}`;
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const confirmText = (n, type) => `${type ? `${typeOf(type).label}: ` : ""}Send to ${plural(n, "customer")}?`;

// The function's answer: { queued, important, with_phone_app }.
export function sentText(r) {
  const q = Number(r?.queued) || 0;
  const p = Number(r?.with_phone_app) || 0;
  return `Sent to ${plural(q, "customer")} (${p} ${p === 1 ? "has" : "have"} the app with notifications).`;
}

// push_result is written by the sender, e.g. "sent:1" (devices reached).
export const wasPushed = (row) => /^sent\b/i.test(String(row?.push_result ?? ""));

// The last admin messages: one row per customer in the table, so a send is
// put back together by title + message + the minute it was queued.
export function groupAdminMessages(rows, limit = 20) {
  const map = new Map();
  for (const r of rows ?? []) {
    const minute = String(r?.created_at ?? "").slice(0, 16);
    const key = `${r?.title ?? ""}\u0000${r?.body ?? ""}\u0000${minute}`;
    if (!map.has(key)) map.set(key, { key, title: r?.title ?? "", body: r?.body ?? "", at: r?.created_at ?? null, queued: 0, pushed: 0 });
    const g = map.get(key);
    g.queued += 1;
    if (wasPushed(r)) g.pushed += 1;
    if (r?.created_at && (!g.at || r.created_at < g.at)) g.at = r.created_at;
  }
  return [...map.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

export const historyText = (g) => `Sent to ${plural(g.queued, "customer")} · ${g.pushed} pushed to a phone`;

// The admin messages, newest first. Each send is one row per customer, so the
// read is generous to cover 20 sends.
export const HISTORY_PATH =
  "notifications?kind=eq.admin&select=title,body,created_at,push_result&order=created_at.desc&limit=5000";
