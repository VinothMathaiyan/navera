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

// Who the function writes to: app customers (auth_user_id set), not deleted,
// not blocked, in the apartment when one is chosen. Read straight from
// customers to count them for "Send to N customers?".
export function recipientsPath(areaId) {
  const area = areaId ? `&delivery_area_id=eq.${areaId}` : "";
  return `customers?select=id&deleted_at=is.null&auth_user_id=not.is.null&is_blocked=eq.false${area}`;
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const confirmText = (n) => `Send to ${plural(n, "customer")}?`;

// The function's answer: { queued, with_phone_app }.
export function sentText(r) {
  const q = Number(r?.queued) || 0;
  const p = Number(r?.with_phone_app) || 0;
  return `Queued for ${plural(q, "customer")} (${p} ${p === 1 ? "has" : "have"} the app with notifications).`;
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
