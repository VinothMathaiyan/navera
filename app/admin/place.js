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

// Communities that are a town of houses and shops, not an apartment (founder,
// 2027-01-01): everyone there is an individual house. They keep their own
// community, so its choice on the website and its delivery days still work,
// and the address stays in flat. Both spellings of Villupuram.
export const isHouseArea = (name) => /^vil+up+uram$/i.test(clean(name));

// A customer, or a customer embedded in an order. When the area's name was
// read too it has to be Other, or a community of houses.
export const isHouse = (c) =>
  isHouseArea(c?.area?.name) || (c?.home_type === "house" && (!c.area || isOtherName(c.area.name)));

// The area a house is in, as saved. Empty for an apartment.
export const houseArea = (c) =>
  !isHouse(c) ? "" : isHouseArea(c.area?.name) ? clean(c.area.name) : clean(c.other_area_name);

const HOUSES = "Houses · ";
export const isHousePlace = (name) => String(name ?? "").startsWith(HOUSES);

// "Houses · Nungambakkam": the group a house sits in. Typed all in small
// letters it still lands with the others.
export function housePlace(c) {
  const area = isHouseArea(c?.area?.name) ? clean(c.area.name) : clean(c?.other_area_name);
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

// The customers columns for each kind of home. areas: delivery_areas rows, so a
// house in Villupuram is saved on that community, beside the others there.
export function houseFields({ otherAreaId, area, address, areas }) {
  const line = String(address ?? "").trim() || null;
  const own = isHouseArea(area) ? (areas ?? []).find((a) => isHouseArea(a.name)) : null;
  if (own) return { delivery_area_id: own.id, home_type: null, other_area_name: null, address_line: null, flat: line };
  return { delivery_area_id: otherAreaId, home_type: "house", other_area_name: clean(area), address_line: line, flat: null };
}

// What was typed for someone on Other is kept while they stay on Other, and
// cleared once they are in a listed apartment (as admin_move_customer_area does).
export const apartmentFields = ({ areaId, flat, onOther }) => ({
  delivery_area_id: areaId,
  home_type: null,
  flat: String(flat ?? "").trim(),
  ...(onOther ? {} : { other_area_name: null, address_line: null }),
});

/* ---- counts for Settings › Communities ---- */

// Per community id: people in apartments (or not sorted yet), and houses by area.
export function areaTally(customers) {
  const out = {};
  for (const c of customers ?? []) {
    if (!c.delivery_area_id) continue;
    const t = (out[c.delivery_area_id] ??= { apartments: 0, houses: {} });
    if (isHouse(c)) {
      const k = housePlace(c).slice(HOUSES.length);
      t.houses[k] = (t.houses[k] ?? 0) + 1;
    } else t.apartments += 1;
  }
  return out;
}

// "9 houses: Kolapakkam 5, Nungambakkam 2 · 1 not sorted yet". The areas are
// only named where one row holds several (Other).
export function housesLine({ apartments, houses }, named) {
  const list = Object.entries(houses).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const n = list.reduce((t, [, k]) => t + k, 0);
  const areas = named && n ? `: ${list.map(([k, v]) => `${k} ${v}`).join(", ")}` : "";
  return `${n} house${n === 1 ? "" : "s"}${areas}${apartments ? ` · ${apartments} not sorted yet` : ""}`;
}
