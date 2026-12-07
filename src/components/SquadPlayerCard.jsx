import { getStatus, STATUS_LABELS, daysLeft, squadRoleLabel } from "../utils/squadContracts";

// One player card: squad number, name, optional position, squad-role badge,
// status label and the loan labels that exist today.
// Tap the card to reveal two small icons: Swap and Review.
// While a swap is in progress (swapActive), a tap picks the second card.
//
// variant="shirt": the player is drawn as a shirt (squad number on the shirt,
// name under it, "?" where the number or name is missing). Tapping a shirt
// enlarges it in place and pops up two icons: Swap and Edit. Empty slots show a
// plus icon. Used on the pitch (Starting XI), the bench and the reserves.

const STATUS_STYLE = {
  invalid: { color: "#ff6b6b", bg: "rgba(255,80,80,0.12)", border: "rgba(255,80,80,0.45)" },
  ready: { color: "#ffcc33", bg: "rgba(255,204,51,0.12)", border: "rgba(255,204,51,0.45)" },
  registered: { color: "#00ff88", bg: "rgba(0,255,136,0.12)", border: "rgba(0,255,136,0.4)" },
  expired: { color: "#ff9933", bg: "rgba(255,153,51,0.14)", border: "rgba(255,153,51,0.5)" },
};

const ROLE_STYLE = {
  captain: { color: "#ffd700", bg: "rgba(255,215,0,0.14)" },
  viceCaptain: { color: "#d8d8e8", bg: "rgba(216,216,232,0.12)" },
  keyPlayer: { color: "#FF69B4", bg: "rgba(255,20,147,0.16)" },
  starter: { color: "#64b4ff", bg: "rgba(100,180,255,0.14)" },
  rotation: { color: "rgba(255,255,255,0.5)", bg: "rgba(255,255,255,0.06)" },
};

// ── Name under a shirt: the last name only, always shown in full ──────────────
// "Jude Bellingham" -> "Bellingham", "Kevin De Bruyne" -> "De Bruyne", "Virgil van Dijk" -> "van Dijk",
// "Vinicius Junior" -> "Vinicius", "Pedri" -> "Pedri". The full name stays in the edit popup and lists.
const NAME_SUFFIXES = new Set(["jr", "jr.", "junior", "sr", "sr.", "ii", "iii"]);
const NAME_PARTICLES = new Set(["de", "da", "do", "dos", "das", "di", "du", "del", "della", "des", "van", "von", "der", "den", "ten", "ter", "le", "la", "el", "al", "bin", "ibn"]);

export function shortName(full) {
  const words = String(full || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  while (words.length > 1 && NAME_SUFFIXES.has(words[words.length - 1].toLowerCase())) words.pop();
  let i = words.length - 1;
  while (i > 0 && NAME_PARTICLES.has(words[i - 1].toLowerCase())) i--;
  return words.slice(i).join(" ");
}

// Longest piece of a name that cannot be split across lines (a name wraps at spaces and after hyphens).
function longestPiece(label) {
  let longest = 1;
  for (const word of label.split(/\s+/)) {
    for (const piece of word.match(/[^-]+-?|-/g) || [word]) longest = Math.max(longest, piece.length);
  }
  return longest;
}

const iconBtn = {
  width: "64px", height: "64px", borderRadius: "16px", cursor: "pointer",
  background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.18)",
  color: "#fff", fontSize: "2.2rem", display: "flex", alignItems: "center", justifyContent: "center",
  fontFamily: "inherit", padding: 0,
};

function SwapIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 4L3 8l4 4" /><path d="M3 8h14" /><path d="M17 20l4-4-4-4" /><path d="M21 16H7" />
    </svg>
  );
}

function ReviewIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z" /><path d="M14 3v6h6" /><path d="M8 13h8M8 17h5" />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

const shirtIconBtn = {
  width: "52px", height: "52px", borderRadius: "50%", cursor: "pointer",
  background: "rgba(10,0,21,0.92)", border: "1px solid rgba(255,255,255,0.35)",
  color: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
  fontFamily: "inherit", padding: 0, boxShadow: "0 4px 14px rgba(0,0,0,0.5)",
};

// Shirt outline shared by filled and empty shirts (viewBox 0 0 100 100).
const SHIRT_PATH = "M30 8 L10 20 L2 42 L18 48 L22 40 L22 92 L78 92 L78 40 L82 48 L98 42 L90 20 L70 8 Q60 20 50 20 Q40 20 30 8 Z";

function ShirtCard({ player, slotLabel, now, expanded, swapActive, isSwapSource, vacantDisabled, onTap, onSwap, onReview }) {
  // ── Empty slot: dashed shirt with a plus ──
  if (!player) {
    const blocked = vacantDisabled || (swapActive && slotLabel === "RES"); // reserves cannot be swapped into
    return (
      <div
        onClick={() => { if (!blocked) onTap?.(null); }}
        style={{ position: "relative", width: "100%", minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", cursor: blocked ? "not-allowed" : "pointer", opacity: blocked ? 0.35 : 1, transition: "all 0.2s" }}
      >
        <svg viewBox="0 0 100 100" style={{ width: "var(--shirt-w, 100%)", maxWidth: "110px", display: "block", overflow: "visible" }} aria-label={`Empty ${slotLabel} slot`}>
          <path d={SHIRT_PATH} fill={swapActive && !blocked ? "rgba(255,20,147,0.18)" : "rgba(0,0,0,0.28)"} stroke={swapActive && !blocked ? "#FF1493" : "rgba(255,255,255,0.45)"} strokeWidth="2.5" strokeDasharray="6 5" strokeLinejoin="round" />
          <path d="M50 44 V76 M34 60 H66" stroke={swapActive && !blocked ? "#FF69B4" : "rgba(255,255,255,0.7)"} strokeWidth="6" strokeLinecap="round" />
        </svg>
        <div style={{ color: swapActive && !blocked ? "#FF69B4" : "rgba(255,255,255,0.75)", fontWeight: 700, fontSize: "1.4rem", marginTop: "4px", textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>
          {swapActive && !blocked ? "Move here" : slotLabel}
        </div>
      </div>
    );
  }

  const status = getStatus(player, now);
  const st = STATUS_STYLE[status];
  const isLoanedOut = player.loanStatus === "out";
  const isLoanedIn = player.loanStatus === "in";
  const number = Number(player.squadNumber) > 0 ? String(player.squadNumber) : "?";
  const name = (player.name || "").trim() || "?";
  const label = shortName(name);
  const showIcons = expanded && !swapActive;

  return (
    <div style={{ position: "relative", width: "100%", minWidth: 0, zIndex: expanded ? 30 : 1 }}>
      <div
        onClick={() => onTap?.(player)}
        style={{
          display: "flex", flexDirection: "column", alignItems: "center", cursor: "pointer",
          transform: expanded ? "scale(1.45)" : "scale(1)", transformOrigin: "50% 40%",
          transition: "transform 0.2s ease", opacity: isLoanedOut ? 0.6 : 1,
        }}
      >
        <svg viewBox="0 0 100 100" style={{ width: "var(--shirt-w, 100%)", maxWidth: "110px", display: "block", overflow: "visible", filter: isSwapSource ? "drop-shadow(0 0 8px #FF1493)" : "drop-shadow(0 2px 3px rgba(0,0,0,0.5))" }} aria-label={`${name}, number ${number}`}>
          <path d={SHIRT_PATH} fill="#d6126f" stroke={isSwapSource ? "#FF69B4" : st.color} strokeWidth={isSwapSource ? 4 : 3} strokeLinejoin="round" />
          <text x="50" y="68" textAnchor="middle" fontSize="36" fontWeight="800" fill="#fff" fontFamily="'Bebas Neue', 'Inter', sans-serif">{number}</text>
        </svg>
        {/* Last name only, shown in full: wraps at spaces and after hyphens, and shrinks to fit its cell. */}
        <div style={{ width: "100%", marginTop: "4px", containerType: "inline-size" }} title={name}>
          <div style={{ color: "#fff", fontWeight: 700, textAlign: "center", lineHeight: 1.15, textShadow: "0 1px 3px rgba(0,0,0,0.9)", fontSize: `max(9px, min(var(--name-fs, min(1.4rem, 15cqw)), calc(88cqw / ${(longestPiece(label) * 0.62).toFixed(2)})))` }}>
            {label}
          </div>
        </div>
        {isLoanedOut && <div style={{ color: "#ffaa44", fontWeight: 700, fontSize: "1.1rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>On loan</div>}
        {isLoanedIn && <div style={{ color: "#ffaa44", fontWeight: 700, fontSize: "1.1rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>Loan in</div>}
        {isSwapSource && <div style={{ color: "#FF69B4", fontWeight: 700, fontSize: "1.1rem", textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>Swapping…</div>}
      </div>

      {/* Two icons pop up under the enlarged shirt: Swap and Edit */}
      {showIcons && (
        <div style={{ position: "absolute", left: "50%", top: "100%", transform: "translate(-50%, 34px)", display: "flex", gap: "12px", zIndex: 31 }}>
          {!isLoanedOut && (
            <button type="button" aria-label="Swap" title="Swap" onClick={(e) => { e.stopPropagation(); onSwap?.(player); }} style={shirtIconBtn}>
              <SwapIcon />
            </button>
          )}
          <button type="button" aria-label="Edit" title="Edit" onClick={(e) => { e.stopPropagation(); onReview?.(player); }} style={shirtIconBtn}>
            <EditIcon />
          </button>
        </div>
      )}
    </div>
  );
}

export default function SquadPlayerCard({
  player,            // the player, or null for an empty slot
  slotLabel,         // position label of the slot, e.g. "GK"
  variant = "slot",  // "slot" | "expired"
  now = Date.now(),
  expanded = false,
  swapActive = false,
  isSwapSource = false,
  onTap,             // (player|null) => void
  onSwap,            // (player) => void
  onReview,          // (player) => void
  vacantDisabled = false, // shirt variant: an empty slot that cannot be tapped
}) {
  if (variant === "shirt") {
    return (
      <ShirtCard
        player={player} slotLabel={slotLabel} now={now} expanded={expanded} swapActive={swapActive}
        isSwapSource={isSwapSource} vacantDisabled={vacantDisabled}
        onTap={onTap} onSwap={onSwap} onReview={onReview}
      />
    );
  }

  // ── Empty slot ──
  if (!player) {
    return (
      <div
        onClick={() => onTap?.(null)}
        style={{
          display: "flex", alignItems: "center", gap: "14px", padding: "14px 18px", minWidth: 0,
          background: swapActive ? "rgba(255,20,147,0.08)" : "rgba(255,255,255,0.02)",
          border: swapActive ? "1px dashed #FF1493" : "1px dashed rgba(255,255,255,0.12)",
          borderRadius: "14px", cursor: "pointer", transition: "all 0.2s",
        }}
      >
        <div style={{ width: "56px", height: "44px", flexShrink: 0, background: "rgba(255,255,255,0.04)", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.4)", fontWeight: 700, fontSize: "1.3rem" }}>
          {slotLabel}
        </div>
        <div style={{ flex: 1, color: swapActive ? "#FF69B4" : "rgba(255,255,255,0.25)", fontSize: "1.7rem" }}>
          {swapActive ? "Move here" : `Add ${slotLabel}`}
        </div>
        <span style={{ color: swapActive ? "#FF69B4" : "rgba(255,255,255,0.2)", fontSize: "2.2rem", flexShrink: 0 }}>{swapActive ? "⇄" : "+"}</span>
      </div>
    );
  }

  const status = getStatus(player, now);
  const st = STATUS_STYLE[status];
  const roleKey = player.squadRole && ROLE_STYLE[player.squadRole] ? player.squadRole : "rotation";
  const rs = ROLE_STYLE[roleKey];
  const isLoanedOut = player.loanStatus === "out";
  const isLoanedIn = player.loanStatus === "in";
  const isExpiredCard = variant === "expired";
  const left = status === "registered" ? daysLeft(player, now) : null;
  const showIcons = expanded && !swapActive && !isExpiredCard;

  return (
    <div
      style={{
        borderRadius: "14px", minWidth: 0, transition: "all 0.2s", cursor: "pointer",
        background: isSwapSource ? "rgba(255,20,147,0.14)" : isExpiredCard ? "rgba(255,153,51,0.05)" : "rgba(255,255,255,0.05)",
        border: isSwapSource ? "1px solid #FF1493" : `1px solid ${isExpiredCard ? "rgba(255,153,51,0.35)" : isLoanedOut ? "rgba(255,170,0,0.4)" : "rgba(255,255,255,0.1)"}`,
        boxShadow: isSwapSource ? "0 0 18px rgba(255,20,147,0.35)" : "none",
        opacity: isExpiredCard ? 0.85 : 1,
      }}
    >
      <div onClick={() => onTap?.(player)} style={{ display: "flex", alignItems: "center", gap: "14px", padding: "14px 18px", minWidth: 0 }}>
        {/* Squad number */}
        <div style={{ width: "56px", height: "44px", flexShrink: 0, background: "rgba(255,255,255,0.12)", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: "1.7rem" }}>
          {Number(player.squadNumber) > 0 ? player.squadNumber : "#"}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span style={{ color: "#fff", fontWeight: 700, fontSize: "1.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>
              {(player.name || "").trim() || "Unnamed player"}
            </span>
            {player.position && <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.5rem" }}>{player.position}</span>}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
            {/* Squad-role badge */}
            <span style={{ background: rs.bg, color: rs.color, borderRadius: "20px", padding: "2px 12px", fontSize: "1.3rem", fontWeight: 700 }}>
              {squadRoleLabel(roleKey)}
            </span>
            {/* Status label */}
            <span style={{ background: st.bg, color: st.color, border: `1px solid ${st.border}`, borderRadius: "20px", padding: "2px 12px", fontSize: "1.3rem", fontWeight: 700 }}>
              {STATUS_LABELS[status]}{left !== null ? ` · ${left}d left` : ""}
            </span>
          </div>

          {isLoanedOut && <div style={{ color: "#ffaa44", fontWeight: 700, fontSize: "1.4rem", marginTop: "6px" }}>🔁 On Loan to {player.loanClub || "..."}</div>}
          {isLoanedIn && <div style={{ color: "#ffaa44", fontWeight: 700, fontSize: "1.4rem", marginTop: "6px" }}>🔁 On Loan from {player.loanFrom || "..."}</div>}
        </div>

        {isSwapSource && <span style={{ color: "#FF69B4", fontSize: "1.4rem", fontWeight: 700, flexShrink: 0 }}>Swapping…</span>}
        {swapActive && !isSwapSource && <span style={{ color: "#FF69B4", fontSize: "2rem", flexShrink: 0 }}>⇄</span>}
      </div>

      {/* Two small icons: Swap and Review */}
      {showIcons && (
        <div style={{ display: "flex", gap: "12px", padding: "0 18px 14px", justifyContent: "flex-end" }}>
          {!isLoanedOut && (
            <button type="button" aria-label="Swap" title="Swap" onClick={(e) => { e.stopPropagation(); onSwap?.(player); }} style={iconBtn}>
              <SwapIcon />
            </button>
          )}
          <button type="button" aria-label="Review" title="Review" onClick={(e) => { e.stopPropagation(); onReview?.(player); }} style={iconBtn}>
            <ReviewIcon />
          </button>
        </div>
      )}
    </div>
  );
}
