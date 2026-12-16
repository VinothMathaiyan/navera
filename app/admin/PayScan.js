"use client";

// The round "Scan" button on every admin view after sign-in (2026-12-17,
// founder request): Navera's UPI QR on screen at any moment, not tied to an
// order — a neighbour asking at the door, a top-up, a customer paying an old
// balance. Deliver's per-row "Scan & pay" is separate and unchanged: that one
// shows the customer's amount and closes the order.
//
// Nothing here writes anything. Values come from ./upi.js only.

import { useCallback, useEffect, useRef, useState } from "react";
import { PAY_PHONE, PAYEE_NAME, QR_IMAGE, UPI_ID, payShareText } from "./upi";

function QrIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm8-2h2v2h-2v-2zm2 2h2v2h-2v-2zm2-2h2v2h-2v-2zm2 2h2v2h-2v-2zm-6 2h2v2h-2v-2zm4 0h2v2h-2v-2zm-2 2h2v2h-2v-2zm4 0h2v2h-2v-2z"
      />
    </svg>
  );
}

function ScanSheet({ onClose }) {
  const ref = useRef(null);
  const closeRef = useRef(null);
  const [file, setFile] = useState(null);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState(null);
  const text = payShareText();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    closeRef.current?.focus();
  }, []);

  // Fetched as soon as the sheet opens, so Share can hand the file over
  // straight from the tap (a slow fetch inside the tap can lose the browser's
  // permission to open the share sheet).
  useEffect(() => {
    let alive = true;
    fetch(QR_IMAGE)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (alive && b) setFile(new File([b], "navera-upi-qr.jpg", { type: b.type || "image/jpeg" }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  async function share() {
    setNote(null);
    const nav = typeof navigator !== "undefined" ? navigator : null;
    if (!nav?.share) {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      if (file && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], text });
      } else {
        await nav.share({ text });
      }
    } catch (e) {
      if (e?.name === "AbortError") return; // closed the share sheet
      try {
        await nav.share({ text });
      } catch (e2) {
        if (e2?.name !== "AbortError") setNote("Sharing didn't open. Use Copy UPI ID instead.");
      }
    }
  }

  async function copy() {
    setNote(null);
    try {
      await navigator.clipboard.writeText(UPI_ID);
      setCopied(true);
    } catch {
      // Older Android WebViews: the textarea route still works.
      const t = document.createElement("textarea");
      t.value = UPI_ID;
      t.setAttribute("readonly", "");
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand("copy");
      t.remove();
      if (ok) setCopied(true);
      else setNote("Couldn't copy. The UPI ID is shown above.");
    }
  }

  return (
    <dialog
      ref={ref}
      className="ad-dl-scan ad-scan-sheet"
      aria-labelledby="ad-scan-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 className="ad-scan-title" id="ad-scan-title">
        Pay {PAYEE_NAME}
      </h2>
      {/* Plain <img>: the merchant QR exactly as PhonePe issued it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ad-dl-scan-qr" src={QR_IMAGE} alt={`UPI QR code for ${PAYEE_NAME}`} />
      {(UPI_ID || PAY_PHONE) && (
        <div className="ad-dl-scan-id">
          {UPI_ID && <div>UPI ID: <strong>{UPI_ID}</strong></div>}
          {PAY_PHONE && <div>Or pay to phone number: <strong>{PAY_PHONE}</strong></div>}
        </div>
      )}
      <div className="ad-scan-acts">
        <button type="button" className="ad-dl-btn is-main" onClick={share}>
          Share
        </button>
        {UPI_ID && (
          <button type="button" className="ad-dl-btn" onClick={copy} aria-live="polite">
            {copied ? "Copied" : "Copy UPI ID"}
          </button>
        )}
      </div>
      {note && <p className="ad-scan-note" role="status">{note}</p>}
      <button type="button" ref={closeRef} className="ad-ghost ad-dl-scan-close" onClick={onClose}>
        Close
      </button>
    </dialog>
  );
}

export default function PayScanButton() {
  const [open, setOpen] = useState(false);

  // The phone's back button closes the sheet rather than leaving the admin:
  // opening pushes one history entry, back pops it.
  useEffect(() => {
    if (!open) return undefined;
    const onPop = () => setOpen(false);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open]);

  const openSheet = () => {
    window.history.pushState({ navScan: true }, "");
    setOpen(true);
  };
  const close = useCallback(() => {
    if (window.history.state?.navScan) window.history.back(); // popstate closes it
    else setOpen(false);
  }, []);

  return (
    <>
      <button type="button" className="ad-scanfab" onClick={openSheet} aria-label={`Scan to pay ${PAYEE_NAME}`}>
        <QrIcon />
        <span>Scan</span>
      </button>
      {open && <ScanSheet onClose={close} />}
    </>
  );
}
