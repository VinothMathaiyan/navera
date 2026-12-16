// The pay-later reminder on Deliver & Remind → Payment reminders (2026-12-17,
// founder request; was "Deliver → To collect").
// One message for the whole team, stored in settings.payment_reminder_template
// (null = DEFAULT_REMINDER_TEMPLATE), with fill-ins replaced per person.
// Pure: no React, no fetch, no clock.
//
// The rule that matters most: a customer must never receive "undefined",
// "₹NaN" or a raw "{name}". When a fill-in has nothing to say, that part of
// the message is left out:
//   - {name} missing  → the word is removed ("Hi {name}," → "Hi,");
//   - any other one   → the clause holding it is removed (clauses end at
//     , . ! ? : ;), plus a "label:" clause right before it ("Total: {amount}."
//     goes as a whole), and a line left empty is dropped.

export const DEFAULT_REMINDER_TEMPLATE = [
  "Hi {name}, we delivered your fresh paneer on {dates}:",
  "{items}",
  "Total: {amount}. Please pay whenever convenient.",
  "UPI ID: {upi} or pay to {phone}.",
  "Thank you! – Navera",
].join("\n");

export const REMINDER_MAX = 1000; // the settings column's check constraint

// The chips under the box, in the order they read in a message.
export const FILL_INS = [
  { key: "name", label: "First name" },
  { key: "items", label: "Items" },
  { key: "dates", label: "Dates" },
  { key: "amount", label: "Amount" },
  { key: "upi", label: "UPI ID" },
  { key: "phone", label: "Pay-to phone" },
];

export const templateOf = (settings) => {
  const t = settings?.payment_reminder_template;
  return typeof t === "string" && t.trim() ? t : DEFAULT_REMINDER_TEMPLATE;
};

const clean = (v) => {
  const s = v === null || v === undefined ? "" : String(v).trim();
  return s === "undefined" || s === "null" || s === "NaN" || s === "—" ? "" : s;
};

const firstName = (name) => clean(name).split(/\s+/)[0] ?? "";

// "1 × 200 g Paneer", one line per pack size across all the person's unpaid
// orders, biggest first.
export function itemsText(orders) {
  const bySize = new Map();
  for (const o of orders ?? []) {
    for (const it of o?.items ?? []) {
      const g = Number(it?.weight_grams);
      const q = Number(it?.quantity);
      if (!(g > 0) || !(q > 0)) continue;
      bySize.set(g, (bySize.get(g) ?? 0) + q);
    }
  }
  return [...bySize.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([g, q]) => `${q} × ${g} g Paneer`)
    .join("\n");
}

// "Sat 13 Dec, Tue 16 Dec" — each date once, oldest first.
export function datesText(orders, dayLabel) {
  const ds = [...new Set((orders ?? []).map((o) => o?.delivery_date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "")))].sort();
  return ds.map((d) => clean(dayLabel ? dayLabel(d) : d)).filter(Boolean).join(", ");
}

export function amountText(orders) {
  const total = (orders ?? []).reduce((s, o) => {
    const n = Number(o?.total);
    return Number.isFinite(n) ? s + n : s;
  }, 0);
  return total > 0 ? `₹${total.toLocaleString("en-IN")}` : "";
}

// Everything one person's message needs. `person` is a buildCollect row.
export function fillValues(person, { dayLabel, upi, phone } = {}) {
  const orders = person?.orders ?? [];
  return {
    name: firstName(person?.name),
    items: itemsText(orders),
    dates: datesText(orders, dayLabel),
    amount: amountText(orders),
    upi: clean(upi),
    phone: clean(phone),
  };
}

const TOKEN = /\{(name|items|dates|amount|upi|phone)\}/g;
const HAS_TOKEN = /\{(name|items|dates|amount|upi|phone)\}/;
const CLAUSE = /[^,.!?:;]*(?:[,.!?:;]+|$)/g;

function fillLine(line, v) {
  const tokens = [...line.matchAll(TOKEN)].map((m) => m[1]);
  // Nothing missing on this line: a plain replace (multi-line {items} too).
  if (tokens.every((k) => v[k])) return line.replace(TOKEN, (_, k) => v[k]);

  const parts = line.match(CLAUSE).filter((p) => p !== "");
  const keep = parts.map((p) => {
    const missing = [...p.matchAll(TOKEN)].some((m) => m[1] !== "name" && !v[m[1]]);
    return !missing;
  });
  // A "Label:" clause with nothing of its own goes with the clause it labels.
  for (let i = 0; i < parts.length - 1; i++) {
    if (!keep[i + 1] && /:\s*$/.test(parts[i]) && !HAS_TOKEN.test(parts[i])) keep[i] = false;
  }
  const cutEnd = !keep[keep.length - 1];
  let out = parts
    .filter((_, i) => keep[i])
    .join("")
    .replace(TOKEN, (_, k) => v[k] ?? "");
  out = out
    .replace(/[ \t]+([,.!?:;])/g, "$1") // "Hi ," → "Hi,"
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[\s,.;:]+/, "")
    .trim();
  if (cutEnd) out = out.replace(/[,:;]\s*$/, "").trim(); // a clause was cut off after it
  return out;
}

// The finished message for one person.
export function fillReminder(template, values) {
  const v = Object.fromEntries(Object.entries(values ?? {}).map(([k, x]) => [k, clean(x)]));
  const src = typeof template === "string" && template.trim() ? template : DEFAULT_REMINDER_TEMPLATE;
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (const line of lines) {
    if (line.trim() === "") {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    const filled = fillLine(line, v);
    if (filled.trim() !== "") out.push(filled);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

// Insert a fill-in at the cursor of a textarea's value.
export function insertAt(text, start, end, key) {
  const s = text ?? "";
  const a = Math.max(0, Math.min(start ?? s.length, s.length));
  const b = Math.max(a, Math.min(end ?? a, s.length));
  const token = `{${key}}`;
  return { text: s.slice(0, a) + token + s.slice(b), cursor: a + token.length };
}

/* ------------------------------------------------ "Send to selected" */

// Who the batch goes to, in list order: ticked people with a phone number.
// Those without one are returned separately so the screen can say so.
const hasPhone = (p) => String(p?.phone ?? "").replace(/\D/g, "").length >= 10;
export function sendQueue(people, unticked = new Set()) {
  const picked = (people ?? []).filter((p) => !unticked.has(p.key));
  return { send: picked.filter(hasPhone), noPhone: picked.filter((p) => !hasPhone(p)) };
}

// wa.me wants the number with the country code and digits only.
export function waLink(phone, text) {
  const d = String(phone ?? "").replace(/\D/g, "");
  const n = d.length === 10 ? `91${d}` : d;
  return `https://wa.me/${n}?text=${encodeURIComponent(text ?? "")}`;
}

// The bar after coming back from WhatsApp: "Sent to Priya? Next: Ravi (2 of 7)".
export function stepText(queue, index) {
  const sent = queue[index];
  const next = queue[index + 1];
  const who = (p) => firstName(p?.name) || "this person";
  if (!sent) return "";
  return next
    ? `Sent to ${who(sent)}? Next: ${who(next)} (${index + 2} of ${queue.length})`
    : `Sent to ${who(sent)}? That was the last one (${queue.length} of ${queue.length}).`;
}
