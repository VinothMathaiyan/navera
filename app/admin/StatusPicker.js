"use client";

// A drop-down with a tick-box per status. A native <select multiple> is a
// scrolling list on a laptop and needs Ctrl-click, so this is a button that
// opens a small panel of real check boxes.

import { useEffect, useRef, useState } from "react";
import { STATUS_LABEL } from "./production-summary";
import {
  isAllStatuses,
  isNotDelivered,
  NOT_DELIVERED_HIDDEN,
  statusSummary,
} from "./status-filter";

export default function StatusPicker({ id, options, counts, hidden, onChange }) {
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

  const sum = (list) => list.reduce((n, s) => n + (counts[s] ?? 0), 0);
  const total = sum(options.filter((s) => !hidden.includes(s)));
  const waiting = sum(options.filter((s) => !NOT_DELIVERED_HIDDEN.includes(s)));

  function toggle(status) {
    onChange(
      hidden.includes(status) ? hidden.filter((s) => s !== status) : [...hidden, status]
    );
  }

  // The two shortcuts finish the job, so they close the panel.
  function pick(next) {
    onChange(next);
    setOpen(false);
    button.current?.focus();
  }

  return (
    <div
      className="field ad-statuspick"
      ref={root}
      onBlur={(e) => {
        // Tabbing past the last control closes it too. A null target is a tap
        // on something unfocusable, which the pointerdown listener handles.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <label htmlFor={id}>Status</label>
      <button
        type="button"
        id={id}
        ref={button}
        className="ad-pickbtn"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        aria-label={`Status: ${statusSummary(hidden, options)}, ${total} orders`}
        onClick={() => setOpen((v) => !v)}
      >
        <span>
          {statusSummary(hidden, options)} ({total})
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
          aria-label="Statuses to show"
        >
          <div className="ad-pickquick">
            <button
              type="button"
              className="ad-filter"
              aria-pressed={isNotDelivered(hidden, options)}
              onClick={() => pick([...NOT_DELIVERED_HIDDEN])}
            >
              Not delivered ({waiting})
            </button>
            <button
              type="button"
              className="ad-filter"
              aria-pressed={isAllStatuses(hidden, options)}
              onClick={() => pick([])}
            >
              All ({sum(options)})
            </button>
          </div>
          {options.map((s) => (
            <label key={s} className="ad-pickrow">
              <input type="checkbox" checked={!hidden.includes(s)} onChange={() => toggle(s)} />
              <span>{STATUS_LABEL[s] ?? s}</span>
              <span className="n">{counts[s] ?? 0}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
