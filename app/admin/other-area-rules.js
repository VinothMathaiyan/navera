// Customers on "Other" → a real apartment (2026-12-19). A customer whose
// apartment was not listed picks "Other" in the app and types its name. Once the
// apartment is added, the admin moves them onto it with
// admin_move_customer_area (DEV definer function, checks is_admin()): it sets
// the apartment, clears the Other text, keeps the flat unless a new one is given,
// and moves their upcoming (confirmed / preparing) orders too. Who is on Other
// comes from admin_other_area_customers(p_search).
//
// Pure: no React, no fetch. Pinned by tests/other-area-rules.test.mjs.

// The database's own test (_is_other_area): the apartment named "Other".
export const isOtherName = (name) => String(name ?? "").toLowerCase() === "other";

// Where someone can be moved: active apartments, never Other, by name.
export function moveTargets(areas) {
  return (areas ?? [])
    .filter((a) => a && a.is_active !== false && !isOtherName(a.name))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

// What the customer typed for their apartment: its name, else their address.
export const typedText = (c) =>
  String(c?.other_area_name ?? "").trim() || String(c?.address_line ?? "").trim();

// The word searched for after a new apartment is added: the first word of its
// name, without punctuation ("Abhinav Garden (TEST)" → "Abhinav"). Empty when
// the name has no letters or digits.
export function searchWord(name) {
  const first = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return first.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const moveConfirmText = (name, apartment) =>
  `Move ${name} to ${apartment}? Their upcoming orders will move too.`;

export const moveManyConfirmText = (n, apartment) =>
  `Move ${plural(n, "customer")} to ${apartment}? Their upcoming orders will move too.`;

// The function's answer: { ok, orders_moved }.
export const movedText = (r) => `Moved. ${plural(Number(r?.orders_moved) || 0, "upcoming order")} updated.`;

export const movedManyText = (customers, orders) =>
  `Moved ${plural(customers, "customer")}. ${plural(orders, "upcoming order")} updated.`;

// The flat sent with a move: what was typed, trimmed; blank sends null, which
// the function reads as "keep the customer's current flat".
export const flatArg = (v) => String(v ?? "").trim() || null;

export const NO_MATCH = "No customers on Other match this name.";
