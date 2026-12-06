import { useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";

// Full-screen popup with every player name in two columns.
// It sits between the top navbar and the bottom navbar (both 128px high, the
// bottom one has z-index 900), so both bars stay visible and usable.
//
// The font is dynamic: it is the largest size at which the longest name still
// fits its column and every row still fits the height. Names are listed
// column by column (first half left, second half right).
//
// Props:
//   names    array of player names, already in the order to show
//   onClose  () => void

const NAV_H = 128;
const MIN_FONT = 14;
const MAX_FONT = 80;
const LINE = 1.45;      // row height as a multiple of the font size
const CHAR_W = 0.6;     // average bold character width as a multiple of the font size
const COL_GAP = 24;
const SIDE_PAD = 28;

export default function FullSquadListModal({ names = [], onClose }) {
  const boxRef = useRef(null);
  const [fontPx, setFontPx] = useState(28);

  const rows = Math.max(1, Math.ceil(names.length / 2));
  const longest = names.reduce((m, n) => Math.max(m, String(n).length), 1);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const fit = () => {
      const colW = (el.clientWidth - COL_GAP) / 2;
      const byHeight = el.clientHeight / rows / LINE;
      const byWidth = colW / (longest * CHAR_W);
      setFontPx(Math.max(MIN_FONT, Math.min(MAX_FONT, Math.floor(Math.min(byHeight, byWidth)))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows, longest]);

  // Close on Escape and keep the page behind from scrolling.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  return ReactDOM.createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Full squad list"
      style={{
        position: "fixed", top: `${NAV_H}px`, bottom: `${NAV_H}px`, left: 0, right: 0, zIndex: 850,
        background: "rgba(10,0,21,0.97)", display: "flex", flexDirection: "column",
        fontFamily: "'Inter', sans-serif", boxSizing: "border-box",
      }}
    >
      {/* Cross icon to close */}
      <div style={{ display: "flex", justifyContent: "flex-end", padding: "14px 18px 0", flexShrink: 0 }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ width: "64px", height: "64px", borderRadius: "50%", cursor: "pointer", background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.25)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
        >
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <path d="M5 5l14 14M19 5L5 19" />
          </svg>
        </button>
      </div>

      {/* Names */}
      <div ref={boxRef} style={{ flex: 1, minHeight: 0, padding: `8px ${SIDE_PAD}px 20px`, overflowY: "auto", boxSizing: "border-box" }}>
        {names.length === 0 ? (
          <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.3)", fontFamily: "'Bebas Neue', sans-serif", fontSize: "4rem", letterSpacing: "3px" }}>
            No players yet
          </div>
        ) : (
          <div
            style={{
              display: "grid", gridAutoFlow: "column", gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gridTemplateRows: `repeat(${rows}, minmax(${Math.round(fontPx * LINE)}px, 1fr))`,
              columnGap: `${COL_GAP}px`, height: "100%",
            }}
          >
            {names.map((name, i) => (
              <div
                key={i}
                style={{ display: "flex", alignItems: "center", minWidth: 0, color: "#fff", fontWeight: 700, fontSize: `${fontPx}px`, lineHeight: LINE, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                title={name}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
