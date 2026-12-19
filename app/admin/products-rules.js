// Packs: kind (paneer | ghee), unit (g | ml), and the add-a-pack checks
// (round 3, 2026-12-11). Pure, tested in tests/products-rules.test.mjs.
//
// products.weight_grams holds the size in the pack's own unit — grams for
// paneer, millilitres for ghee — so it is always printed with `unit`, never
// with a hardcoded "g".
//
// "Weekly price" on this screen is products.subscriber_price: what a weekly
// plan (and a flagged subscriber's admin-entered order) is charged — the
// database's _plan_total uses coalesce(subscriber_price, price). Ghee has no
// weekly price, so for ghee it is always null.

export const KINDS = [
  { value: "paneer", label: "Paneer", unit: "g" },
  { value: "ghee", label: "Ghee", unit: "ml" },
];
export const UNITS = ["g", "ml"];
export const KIND_LABEL = { paneer: "Paneer", ghee: "Ghee" };

export const packSize = (p) => `${Number(p?.weight_grams)}${p?.unit || "g"}`;
export const allowsWeeklyPrice = (kind, active = true) => kind !== "ghee" && active;

const money = (raw) => {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

// The row to POST for a new pack, or the reason it can't be added.
export function newPackWrite(form, existing = [], maxSort = 0) {
  const name = String(form.name ?? "").trim();
  if (!name) return { error: "Give the pack a name." };
  if (existing.some((p) => String(p.name).trim().toLowerCase() === name.toLowerCase())) {
    return { error: `"${name}" is already on the list.` };
  }
  if (!KINDS.some((k) => k.value === form.kind)) return { error: "Choose paneer or ghee." };
  if (!UNITS.includes(form.unit)) return { error: "Choose g or ml." };

  const size = Number(String(form.size ?? "").trim());
  if (!Number.isInteger(size) || size <= 0) return { error: "Enter the size as a whole number above 0." };

  const price = money(form.price);
  if (price === null || Number.isNaN(price) || price < 0) return { error: "Enter a price of ₹0 or more." };

  const active = Boolean(form.active);
  let weekly = money(form.weekly);
  if (weekly !== null) {
    if (form.kind === "ghee") return { error: "Ghee has no weekly price. Leave it empty." };
    if (!active) return { error: "Only an active pack can have a weekly price. Leave it empty for now." };
    if (Number.isNaN(weekly) || weekly < 0) return { error: "Enter a weekly price of ₹0 or more, or leave it empty." };
    if (weekly > price) return { error: "The weekly price can't be higher than the standard price." };
  }

  return {
    body: {
      name,
      kind: form.kind,
      unit: form.unit,
      weight_grams: size,
      price,
      subscriber_price: weekly,
      is_active: active,
      sort_order: maxSort + 1,
    },
  };
}
