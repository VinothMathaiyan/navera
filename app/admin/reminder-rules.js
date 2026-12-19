// Reminders (2026-12-13, founder request): nudges the team sets for itself on
// the round — "not home, try again at 8", "left with B-block security, ask
// them to collect", "pay later, follow up tomorrow". Pure: no clock of its own
// ("now" is passed in) and no database, so it can be tested directly.
//
// A reminder belongs to an order. Its WhatsApp button is a plain wa.me link the
// person still has to send, exactly like every other message in the admin.

import { amountOf, packText } from "./deliver-round";
import { paymentSentence } from "./order-rules";

export const REMINDER_KINDS = [
  { key: "retry", label: "Not home – try again", short: "Try again" },
  { key: "collect", label: "Left for collection", short: "Collect" },
  { key: "payment", label: "Pay later – follow up", short: "Payment" },
  { key: "other", label: "Other", short: "Reminder" },
];
export const kindLabel = (k) => REMINDER_KINDS.find((x) => x.key === k)?.short ?? "Reminder";

// Offset of a time zone at a moment, in minutes ("Asia/Kolkata" → 330).
export function tzOffsetMinutes(tz, at = new Date()) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value; // "GMT+05:30"
    const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name ?? "");
    if (!m) return 0;
    return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  } catch {
    return 0;
  }
}

// A wall-clock time in the business's zone → a real instant (Date).
export function zonedDate(dateISO, hh, mm, tz) {
  const [y, mo, d] = dateISO.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  return new Date(guess - tzOffsetMinutes(tz, new Date(guess)) * 60000);
}

// The value a <input type="datetime-local"> shows for an instant, in the zone.
export function toLocalInput(date, tz) {
  const shifted = new Date(date.getTime() + tzOffsetMinutes(tz, date) * 60000);
  return shifted.toISOString().slice(0, 16);
}
export function fromLocalInput(value, tz) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value ?? "");
  return m ? zonedDate(m[1], Number(m[2]), Number(m[3]), tz) : null;
}

// Quick picks offered on the form, only those still in the future.
export function quickTimes(now, todayISO, tomorrowISO, tz) {
  const out = [
    { key: "30m", label: "In 30 min", at: new Date(now.getTime() + 30 * 60000) },
    { key: "1h", label: "In 1 hour", at: new Date(now.getTime() + 60 * 60000) },
  ];
  for (const h of [19, 20, 21]) {
    const at = zonedDate(todayISO, h, 0, tz);
    if (at.getTime() > now.getTime() + 5 * 60000) out.push({ key: `t${h}`, label: `Today ${h - 12} PM`, at });
  }
  out.push({ key: "tm9", label: "Tomorrow 9 AM", at: zonedDate(tomorrowISO, 9, 0, tz) });
  return out;
}

// "8:00 PM", or "Tomorrow 9:00 AM" / "Sat 9:00 AM" when not today.
export function dueText(due, now, tz) {
  const d = new Date(due);
  const fmt = (o) => new Intl.DateTimeFormat("en-IN", { timeZone: tz, ...o }).format(d);
  const day = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(x);
  const time = fmt({ hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
  const dd = day(d), today = day(now), tomorrow = day(new Date(now.getTime() + 86400000));
  if (dd === today) return time;
  if (dd === tomorrow) return `Tomorrow ${time}`;
  return `${fmt({ weekday: "short", day: "numeric", month: "short" })} ${time}`;
}

// Open reminders split into what is due now and what is coming up, each in time order.
export function splitReminders(rows, now) {
  const open = (rows ?? []).filter((r) => !r.done_at).sort((a, b) => a.due_at.localeCompare(b.due_at));
  const t = now.getTime();
  return {
    due: open.filter((r) => new Date(r.due_at).getTime() <= t),
    later: open.filter((r) => new Date(r.due_at).getTime() > t),
  };
}

const firstName = (n) => (n ?? "").trim().split(/\s+/)[0] || "there";

// The message the customer gets. Warm, plain, no promise of a time, no link.
export function reminderMessage(r, order, dayLabel, pay = {}) {
  const c = order?.customer ?? {};
  const hi = `Hi ${firstName(c.name)}, this is Navera.`;
  const packs = packText(order?.items);
  const what = packs ? `your fresh paneer (${packs})` : "your fresh paneer";
  if (r.kind === "retry") {
    return `${hi} We have ${what} for ${c.flat || "you"}. Is now a good time for us to bring it over?`;
  }
  if (r.kind === "collect") {
    const where = (r.place ?? "").trim() || "the security desk";
    return `${hi} ${what[0].toUpperCase() + what.slice(1)} is waiting for you with ${where}. Please collect it when you can and keep it in the fridge. Thank you!`;
  }
  if (r.kind === "payment") {
    // Nothing to chase when it is already paid or the wallet covers it
    // (2026-12-16): say so instead of "₹X still pending".
    const settled = paymentSentence(order, (n) => "₹" + Number(n).toLocaleString("en-IN"));
    if (!settled.endsWith("to pay on delivery.")) {
      return `${hi} About ${order.reference}` +
        (dayLabel && order.delivery_date ? ` (${dayLabel(order.delivery_date)})` : "") +
        `: ${settled} Thank you!`;
    }
    const lines = [
      `Hi ${firstName(c.name)}, hope you enjoyed the paneer!`,
      "",
      `A gentle reminder that ₹${amountOf(order).toLocaleString("en-IN")} for ${order.reference}` +
        (dayLabel && order.delivery_date ? ` (${dayLabel(order.delivery_date)})` : "") +
        " is still pending.",
      "You can pay by UPI whenever it suits you.",
      ...(pay.phone ? [`Phone number: ${pay.phone}`] : []),
      ...(pay.upi ? [`UPI ID: ${pay.upi}`] : []),
      "Thank you!",
      "– Navera",
    ];
    return lines.join("\n");
  }
  return `${hi} About your order ${order?.reference ?? ""}.`.trim();
}
