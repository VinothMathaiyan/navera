// Where a customer lives (2027-01-01, founder request): an apartment, or an
// individual house. A house customer stays on the "Other" area in the database
// (delivery days and the customer app keep working) with home_type = 'house',
// the area in other_area_name and the rest of the address in address_line.
// Every admin screen names and groups customers through this file.
//
// Pure. Pinned by tests/place.test.mjs.

import { isOtherName } from "./other-area-rules";

// Added to every customers(...) select whose rows reach these functions.
export const PLACE_COLUMNS = "home_type,other_area_name,address_line";

const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");

// A customer, or a customer embedded in an order. When the area's name was
// read too it has to be Other.
export const isHouse = (c) => c?.home_type === "house" && (!c.area || isOtherName(c.area.name));

const HOUSES = "Houses · ";
export const isHousePlace = (name) => String(name ?? "").startsWith(HOUSES);

// "Houses · Nungambakkam": the group a house sits in. Typed all in small
// letters it still lands with the others.
export function housePlace(c) {
  const area = clean(c?.other_area_name);
  const shown = area && area === area.toLowerCase() ? area.replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase()) : area;
  return HOUSES + (shown || "area not set");
}

// The apartment's name, or the house group. Empty when there is neither.
export const placeOf = (c) => (isHouse(c) ? housePlace(c) : c?.area?.name ?? "");

// The rest of a house's address, as typed; for an apartment, the flat.
// A house customer who edits their own address in the app has a separate
// "Flat / house no." box, which saves to flat, so that is put in front unless the
// address already starts with it. Saving the house in the admin folds the two.
export function houseAddress(c) {
  if (!isHouse(c)) return "";
  const line = String(c.address_line ?? "").trim();
  const no = clean(c.flat);
  const has = no && line.toLowerCase().startsWith(no.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(line.slice(no.length));
  return has ? line : [no, line].filter(Boolean).join(", ");
}
export const homeOf = (c) => (isHouse(c) ? houseAddress(c) : String(c?.flat ?? ""));

// "Airview · B-302" / "Houses · Nungambakkam · 24, 2nd Street".
export const whereText = (c) => `${placeOf(c) || "—"} · ${homeOf(c) || "—"}`;

/* ---- the "apartments or houses" choices in the Community pickers ---- */

export const ALL_APARTMENTS = "~apartments";
export const ALL_HOUSES = "~houses";

// place: what placeOf returned. Someone still on Other is neither: they have
// not been sorted yet.
export function inPlace(place, choice) {
  if (!choice) return true;
  if (choice === ALL_HOUSES) return isHousePlace(place);
  if (choice === ALL_APARTMENTS) return Boolean(place) && !isHousePlace(place) && !isOtherName(place);
  return place === choice;
}

/* ---- saving ---- */

// The spelling already in use for this area, so "nungambakkam " joins
// "Nungambakkam" rather than starting a second group.
export function sameArea(typed, known) {
  const t = clean(typed);
  return (known ?? []).find((k) => clean(k).toLowerCase() === t.toLowerCase()) ?? t;
}

// The customers columns for each kind of home.
export const houseFields = ({ otherAreaId, area, address }) => ({
  delivery_area_id: otherAreaId,
  home_type: "house",
  other_area_name: clean(area),
  address_line: String(address ?? "").trim() || null,
  flat: null,
});

// What was typed for someone on Other is kept while they stay on Other, and
// cleared once they are in a listed apartment (as admin_move_customer_area does).
export const apartmentFields = ({ areaId, flat, onOther }) => ({
  delivery_area_id: areaId,
  home_type: null,
  flat: String(flat ?? "").trim(),
  ...(onOther ? {} : { other_area_name: null, address_line: null }),
});
