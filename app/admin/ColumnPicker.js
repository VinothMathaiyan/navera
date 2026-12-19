"use client";

// "Columns": a tick-box per All Orders column. Changes apply at once; Reset
// puts this screen's default back. Same open / close behaviour as the Status
// picker (outside tap, Esc and tabbing away all close it).

import { useEffect, useRef, useState } from "react";
import { SORT_COLUMNS } from "./orders-sort";
import { LOCKED_COLUMNS } from "./columns";

export default function ColumnPicker({ id, visible, onToggle, onReset, isDefault }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const button = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => {
      if (!root.current?.contains(e.target)) setOpen(false);
    };
    const escape = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const total = SORT_COLUMNS.length;

  return (
    <div
      className="ad-statuspick ad-colpick"
      ref={root}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        id={id}
        ref={button}
        className="ad-pickbtn"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        aria-label={`Columns: ${visible.length} of ${total} shown`}
        onClick={() => setOpen((v) => !v)}
      >
        <span>
          Columns ({visible.length}/{total})
        </span>
        <span className="arr" aria-hidden="true">
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div
          id={`${id}-panel`}
          className="ad-pickpanel"
          role="group"
          aria-label="Columns to show"
        >
          {SORT_COLUMNS.map((col) => {
            const locked = LOCKED_COLUMNS.includes(col.key);
            return (
              <label key={col.key} className="ad-pickrow">
                <input
                  type="checkbox"
                  checked={locked || visible.includes(col.key)}
                  disabled={locked}
                  onChange={() => onToggle(col.key)}
                />
                <span>{col.label}</span>
                {locked && <span className="n">always shown</span>}
              </label>
            );
          })}
          <div className="ad-colpick-foot">
            <button
              type="button"
              className="ad-editlink"
              disabled={isDefault}
              onClick={() => {
                onReset();
                button.current?.focus();
              }}
            >
              Reset
            </button>
            <span className="ad-note">Only changes what you see here. CSV has every column.</span>
          </div>
        </div>
      )}
    </div>
  );
}
