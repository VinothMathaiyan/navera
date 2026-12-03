/* "Already added?" — finds orders that look like the one about to be saved, so
   manual entry can ask before the same person goes in twice for one day.

   Pure: no network, no clock. The caller passes in that delivery date's orders,
   read fresh at the moment of saving.

   Two ways to match, because both happen:
     samePhone  the same customer (phone is identity)
     same name  under a different number — a mistyped digit, or genuinely two
                people (there are two Aishwaryas). So this only ever warns;
                it never merges or blocks. */

// "Suresh AR", "suresh  a.r" and "Suresh A R" are one name. \p{M} keeps the
// vowel signs in Tamil and other Indian scripts.
export const nameKey = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");

// Cancelled orders don't count. Samples do: the pop-up labels them, and the
// person saving decides whether a sample and a sale are both meant.
export function findAlreadyAdded(orders, { phone, name } = {}) {
  const key = nameKey(name);
  const found = [];

  for (const order of orders ?? []) {
    if (order.status === "cancelled") continue;

    const samePhone = Boolean(phone) && order.customer?.phone === phone;
    const sameName =
      Boolean(key) &&
      [order.customer?.name, order.delivery_name].some((n) => nameKey(n) === key);

    if (samePhone || sameName) found.push({ order, samePhone });
  }

  // The same customer first; otherwise the order the rows arrived in.
  return found.sort((a, b) => Number(b.samePhone) - Number(a.samePhone));
}
