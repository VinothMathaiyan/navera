// Delivery days per apartment (round 3, 2026-12-11). Pure functions, tested in
// tests/area-days.test.mjs.
//
// delivery_areas.delivery_days is an int[] of weekdays, 0 = Sunday — the same
// convention as settings.delivery_days. NULL means "use the global days". The
// database reads it through _area_days(), which is
//   coalesce(area.delivery_days, settings.delivery_days)
// so an EMPTY array is not "use the global days": it is "no days at all", and
// that apartment could never be delivered to. This module never produces one —
// "use the global days" is written as null, and an own-days set with nothing
// ticked is refused, the same as the global rule in Settings.
//
// When an apartment's days change, the area_days_changed trigger moves weekly
// plans off any removed day (_move_stranded_plans) and flags orders already on
// it (_flag_orders_on_stopped_days); the team is told through day_requests.
// Nothing here has to do that work.

export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function normaliseDays(days) {
  return [...new Set((days ?? []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(
    (a, b) => a - b
  );
}

export const hasOwnDays = (area) => Array.isArray(area?.delivery_days);

// What the database will actually use for this apartment.
export function effectiveDays(area, globalDays) {
  return normaliseDays(hasOwnDays(area) ? area.delivery_days : globalDays);
}

export const dayList = (days, names = DAY_SHORT) =>
  normaliseDays(days).map((d) => names[d]).join(", ") || "none";

// Days that stop being delivered to when `before` becomes `after`.
export function removedDays(before, after) {
  const keep = new Set(normaliseDays(after));
  return normaliseDays(before).filter((d) => !keep.has(d));
}

// What saving the editor writes, or why it can't. `mode` is "global" or "own".
export function areaDaysWrite(mode, days) {
  if (mode === "global") return { ok: true, value: null };
  const clean = normaliseDays(days);
  if (clean.length === 0) {
    return {
      ok: false,
      error: "Choose at least one day, or use the global days. With no days, nobody in this apartment could get a delivery.",
    };
  }
  return { ok: true, value: clean };
}

// The plain-words note shown when a change removes days. Same sentence before
// saving (as a warning) and after.
export function removalNote(areaName, removed) {
  if (!removed.length) return null;
  const names = removed.map((d) => DAY_LONG[d]).join(" and ");
  return (
    `${areaName} will no longer get deliveries on ${names}. Weekly plans on ` +
    `${removed.length === 1 ? "that day" : "those days"} move to another day automatically, ` +
    `and the team is told in Day requests (More → Day requests). Orders already ` +
    `placed for ${removed.length === 1 ? "it" : "them"} are flagged there too.`
  );
}

// Every weekday anyone can be delivered on: the global days plus each active
// apartment's own days. The admin's date row and the Production window walk
// this, so an apartment that delivers on a day the global list lacks still
// shows its orders — and its milk — instead of being invisible.
export function allDeliveryDays(globalDays, areas) {
  const all = new Set(normaliseDays(globalDays));
  for (const a of areas ?? []) {
    if (a?.is_active === false) continue;
    if (hasOwnDays(a)) for (const d of normaliseDays(a.delivery_days)) all.add(d);
  }
  return [...all].sort((a, b) => a - b);
}
