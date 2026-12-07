import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getFormation } from "../utils/formations";

// Green top-view pitch with the Starting XI placed by formation.
//
// Props:
//   formationId  id from utils/formations (falls back to the default formation)
//   renderSlot   (slot, index) => node, drawn at the slot's spot. `index` is the
//                starting slotIndex, `slot.pos` is the position label (GK, CB...).
//
// Shape: on a wide screen the pitch is 1.5x wider than before (up to 960px) at the
// same height; on a narrow screen it keeps its previous tall shape (full width, up to
// 640px). The lines are drawn for the shape in use, so nothing is stretched.
//
// Shirts sit in a layer on top of the SVG (not inside it), so an enlarged shirt and its
// icons are never clipped. Each shirt gets a cell as wide as its row allows, so names
// have room. The shirt size (--shirt-w) and the name size (--name-fs) are the same on every
// row and scale with the pitch width; a card only shrinks a name that is too long for its cell.

const H = 1050;
const W_NARROW = 680;
const W_WIDE = 1020;                 // 1.5 x 680
const WIDE_QUERY = "(min-width: 820px)";

const LINE = "rgba(255,255,255,0.85)";
const LINE_W = 3;

const PEN_W = 368, PEN_D = 150;      // penalty area
const SIX_W = 167, SIX_D = 50;       // goal area
const SPOT_D = 100;                  // penalty spot from the goal line
const ARC_R = 83;                    // centre circle and penalty arc radius
const ARC_DX = Math.sqrt(ARC_R * ARC_R - (PEN_D - SPOT_D) ** 2);
const GOAL_W = 73, GOAL_D = 24;
const CORNER = 9;
const L = 30, T = 50, B = 1000;      // left touchline, top and bottom goal lines
const CY = (T + B) / 2;

function useWide() {
  const get = () => typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const m = window.matchMedia(WIDE_QUERY);
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

function Goal({ cx, top }) {
  const y = top ? T - GOAL_D : B;
  const postY = top ? T : B;
  return (
    <g>
      <rect x={cx - GOAL_W / 2} y={y} width={GOAL_W} height={GOAL_D} fill="rgba(255,255,255,0.12)" stroke="#fff" strokeWidth="2.5" />
      <circle cx={cx - GOAL_W / 2} cy={postY} r="5" fill="#fff" />
      <circle cx={cx + GOAL_W / 2} cy={postY} r="5" fill="#fff" />
    </g>
  );
}

export default function SquadPitch({ formationId, renderSlot }) {
  const wide = useWide();
  const rootRef = useRef(null);
  const [pw, setPw] = useState(0); // pitch width in px
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const measure = () => setPw(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sizeVars = pw > 0 ? {
    "--shirt-w": `${Math.min(110, pw * (wide ? 0.114 : 0.17))}px`,
    "--name-fs": `${Math.max(10, Math.min(24, pw * (wide ? 0.023 : 0.031)))}px`,
  } : {};
  const W = wide ? W_WIDE : W_NARROW;
  const R = W - L;
  const CX = W / 2;

  const formation = getFormation(formationId);
  const bands = Array.from({ length: 10 }, (_, i) => i);
  const bandH = (B - T) / bands.length;

  // Cell width of each shirt = the room its row gives it (minus a small gap), so a
  // long surname never runs into its neighbour. Percent of the pitch width.
  const xsByRow = {};
  formation.slots.forEach(s => { (xsByRow[s.y] = xsByRow[s.y] || []).push(s.x); });
  const cellWidth = (s) => {
    const xs = xsByRow[s.y].slice().sort((a, b) => a - b);
    let gap = 100;
    for (let k = 1; k < xs.length; k++) gap = Math.min(gap, xs[k] - xs[k - 1]);
    return Math.max(14, Math.min(30, gap - 1));
  };

  return (
    <div
      ref={rootRef}
      style={{
        position: "relative", width: "100%", maxWidth: wide ? "960px" : "640px",
        // Extra room below the pitch so the icons of an enlarged goalkeeper shirt stay clear of the next block.
        margin: "0 auto 84px", aspectRatio: `${W} / ${H}`,
        ...sizeVars,
      }}
    >
      <style>{`
        .squad-pitch-slot { z-index: 1; }
        .squad-pitch-slot:has(button[aria-label="Edit"]), .squad-pitch-slot:focus-within { z-index: 40; }
      `}</style>

      <div style={{ position: "absolute", inset: 0, borderRadius: "18px", overflow: "hidden", border: "2px solid rgba(255,255,255,0.18)", boxShadow: "0 8px 30px rgba(0,0,0,0.45)" }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height: "100%", display: "block" }} role="img" aria-label={`Pitch, ${formation.id} formation`}>
          <rect x="0" y="0" width={W} height={H} fill="#1f7a3a" />
          {bands.map(i => (
            <rect key={i} x={L} y={T + i * bandH} width={R - L} height={bandH} fill={i % 2 === 0 ? "#26883f" : "#1f7a3a"} />
          ))}

          <g fill="none" stroke={LINE} strokeWidth={LINE_W} strokeLinecap="round">
            {/* Touchlines and goal lines */}
            <rect x={L} y={T} width={R - L} height={B - T} />
            {/* Halfway line, centre circle, centre spot */}
            <line x1={L} y1={CY} x2={R} y2={CY} />
            <circle cx={CX} cy={CY} r={ARC_R} />
            <circle cx={CX} cy={CY} r="5" fill={LINE} stroke="none" />

            {/* Top end: penalty area, goal area, spot, arc */}
            <rect x={CX - PEN_W / 2} y={T} width={PEN_W} height={PEN_D} />
            <rect x={CX - SIX_W / 2} y={T} width={SIX_W} height={SIX_D} />
            <circle cx={CX} cy={T + SPOT_D} r="4.5" fill={LINE} stroke="none" />
            <path d={`M ${CX - ARC_DX} ${T + PEN_D} A ${ARC_R} ${ARC_R} 0 0 0 ${CX + ARC_DX} ${T + PEN_D}`} />

            {/* Bottom end */}
            <rect x={CX - PEN_W / 2} y={B - PEN_D} width={PEN_W} height={PEN_D} />
            <rect x={CX - SIX_W / 2} y={B - SIX_D} width={SIX_W} height={SIX_D} />
            <circle cx={CX} cy={B - SPOT_D} r="4.5" fill={LINE} stroke="none" />
            <path d={`M ${CX + ARC_DX} ${B - PEN_D} A ${ARC_R} ${ARC_R} 0 0 0 ${CX - ARC_DX} ${B - PEN_D}`} />

            {/* Corner arcs */}
            <path d={`M ${L + CORNER} ${T} A ${CORNER} ${CORNER} 0 0 1 ${L} ${T + CORNER}`} />
            <path d={`M ${R - CORNER} ${T} A ${CORNER} ${CORNER} 0 0 0 ${R} ${T + CORNER}`} />
            <path d={`M ${L} ${B - CORNER} A ${CORNER} ${CORNER} 0 0 1 ${L + CORNER} ${B}`} />
            <path d={`M ${R} ${B - CORNER} A ${CORNER} ${CORNER} 0 0 1 ${R - CORNER} ${B}`} />
          </g>

          {/* Goals with posts, behind each goal line */}
          <Goal cx={CX} top />
          <Goal cx={CX} top={false} />
        </svg>
      </div>

      {/* Shirts, placed by the formation */}
      {formation.slots.map((slot, i) => (
        <div
          key={i}
          className="squad-pitch-slot"
          style={{ position: "absolute", left: `${slot.x}%`, top: `${slot.y}%`, width: `${cellWidth(slot)}%`, transform: "translate(-50%, -50%)" }}
        >
          {renderSlot?.(slot, i)}
        </div>
      ))}
    </div>
  );
}
