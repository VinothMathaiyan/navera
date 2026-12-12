"use client";

// Suppliers (2026-12-12, founder request): the names offered in the P&L
// "Add batch" drop-down, so a supplier is picked, never typed. Same shape as
// Areas.js. Batches point at suppliers by id, so a rename shows on every past
// batch too. TURN OFF, NEVER DELETE: a supplier with batches cannot be removed
// (foreign key, and `authenticated` has no DELETE grant on this table); turning
// one off only hides it from new batches.

import { useCallback, useEffect, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";

export default function Suppliers({ onExpired, onSuppliersChanged }) {
  const [areas, setAreas] = useState(null);
  const [counts, setCounts] = useState({});
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);

  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const rows = await db("suppliers?select=id,name,is_active,sort_order&order=sort_order,name");
      setAreas(rows ?? []);
      const batches = await db("batches?select=supplier_id");
      const tally = {};
      for (const b of batches ?? []) {
        if (b.supplier_id) tally[b.supplier_id] = (tally[b.supplier_id] ?? 0) + 1;
      }
      setCounts(tally);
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
      onSuppliersChanged?.();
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
      const rows = await db("suppliers?select=id", {
        method: "POST",
        body: { name, is_active: true, sort_order: maxSort + 1 },
        prefer: "return=representation",
      });
      if (!rows?.length) throw new Error("Nothing was saved. Please try again.");
      setNewName("");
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
      const rows = await db(`suppliers?id=eq.${id}&select=id`, {
        method: "PATCH",
        body: { name },
        prefer: "return=representation",
      });
      if (!rows?.length) throw new Error("Nothing was saved. Please try again.");
      setEditId(null);
    });
  }

  function toggleActive(area) {
    setBusyId(area.id);
    mutate(async () => {
      const rows = await db(`suppliers?id=eq.${area.id}&select=id`, {
        method: "PATCH",
        body: { is_active: !area.is_active },
        prefer: "return=representation",
      });
      if (!rows?.length) throw new Error("Nothing was saved. Please try again.");
    });
  }

  if (areas === null) {
    return (
      <section className="ad-areas">
        <h2 className="ad-h">Suppliers</h2>
        <div className="ad-empty">Loading suppliers…</div>
      </section>
    );
  }

  return (
    <section className="ad-areas">
      <h2 className="ad-h">Suppliers</h2>
      <p className="ad-fieldnote" style={{ marginBottom: 14 }}>
        These are the names in the P&amp;L &quot;Add batch&quot; list. Renaming one
        changes it on every batch already saved. Turning one off hides it from new
        batches but keeps it on past ones — that is why there is no delete.
      </p>

      {error && (
        <div className="ad-err" role="alert">
          {error}
        </div>
      )}

      <ul className="ad-arealist">
        {areas.map((a) => {
          const n = counts[a.id] ?? 0;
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
                    <span className="ad-area-name">{a.name}</span>
                    <span className="ad-area-meta">
                      {n} batch{n === 1 ? "" : "es"}
                      {!a.is_active && " · hidden from new batches"}
                    </span>
                  </div>
                  <div className="ad-area-actions">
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
                    <button
                      type="button"
                      className="ad-mini"
                      aria-pressed={a.is_active}
                      disabled={busyId === a.id}
                      onClick={() => toggleActive(a)}
                    >
                      {a.is_active ? "Turn off" : "Turn on"}
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>

      <div className="ad-area-add">
        <input
          id="new-supplier"
          aria-label="New supplier name"
          placeholder="Add a supplier"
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
    </section>
  );
}
