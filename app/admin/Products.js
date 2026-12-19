"use client";

// Pack price management. Writes straight to `products` with the admin's JWT
// under the existing "admin manages products" policy (ALL / to authenticated
// / USING true) — no SECURITY DEFINER function, same as Settings and Areas.
//
// place_order and get_ordering_info both read price straight from this table
// at the moment of use ("priced from the database not the browser" — see
// place_order's items loop). So a price saved here reaches the customer's
// next page load and prices every order placed after that — website,
// WhatsApp, or manual entry — with nothing to redeploy. order_items.unit_price
// is a snapshot taken when an order is placed, so past orders keep the price
// they were actually charged; changing a pack's price here never rewrites
// history.
//
// Each pack has two prices. `price` is what everyone pays. `subscriber_price`
// is what customers flagged as subscribers pay when an order is entered in the
// admin; leave it empty and that pack has no special price. The public order
// page never shows or applies the subscriber price — see pricing.js for why.
//
// Only price is editable on an existing pack. Renaming one or changing its
// size touches order_items.weight_grams history and the manual-entry sample
// logic (AdminDashboard keys the 100g sample pack off weight_grams) and is
// deliberately out of scope.
//
// ADDING a pack (round 3, 2026-12-11): name, kind (paneer | ghee), size, unit
// (g | ml), price, optional weekly price, active. The checks live in
// ./products-rules.js. "Weekly price" is subscriber_price — what weekly plans
// are charged (_plan_total) — and ghee never has one. An active pack appears
// on the order page and in the app straight away, which the form says.

import { useCallback, useEffect, useState } from "react";
import { db, SessionExpired } from "../../lib/admin";
import {
  allowsWeeklyPrice,
  KIND_LABEL,
  KINDS,
  newPackWrite,
  packSize,
  UNITS,
} from "./products-rules";

const EMPTY_PACK = { name: "", kind: "paneer", size: "", unit: "g", price: "", weekly: "", active: true };

export default function Products({ onExpired, onProductsChanged }) {
  const [products, setProducts] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const [editId, setEditId] = useState(null);
  const [editPrice, setEditPrice] = useState("");
  const [editSub, setEditSub] = useState("");

  const [adding, setAdding] = useState(false);
  const [pack, setPack] = useState(EMPTY_PACK);
  const [addError, setAddError] = useState(null);
  const [addBusy, setAddBusy] = useState(false);
  const [addDone, setAddDone] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      // Every pack, active or not. The 100g sample pack is inactive (hidden
      // from customers) but its price still feeds manual sample entries in
      // the order form, so it belongs on this screen too.
      const rows = await db(
        "products?select=id,name,kind,unit,weight_grams,price,subscriber_price,is_active,sort_order&order=sort_order"
      );
      setProducts(rows ?? []);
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
      onProductsChanged?.();
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  function savePrice(p) {
    const raw = editPrice.trim();
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 0) {
      setError("Enter a price of ₹0 or more.");
      return;
    }

    // Subscriber price is optional: empty clears it. Only active packs have
    // one — the inactive 100g pack is the sample pack and is never sold.
    let sub = null;
    const weeklyAllowed = allowsWeeklyPrice(p.kind, p.is_active);
    if (weeklyAllowed) {
      const rawSub = editSub.trim();
      if (rawSub) {
        sub = Number(rawSub);
        if (!Number.isFinite(sub) || sub < 0) {
          setError("Enter a subscriber price of ₹0 or more, or leave it empty.");
          return;
        }
        if (sub > n) {
          setError("The subscriber price can't be higher than the standard price.");
          return;
        }
      }
    }

    setBusyId(p.id);
    mutate(async () => {
      await db(`products?id=eq.${p.id}`, {
        method: "PATCH",
        // Ghee never has a weekly price, so saving one clears any stray value.
        body: weeklyAllowed
          ? { price: n, subscriber_price: sub }
          : p.kind === "ghee"
            ? { price: n, subscriber_price: null }
            : { price: n },
        prefer: "return=minimal",
      });
      setEditId(null);
    });
  }

  async function addPack(e) {
    e.preventDefault();
    const maxSort = Math.max(0, ...(products ?? []).map((p) => Number(p.sort_order) || 0));
    const write = newPackWrite(pack, products ?? [], maxSort);
    if (write.error) {
      setAddError(write.error);
      return;
    }
    setAddBusy(true);
    setAddError(null);
    try {
      const rows = await db("products?select=id,name", {
        method: "POST",
        body: write.body,
        prefer: "return=representation",
      });
      if (!rows || rows.length === 0) throw new Error("The pack was not added — refresh and try again.");
      setAddDone(`${write.body.name} added.`);
      setAdding(false);
      setPack(EMPTY_PACK);
      await load();
      onProductsChanged?.();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setAddError(err.message);
    } finally {
      setAddBusy(false);
    }
  }

  if (products === null) {
    return (
      <section className="ad-areas">
        <h2 className="ad-h">Pack prices</h2>
        <div className="ad-empty">Loading packs…</div>
      </section>
    );
  }

  return (
    <section className="ad-areas">
      <h2 className="ad-h">Pack prices</h2>
      <p className="ad-fieldnote" style={{ marginBottom: 14 }}>
        The order page and every new order price straight from what is saved
        here. A change reaches customers on their next page load. Orders
        already placed keep the price they were actually charged. The
        subscriber price is used only for customers you tick as subscribers
        when you add or edit an order here — the public order page always shows
        the standard price.
      </p>

      {error && (
        <div className="ad-err" role="alert">
          {error}
        </div>
      )}

      <ul className="ad-arealist">
        {products.map((p) => {
          const editing = editId === p.id;
          return (
            <li key={p.id} className={`ad-area${p.is_active ? "" : " is-off"}`}>
              {editing ? (
                <div className="ad-area-edit">
                  <label className="ad-priceedit">
                    <span>Standard</span>
                    <input
                      aria-label={`Standard price for ${p.name}`}
                      inputMode="decimal"
                      value={editPrice}
                      autoFocus
                      onChange={(e) => setEditPrice(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") savePrice(p);
                        if (e.key === "Escape") setEditId(null);
                      }}
                    />
                  </label>
                  {allowsWeeklyPrice(p.kind, p.is_active) && (
                    <label className="ad-priceedit">
                      <span>Subscriber</span>
                      <input
                        aria-label={`Subscriber price for ${p.name}`}
                        inputMode="decimal"
                        value={editSub}
                        placeholder="none"
                        onChange={(e) => setEditSub(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") savePrice(p);
                          if (e.key === "Escape") setEditId(null);
                        }}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="ad-mini is-primary"
                    disabled={busyId === p.id || !editPrice.trim()}
                    onClick={() => savePrice(p)}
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
                    <span className="ad-area-name">
                      {p.name} <span className="ad-area-meta">({packSize(p)})</span>
                    </span>
                    <span className="ad-area-meta">
                      <span className={`ad-kind kind-${p.kind ?? "paneer"}`}>
                        {KIND_LABEL[p.kind] ?? p.kind ?? "Paneer"}
                      </span>{" "}
                      sold by {p.unit === "ml" ? "ml" : "g"}
                    </span>
                    <span className="ad-area-meta">
                      ₹{Number(p.price).toFixed(0)}
                      {p.subscriber_price !== null &&
                        p.subscriber_price !== undefined &&
                        ` · weekly / subscribers ₹${Number(p.subscriber_price).toFixed(0)}`}
                      {!p.is_active && " · hidden from new orders"}
                    </span>
                  </div>
                  <div className="ad-area-actions">
                    <button
                      type="button"
                      className="ad-mini"
                      disabled={busyId === p.id}
                      onClick={() => {
                        setError(null);
                        setEditPrice(String(Number(p.price)));
                        setEditSub(
                          p.subscriber_price === null || p.subscriber_price === undefined
                            ? ""
                            : String(Number(p.subscriber_price))
                        );
                        setEditId(p.id);
                      }}
                    >
                      Edit prices
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>

      {adding ? (
        <form className="ad-pack-add" onSubmit={addPack}>
          <h3 className="ad-sub">Add a pack</h3>
          <div className="field">
            <label htmlFor="pack-name">Name</label>
            <input
              id="pack-name"
              value={pack.name}
              placeholder="e.g. Fresh Paneer 1kg"
              onChange={(e) => setPack({ ...pack, name: e.target.value })}
            />
          </div>
          <div className="ad-pair">
            <div className="field">
              <label htmlFor="pack-kind">Kind</label>
              <select
                id="pack-kind"
                value={pack.kind}
                onChange={(e) => {
                  const kind = e.target.value;
                  const unit = KINDS.find((k) => k.value === kind)?.unit ?? pack.unit;
                  // Ghee has no weekly price, so switching to it clears one.
                  setPack({ ...pack, kind, unit, weekly: kind === "ghee" ? "" : pack.weekly });
                }}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="pack-active">Status</label>
              <select
                id="pack-active"
                value={pack.active ? "on" : "off"}
                onChange={(e) =>
                  setPack({ ...pack, active: e.target.value === "on", weekly: e.target.value === "on" ? pack.weekly : "" })
                }
              >
                <option value="on">Active — on sale</option>
                <option value="off">Not on sale yet</option>
              </select>
            </div>
          </div>
          <div className="ad-pair">
            <div className="field">
              <label htmlFor="pack-size">Size</label>
              <input
                id="pack-size"
                inputMode="numeric"
                value={pack.size}
                onChange={(e) => setPack({ ...pack, size: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="pack-unit">Unit</label>
              <select id="pack-unit" value={pack.unit} onChange={(e) => setPack({ ...pack, unit: e.target.value })}>
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="ad-pair">
            <div className="field">
              <label htmlFor="pack-price">Price (₹)</label>
              <input
                id="pack-price"
                inputMode="decimal"
                value={pack.price}
                onChange={(e) => setPack({ ...pack, price: e.target.value })}
              />
            </div>
            {allowsWeeklyPrice(pack.kind, pack.active) ? (
              <div className="field">
                <label htmlFor="pack-weekly">Weekly price (optional)</label>
                <input
                  id="pack-weekly"
                  inputMode="decimal"
                  value={pack.weekly}
                  placeholder="none"
                  onChange={(e) => setPack({ ...pack, weekly: e.target.value })}
                />
              </div>
            ) : (
              <p className="ad-fieldnote ad-pack-noweekly">
                {pack.kind === "ghee"
                  ? "Ghee has no weekly price."
                  : "A weekly price can be added once the pack is on sale."}
              </p>
            )}
          </div>
          <p className="ad-fieldnote">
            {pack.active
              ? "An active pack appears on the order page and in the app as soon as it is added."
              : "Customers won't see it until it is switched on."}{" "}
            The weekly price is what weekly plans and subscribers pay; empty
            means they pay the standard price.
          </p>
          {addError && <div className="ad-err" role="alert">{addError}</div>}
          <div className="ad-area-actions">
            <button type="submit" className="ad-mini is-primary" disabled={addBusy}>
              {addBusy ? "Adding…" : "Add pack"}
            </button>
            <button
              type="button"
              className="ad-mini"
              onClick={() => {
                setAdding(false);
                setAddError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          {addDone && <div className="ad-notice" role="status">{addDone}</div>}
          <button
            type="button"
            className="ad-mini ad-pack-addbtn"
            onClick={() => {
              setPack(EMPTY_PACK);
              setAddError(null);
              setAddDone(null);
              setAdding(true);
            }}
          >
            Add a pack
          </button>
        </>
      )}
    </section>
  );
}
