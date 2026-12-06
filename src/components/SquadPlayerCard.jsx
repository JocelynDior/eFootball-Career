import { getStatus, STATUS_LABELS, daysLeft, squadRoleLabel } from "../utils/squadContracts";

// One player card: squad number, name, optional position, squad-role badge,
// status label and the loan labels that exist today.
// Tap the card to reveal two small icons: Swap and Review.
// While a swap is in progress (swapActive), a tap picks the second card.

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
}) {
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
