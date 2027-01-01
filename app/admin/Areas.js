"use client";

// Community (delivery area) management. Writes straight to delivery_areas with
// the admin's JWT under the existing "admin manages areas" policy (ALL / to
// authenticated / USING true) — no SECURITY DEFINER function, same as the rest
// of the admin.
//
// DEACTIVATE, NEVER DELETE. Orders and customers reference these rows by id.
// Removing one would orphan a customer's address and blank the community on
// every past order. Toggling is_active is enough: get_ordering_info only
// returns active areas, so the customer dropdown drops it immediately, while
// the admin keeps reading every area (the manage policy is USING true) so past
// orders still render the name.

import { useCallback, useEffect, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";
import {
  areaDaysWrite,
  DAY_SHORT,
  dayList,
  effectiveDays,
  hasOwnDays,
  normaliseDays,
  removalNote,
  removedDays,
} from "./area-days";
import { OtherMatches } from "./OtherArea";
import { isOtherName } from "./other-area-rules";
import { areaTally, housesLine, isHouseArea } from "./place";

// Delivery days per apartment (round 3, 2026-12-11): each community can have
// its own set, or follow the global days in Settings (delivery_days null).
// See ./area-days.js for why "use the global days" is null and never [].

export default function Areas({ settings, onExpired, onAreasChanged, onShowOther }) {
  const globalDays = normaliseDays(settings?.delivery_days);
  const [areas, setAreas] = useState(null);
  const [counts, setCounts] = useState({});
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  // The apartment just added (2026-12-19): customers on Other who may live
  // there are offered under the list, to move across in one go.
  const [added, setAdded] = useState(null);

  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState("");

  // The days editor: which area, "global" or "own", and the ticked days.
  const [daysId, setDaysId] = useState(null);
  const [daysMode, setDaysMode] = useState("global");
  const [daysPick, setDaysPick] = useState([]);
  const [daysError, setDaysError] = useState(null);
  // Said after a save that removed days, on that area's row.
  const [saved, setSaved] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      // Every area, active or not — this screen is where inactive ones are
      // managed, so it must not filter them out.
      const rows = await db("delivery_areas?select=id,name,is_active,sort_order,delivery_days&order=sort_order,name");
      setAreas(rows ?? []);

      // How many customers sit in each area, so deactivating is an informed
      // decision rather than a guess.
      // Deleted customers keep their row, so they are left out.
      const customers = await db(
        "customers?select=delivery_area_id,home_type,other_area_name,area:delivery_areas(name)&deleted_at=is.null"
      );
      setCounts(areaTally(customers));
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    }
  }, [onExpired]);

  useEffect(() => {
    load();
  }, [load]);

  async function mutate(fn) {
    setError(null);
    try {
      await fn();
      await load();
      onAreasChanged?.();
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    } finally {
      setBusyId(null);
      setAdding(false);
    }
  }

  const nameTaken = (name, exceptId) =>
    (areas ?? []).some(
      (a) => a.id !== exceptId && a.name.trim().toLowerCase() === name.trim().toLowerCase()
    );

  function addArea() {
    const name = newName.trim();
    if (!name) return;
    if (nameTaken(name)) {
      setError(`"${name}" is already on the list.`);
      return;
    }
    setAdding(true);
    mutate(async () => {
      const maxSort = Math.max(0, ...(areas ?? []).map((a) => Number(a.sort_order) || 0));
      const rows = await db("delivery_areas?select=id,name", {
        method: "POST",
        body: { name, is_active: true, sort_order: maxSort + 1 },
        prefer: "return=representation",
      });
      setNewName("");
      if (rows?.[0]?.id) setAdded({ id: rows[0].id, name: rows[0].name });
    });
  }

  function saveName(id) {
    const name = editName.trim();
    if (!name) return;
    if (nameTaken(name, id)) {
      setError(`"${name}" is already on the list.`);
      return;
    }
    setBusyId(id);
    mutate(async () => {
      await db(`delivery_areas?id=eq.${id}`, {
        method: "PATCH",
        body: { name },
        prefer: "return=minimal",
      });
      setEditId(null);
    });
  }

  function toggleActive(area) {
    setBusyId(area.id);
    mutate(() =>
      db(`delivery_areas?id=eq.${area.id}`, {
        method: "PATCH",
        body: { is_active: !area.is_active },
        prefer: "return=minimal",
      })
    );
  }

  function openDays(area) {
    setDaysError(null);
    setSaved(null);
    setDaysMode(hasOwnDays(area) ? "own" : "global");
    setDaysPick(effectiveDays(area, globalDays));
    setDaysId(area.id);
  }

  function toggleDay(d) {
    setDaysPick((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : normaliseDays([...cur, d])));
  }

  function saveDays(area) {
    const write = areaDaysWrite(daysMode, daysPick);
    if (!write.ok) {
      setDaysError(write.error);
      return;
    }
    const before = effectiveDays(area, globalDays);
    const after = write.value === null ? globalDays : write.value;
    const note = removalNote(area.name, removedDays(before, after));
    setBusyId(area.id);
    mutate(async () => {
      // return=representation so a PATCH that matched nothing is not mistaken
      // for a save.
      const rows = await db(`delivery_areas?id=eq.${area.id}&select=id`, {
        method: "PATCH",
        body: { delivery_days: write.value },
        prefer: "return=representation",
      });
      if (!rows || rows.length === 0) throw new Error("Nothing was saved — refresh and try again.");
      setDaysId(null);
      setSaved(note ? { id: area.id, text: note } : null);
    });
  }

  if (areas === null) {
    return (
      <section className="ad-areas">
        <h2 className="ad-h">Communities</h2>
        <div className="ad-empty">Loading communities…</div>
      </section>
    );
  }

  const ownDays = areas.filter(hasOwnDays);
  // Other and Villupuram hold the individual houses (./place.js), so they are
  // listed apart. Neither can be renamed, because the code finds them by name,
  // and Other can't be turned off: houses are saved on it.
  const housePlaces = areas.filter((a) => isOtherName(a.name) || isHouseArea(a.name));
  const apartments = areas.filter((a) => !housePlaces.includes(a));

  function areaRow(a) {
    const tally = counts[a.id] ?? { apartments: 0, houses: {} };
    const n = tally.apartments;
    const other = isOtherName(a.name);
    const houses = other || isHouseArea(a.name);
    const editing = editId === a.id;
    return (
      <li key={a.id} className={`ad-area${a.is_active ? "" : " is-off"}`}>
        {editing ? (
          <div className="ad-area-edit">
            <input
              aria-label={`Rename ${a.name}`}
              value={editName}
              autoFocus
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveName(a.id);
                if (e.key === "Escape") setEditId(null);
              }}
            />
            <button
              type="button"
              className="ad-mini is-primary"
              disabled={busyId === a.id || !editName.trim()}
              onClick={() => saveName(a.id)}
            >
              Save
            </button>
            <button type="button" className="ad-mini" onClick={() => setEditId(null)}>
              Cancel
            </button>
          </div>
        ) : (
          <>
            <div className="ad-area-main">
              <span className="ad-area-name">{other ? "Other areas" : a.name}</span>
              <span className="ad-area-meta">
                {houses ? housesLine(tally, other) : `${n} customer${n === 1 ? "" : "s"}`}
                {!a.is_active && " · hidden from new orders"}
              </span>
              <span className="ad-area-meta">
                {hasOwnDays(a) ? (
                  <>
                    <span className="ad-owndays">Own days</span> {dayList(a.delivery_days)}
                  </>
                ) : (
                  `Global days · ${dayList(globalDays)}`
                )}
              </span>
              {saved?.id === a.id && (
                <span className="ad-notice" role="status">
                  {saved.text}
                </span>
              )}
            </div>
            <div className="ad-area-actions">
              <button
                type="button"
                className="ad-mini"
                aria-expanded={daysId === a.id}
                onClick={() => (daysId === a.id ? setDaysId(null) : openDays(a))}
              >
                Days
              </button>
              {!houses && (
                <button
                  type="button"
                  className="ad-mini"
                  onClick={() => {
                    setEditName(a.name);
                    setEditId(a.id);
                  }}
                >
                  Rename
                </button>
              )}
              {!(other && a.is_active) && (
                <button
                  type="button"
                  className="ad-mini"
                  aria-pressed={a.is_active}
                  disabled={busyId === a.id}
                  onClick={() => toggleActive(a)}
                >
                  {a.is_active ? "Turn off" : "Turn on"}
                </button>
              )}
            </div>
          </>
        )}
        {daysId === a.id && (() => {
          const write = areaDaysWrite(daysMode, daysPick);
          const after = daysMode === "global" ? globalDays : normaliseDays(daysPick);
          const note = removalNote(a.name, removedDays(effectiveDays(a, globalDays), after));
          return (
            <div className="ad-days-edit" role="group" aria-label={`Delivery days for ${a.name}`}>
              <label className="ad-mo-tick">
                <input
                  type="radio"
                  name={`days-${a.id}`}
                  checked={daysMode === "global"}
                  onChange={() => setDaysMode("global")}
                />
                <span>Use the global days ({dayList(globalDays)})</span>
              </label>
              <label className="ad-mo-tick">
                <input
                  type="radio"
                  name={`days-${a.id}`}
                  checked={daysMode === "own"}
                  onChange={() => setDaysMode("own")}
                />
                <span>Its own days</span>
              </label>
              {daysMode === "own" && (
                <div className="ad-days ad-days-pick">
                  {DAY_SHORT.map((label, d) => (
                    <button
                      key={d}
                      type="button"
                      className="ad-day"
                      aria-pressed={daysPick.includes(d)}
                      onClick={() => toggleDay(d)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {!write.ok && <p className="ad-fieldnote">{write.error}</p>}
              {note && (
                <p className="ad-days-warn" role="note">
                  {note}
                </p>
              )}
              {daysError && <div className="ad-err" role="alert">{daysError}</div>}
              <div className="ad-area-actions">
                <button
                  type="button"
                  className="ad-mini is-primary"
                  disabled={busyId === a.id || !write.ok}
                  onClick={() => saveDays(a)}
                >
                  Save days
                </button>
                <button type="button" className="ad-mini" onClick={() => setDaysId(null)}>
                  Cancel
                </button>
              </div>
            </div>
          );
        })()}
      </li>
    );
  }

  return (
    <section className="ad-areas">
      <h2 className="ad-h">Communities</h2>
      <p className="ad-fieldnote" style={{ marginBottom: 14 }}>
        Active communities appear in the customer&apos;s dropdown straight away.
        Turning one off hides it from new orders but keeps it on past ones —
        that is why there is no delete.
      </p>
      <p className="ad-fieldnote ad-days-summary" style={{ marginBottom: 14 }}>
        Delivery days: every community follows the global days (
        {dayList(globalDays)}) unless it has its own.{" "}
        {ownDays.length === 0
          ? "None has its own days."
          : `Own days: ${ownDays.map((a) => `${a.name} (${dayList(a.delivery_days)})`).join("; ")}.`}
      </p>

      {error && (
        <div className="ad-err" role="alert">
          {error}
        </div>
      )}

      <ul className="ad-arealist">{apartments.map(areaRow)}</ul>

      <div className="ad-area-add">
        <input
          id="new-area"
          aria-label="New community name"
          placeholder="Add a community"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addArea()}
        />
        <button
          type="button"
          className="ad-mini is-primary"
          disabled={adding || !newName.trim()}
          onClick={addArea}
        >
          {adding ? "Adding…" : "Add"}
        </button>
      </div>

      {added && (
        <OtherMatches
          key={added.id}
          area={added}
          onExpired={onExpired}
          onShowOther={() => onShowOther?.()}
          onDone={() => {
            setAdded(null);
            load(); // customer counts per apartment
            onAreasChanged?.();
          }}
        />
      )}

      {housePlaces.length > 0 && (
        <>
          <h2 className="ad-h" style={{ marginTop: 28 }}>Individual houses</h2>
          <p className="ad-fieldnote" style={{ marginBottom: 14 }}>
            Not apartments. These stay because houses are saved here, and a
            customer whose apartment isn&apos;t listed starts here too.
          </p>
          <ul className="ad-arealist">{housePlaces.map(areaRow)}</ul>
        </>
      )}
    </section>
  );
}
