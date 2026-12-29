import { useState, useEffect } from "react";
import { db, PATHS } from "../firebase";
import { ref, onValue, push, update, get, remove, set, runTransaction } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import Navbar from "../components/Navbar";
import BackgroundVideo from "../components/BackgroundVideo";
import TabBar from "../components/TabBar";
import Modal from "../components/Modal";
import CountdownSlideshow from "../components/CountdownSlideshow";
import PlayerPopupModal from "../modals/PlayerPopupModal";
import AddPlayerModal from "../modals/AddPlayerModal";
import BuySellModal from "../modals/BuySell";
import AuctionBidModal from "../modals/AuctionBidModal";
import FreeAgentModal from "../modals/FreeAgentModal";
import { ReleaseClauseSearch, ReleaseClauseCards } from "../components/ReleaseClauses";
import BuyBackCards from "../components/BuyBackCards";
import { planMoves, planLoan, endLoan } from "../utils/playerMoves";
import { freeSlot, getWageBudgetInfo } from "../utils/squadContracts";
import InvestorTeams from "../components/InvestorTeams";
import { useBuyer } from "../hooks/useBuyer";
import { getClubColors } from "../utils/groq";
import { getTeamBalance } from "../utils/squadContracts";
import { checkTransferFits } from "../utils/budgets";
import { onCached } from "../utils/cache";
import { useNegotiations } from "../hooks/useNegotiations";

// ── Tab definitions ──────────────────────────────────────────────────────────
const MANAGER_TABS = [
  { id: "topTargets",   label: "TOP SIGNINGS" },
  { id: "freeAgents",   label: "FREE AGENTS" },
  { id: "auction",      label: "AUCTION" },
  { id: "negotiations", label: "NEGOTIATIONS" },
];

const ADMIN_TABS = [
  { id: "topTargets",   label: "TOP SIGNINGS" },
  { id: "freeAgents",   label: "FREE AGENTS" },
  { id: "auction",      label: "AUCTION" },
  { id: "negotiations", label: "NEGOTIATIONS" },
];

const MANAGER_DEFAULT_TAB = "topTargets";
const ADMIN_DEFAULT_TAB   = "topTargets";

const GLASS = {
  background: "rgba(255,255,255,0.04)",
  backdropFilter: "blur(12px)",
  WebkitBackdropFilter: "blur(12px)",
  border: "1px solid rgba(255,20,147,0.2)",
};

const inputStyle = {
  padding: "20px 24px",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,20,147,0.35)",
  borderRadius: "14px",
  color: "#fff",
  fontFamily: "inherit",
  fontSize: "1.2rem",
  outline: "none",
};

function formatAmt(n) {
  if (!n && n !== 0) return "€0";
  if (n >= 1_000_000_000) return `€${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `€${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `€${(n / 1_000).toFixed(0)}K`;
  return `€${Number(n).toLocaleString()}`;
}

function parseRaw(str) {
  if (!str && str !== 0) return 0;
  return Number(String(str).replace(/[^0-9.]/g, "")) || 0;
}

// An auction is open until it has been settled. A reopened (admin-reset) auction is open again.
const isAuctionOpen = (a) => !a.settled || !!a.adminReset;

// Newest first; open auctions before closed (SOLD) ones. Push keys are chronological, so they
// stand in for createdAt on any auction that predates that field.
function auctionOrder(a, b) {
  const aOpen = isAuctionOpen(a), bOpen = isAuctionOpen(b);
  if (aOpen !== bOpen) return aOpen ? -1 : 1;
  const at = a.createdAt || 0, bt = b.createdAt || 0;
  if (at !== bt) return bt - at;
  return String(b.id).localeCompare(String(a.id));
}

// ── Settle a single auction (called by admin Close All button) ───────────────
// Returns { status: "closed" | "skipped" | "insufficient" | "error", paymentSkipped?: boolean }.
// "insufficient" = the highest bidder's club cannot afford the bid, so the auction stays open.
// Safe to call twice / from two admins at once: the auction is "claimed" with a Firebase
// transaction on its settled flag, so only one caller can ever settle it, and every payment is
// stamped with the auction id and checked before it is written so nobody is charged twice.
async function settleAuction(player, playerId) {
  try {
    const cardRef = ref(db, `${PATHS.transfers}/auction/${playerId}`);
    const before = (await get(cardRef)).val();
    if (!before) return { status: "skipped" };
    const wasReopened = before.adminReset === true;

    // Transfer budget: the highest bid must fit in the winning club's budget (70% of its balance).
    // Checked BEFORE the claim, so a bid that does not fit leaves the auction open and charges nothing.
    // A deal already paid for (a retried or reopened auction) is not checked again.
    const preBidsData = (await get(ref(db, `${PATHS.transfers}/auction/${playerId}/bids`))).val();
    const preWinner = preBidsData
      ? Object.values(preBidsData).sort((a, b) => (b.bidAmountRaw || 0) - (a.bidAmountRaw || 0))[0]
      : null;
    if (preWinner?.fromClub && (preWinner.bidAmountRaw || 0) > 0) {
      const buyerTxs = Object.values((await get(ref(db, `career_team_management/${preWinner.fromClub}/finance/transactions`))).val() || {});
      const alreadyPaidByBuyer = buyerTxs.some(t =>
        t.auctionId === playerId ||
        (wasReopened && t.type === "expense" && t.category === "Player Purchase" && t.source === player.name && Number(t.amount) === Number(preWinner.bidAmountRaw))
      );
      if (!alreadyPaidByBuyer) {
        const buyerBalance = buyerTxs.reduce((sum, t) => (t?.type === "income" ? sum + (Number(t.amount) || 0) : sum - (Number(t?.amount) || 0)), 0);
        const fit = checkTransferFits(buyerBalance, preWinner.bidAmountRaw);
        if (!fit.ok) return { status: "insufficient", club: preWinner.fromClub, message: fit.message };
      }
    }

    // Claim: flips settled false → true exactly once. Already settled → aborted, nothing charged.
    const claim = await runTransaction(ref(db, `${PATHS.transfers}/auction/${playerId}/settled`), (v) => (v === true ? undefined : true));
    if (!claim.committed) return { status: "skipped" };

    const bidsSnap = await get(ref(db, `${PATHS.transfers}/auction/${playerId}/bids`));
    const bidsData = bidsSnap.val();
    if (!bidsData) {
      // No bids — just closed with no winner
      await update(cardRef, { adminReset: false, settledAt: Date.now() });
      return { status: "closed" };
    }

    const bids = Object.values(bidsData).sort((a, b) => (b.bidAmountRaw || 0) - (a.bidAmountRaw || 0));
    const winner = bids[0];
    if (!winner) { await update(cardRef, { adminReset: false, settledAt: Date.now() }); return { status: "closed" }; }

    await update(cardRef, {
      adminReset: false,
      settledAt: Date.now(),
      winnerId: winner.fromManagerUid,
      winnerClub: winner.fromClub,
      winnerName: winner.fromManagerName,
      winningBid: winner.bidAmountRaw,
    });

    const amt = winner.bidAmountRaw || 0;
    const now = new Date();
    const monthIndex = now.getMonth();
    const monthName = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][monthIndex];
    const year = now.getFullYear();
    const buyingClub = winner.fromClub;
    const sellingClub = player.club;
    const playerName = player.name;
    let paymentSkipped = false;

    // Has this auction already been paid? (stamped with auctionId; a reopened auction that was paid
    // before stamping existed is matched on category + player + amount)
    async function alreadyPaid(club, txType, category) {
      const snap = await get(ref(db, `career_team_management/${club}/finance/transactions`));
      return Object.values(snap.val() || {}).some(t =>
        t.auctionId === playerId ||
        (wasReopened && t.type === txType && t.category === category && t.source === playerName && Number(t.amount) === amt)
      );
    }

    if (buyingClub && amt > 0) {
      if (await alreadyPaid(buyingClub, "expense", "Player Purchase")) {
        paymentSkipped = true;
      } else {
        await push(ref(db, `career_team_management/${buyingClub}/finance/transactions`), {
          type: "expense", category: "Player Purchase",
          source: playerName, amount: amt, auctionId: playerId,
          month: monthName, monthIndex, year, createdAt: Date.now(),
        });
      }
    }
    if (sellingClub && amt > 0) {
      if (!(await alreadyPaid(sellingClub, "income", "Player Sales"))) {
        await push(ref(db, `career_team_management/${sellingClub}/finance/transactions`), {
          type: "income", category: "Player Sales",
          source: playerName, amount: amt, auctionId: playerId,
          month: monthName, monthIndex, year, createdAt: Date.now(),
        });
      }
    }

    const sellingSnap = await get(ref(db, `career_team_management/${sellingClub}/squad`));
    const sellingData = sellingSnap.val();
    if (sellingData) {
      for (const [key, p] of Object.entries(sellingData)) {
        if (p.name === playerName) {
          await remove(ref(db, `career_team_management/${sellingClub}/squad/${key}`));
          const { loanStatus, loanClub, loanFrom, ...cleanPlayer } = p;
          await push(ref(db, `career_team_management/${buyingClub}/squad`), cleanPlayer);
          break;
        }
      }
    }

    // The bids were also copied into the Negotiations tab. Close those cards so nobody can accept
    // one later and charge the buyer a second time.
    try {
      const negSnap = await get(ref(db, `${PATHS.transfers}/negotiations`));
      const negs = negSnap.val() || {};
      for (const [nid, n] of Object.entries(negs)) {
        if (n.type !== "auction" || n.playerId !== playerId || n.status !== "pending") continue;
        const won = n.fromManagerUid === winner.fromManagerUid && n.fromClub === winner.fromClub;
        await update(ref(db, `${PATHS.transfers}/negotiations/${nid}`), won ? { status: "accepted", acceptedAt: Date.now() } : { status: "rejected" });
      }
    } catch (e) { console.error("Auction negotiation cleanup error:", e); }

    return { status: "closed", paymentSkipped };
  } catch (e) {
    console.error("Auction settle error:", e);
    return { status: "error" };
  }
}

// ── Spinner ─────────────────────────────────────────────────────────────────
function TabSpinner() {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "80px 20px", gap: "20px" }}>
      <div style={{
        width: "52px", height: "52px",
        border: "4px solid rgba(255,20,147,0.15)",
        borderTop: "4px solid #FF1493",
        borderRadius: "50%",
        animation: "tmSpin 0.8s linear infinite",
      }} />
      <div style={{ color: "rgba(255,255,255,0.4)", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px" }}>
        LOADING...
      </div>
      <style>{`@keyframes tmSpin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function ShirtSVG({ clubName, playerName, squadNumber }) {
  const colors = getClubColors(clubName);
  const num = squadNumber || "?";
  const nameParts = (playerName || "").toUpperCase().split(" ");
  const displayName = nameParts[nameParts.length - 1] || "";
  return (
    <svg viewBox="0 0 200 220" xmlns="http://www.w3.org/2000/svg" style={{ width: "100%", height: "100%" }}>
      <defs>
        <linearGradient id={`sg-${num}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={colors.primary} />
          <stop offset="100%" stopColor={colors.secondary} stopOpacity="0.85" />
        </linearGradient>
      </defs>
      <path d="M 50 40 L 20 70 L 45 80 L 45 190 L 155 190 L 155 80 L 180 70 L 150 40 Q 130 30 115 38 Q 100 55 85 38 Q 70 30 50 40 Z"
        fill={`url(#sg-${num})`} />
      <text x="100" y="135" textAnchor="middle" fontFamily="'Bebas Neue', sans-serif"
        fontSize="52" fontWeight="900" fill={colors.text} opacity="0.95">{num}</text>
      <text x="100" y="172" textAnchor="middle" fontFamily="'Bebas Neue', sans-serif"
        fontSize="13" fontWeight="700" fill={colors.text} opacity="0.8" letterSpacing="2">
        {displayName.length > 10 ? displayName.slice(0, 10) + "…" : displayName}
      </text>
    </svg>
  );
}

function PlayerGridCard({ player, teamIcons, onClick }) {
  const clubLogo = teamIcons?.[player.club];
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,20,147,0.18)", borderRadius: "20px", overflow: "hidden", cursor: "pointer", transition: "all 0.25s", display: "flex", flexDirection: "column" }}
      onMouseOver={e => { e.currentTarget.style.background = "rgba(255,20,147,0.08)"; e.currentTarget.style.borderColor = "rgba(255,20,147,0.5)"; e.currentTarget.style.transform = "translateY(-4px)"; }}
      onMouseOut={e => { e.currentTarget.style.background = "rgba(255,255,255,0.04)"; e.currentTarget.style.borderColor = "rgba(255,20,147,0.18)"; e.currentTarget.style.transform = "translateY(0)"; }}
    >
      <div style={{ width: "100%", aspectRatio: "1/1", background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", position: "relative" }}>
        {player.imageUrl ? (
          <img src={player.imageUrl} alt={player.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <div style={{ width: "70%", height: "70%" }}>
            <ShirtSVG clubName={player.club} playerName={player.name} squadNumber={player.squadNumber} />
          </div>
        )}
        {player.overall && (
          <div style={{ position: "absolute", top: "10px", left: "10px", background: "rgba(255,20,147,0.9)", borderRadius: "8px", padding: "4px 10px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "1px" }}>
            OVR {player.overall}
          </div>
        )}
        {player.listedBy && (
          <div style={{ position: "absolute", top: "10px", right: "10px", background: "rgba(0,0,0,0.7)", borderRadius: "8px", padding: "4px 10px", color: "rgba(255,255,255,0.7)", fontSize: "0.7rem", fontWeight: 700 }}>
            by {player.listedBy}
          </div>
        )}
      </div>
      <div style={{ padding: "16px", flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
        <div style={{ color: "#fff", fontWeight: 800, fontSize: "2.2rem", lineHeight: 1.2 }}>{player.name}</div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {clubLogo ? <img src={clubLogo} alt={player.club} style={{ width: "20px", height: "20px", objectFit: "contain" }} /> : <span>⚽</span>}
          <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.8rem" }}>{player.club}</span>
        </div>
        <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "1px" }}>
          {player.value || player.price || "—"}
        </div>
        <button
          onClick={e => { e.stopPropagation(); onClick(); }}
          style={{ marginTop: "auto", padding: "12px", background: "rgba(255,20,147,0.12)", border: "1px solid rgba(255,20,147,0.4)", borderRadius: "12px", color: "#fff", fontWeight: 700, fontSize: "1.9rem", cursor: "pointer", transition: "all 0.2s" }}
          onMouseOver={e => { e.currentTarget.style.background = "#FF1493"; e.currentTarget.style.color = "#fff"; }}
          onMouseOut={e => { e.currentTarget.style.background = "rgba(255,20,147,0.12)"; e.currentTarget.style.color = "#fff"; }}
        >
          More Info →
        </button>
      </div>
    </div>
  );
}

// ── Auction card ─────────────────────────────────────────────────────────────
function AuctionGridCard({ player, onClick, bidCount }) {
  const isClosed = player.settled && !player.adminReset;
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", border: `1px solid ${isClosed ? "rgba(0,255,136,0.3)" : "rgba(255,20,147,0.18)"}`, borderRadius: "20px", overflow: "hidden", cursor: "pointer", transition: "all 0.25s", display: "flex", flexDirection: "column" }}
      onClick={onClick}
      onMouseOver={e => { e.currentTarget.style.background = "rgba(255,20,147,0.08)"; e.currentTarget.style.transform = "translateY(-4px)"; }}
      onMouseOut={e => { e.currentTarget.style.background = "rgba(255,255,255,0.04)"; e.currentTarget.style.transform = "translateY(0)"; }}
    >
      <div style={{ width: "100%", aspectRatio: "1/1", background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", position: "relative" }}>
        {player.imageUrl ? (
          <img src={player.imageUrl} alt={player.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <div style={{ width: "70%", height: "70%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "4rem" }}>⚽</div>
        )}
        {isClosed && (
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "4px", textShadow: "0 0 20px rgba(0,255,136,0.8)" }}>✅ SOLD</div>
          </div>
        )}
        {player.listedBy && (
          <div style={{ position: "absolute", top: "10px", right: "10px", background: "rgba(0,0,0,0.7)", borderRadius: "8px", padding: "4px 10px", color: "rgba(255,255,255,0.7)", fontSize: "0.7rem", fontWeight: 700 }}>
            by {player.listedBy}
          </div>
        )}
      </div>
      <div style={{ padding: "16px", flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
        <div style={{ color: "#fff", fontWeight: 800, fontSize: "2.2rem", lineHeight: 1.2 }}>{player.name}</div>
        <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1rem" }}>{player.club || "—"}</div>
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.9rem" }}>
          👥 Interested Managers: <span style={{ color: "#fff", fontWeight: 700 }}>{bidCount}</span>
        </div>
        {isClosed && (
          <div style={{ color: "#00ff88", fontWeight: 700, fontSize: "0.9rem" }}>🏆 Auction Closed</div>
        )}
      </div>
    </div>
  );
}

// ── Free agent card (same look as the auction card: a shirt, the name below) ─
function FreeAgentGridCard({ player, onClick }) {
  const priced = Number(player.wagePerSeason) > 0 && Number(player.value) > 0;
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,20,147,0.18)", borderRadius: "20px", overflow: "hidden", cursor: "pointer", transition: "all 0.25s", display: "flex", flexDirection: "column" }}
      onClick={onClick}
      onMouseOver={e => { e.currentTarget.style.background = "rgba(255,20,147,0.08)"; e.currentTarget.style.transform = "translateY(-4px)"; }}
      onMouseOut={e => { e.currentTarget.style.background = "rgba(255,255,255,0.04)"; e.currentTarget.style.transform = "translateY(0)"; }}
    >
      <div style={{ width: "100%", aspectRatio: "1/1", background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", position: "relative" }}>
        {player.imageUrl ? (
          <img src={player.imageUrl} alt={player.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <div style={{ width: "70%", height: "70%" }}>
            <ShirtSVG clubName={player.formerClub} playerName={player.name} squadNumber={player.squadNumber} />
          </div>
        )}
        <div style={{ position: "absolute", top: "10px", left: "10px", background: "rgba(255,20,147,0.9)", borderRadius: "8px", padding: "4px 10px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px" }}>
          FREE
        </div>
      </div>
      <div style={{ padding: "16px", flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
        <div style={{ color: "#fff", fontWeight: 800, fontSize: "2.2rem", lineHeight: 1.2 }}>{player.name}</div>
        {!priced && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1rem" }}>Waiting for the admin to set wage and value</div>}
      </div>
    </div>
  );
}

function NewAuctionCard({ onClick }) {
  return (
    <div
      onClick={onClick}
      style={{ background: "linear-gradient(135deg, #FF1493, #cc0077)", border: "2px solid rgba(255,20,147,0.6)", borderRadius: "20px", overflow: "hidden", cursor: "pointer", transition: "all 0.25s", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", aspectRatio: "1/1", minHeight: "260px", boxShadow: "0 4px 30px rgba(255,20,147,0.3)" }}
      onMouseOver={e => { e.currentTarget.style.transform = "translateY(-4px)"; e.currentTarget.style.boxShadow = "0 8px 40px rgba(255,20,147,0.5)"; }}
      onMouseOut={e => { e.currentTarget.style.transform = "translateY(0)"; e.currentTarget.style.boxShadow = "0 4px 30px rgba(255,20,147,0.3)"; }}
    >
      <div style={{ fontSize: "3.5rem", marginBottom: "12px" }}>➕</div>
      <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.8rem", letterSpacing: "3px", textAlign: "center" }}>ENTER NEW AUCTION</div>
    </div>
  );
}

function NewAuctionModal({ manager, onClose }) {
  const [form, setForm] = useState({ name: "", club: "", startingBid: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function set_(k, v) { setForm(prev => ({ ...prev, [k]: v })); }

  async function handleCreate() {
    if (!form.name || !form.club || !form.startingBid) { setError("Player name, club and opening bid are required."); return; }
    setSaving(true); setError("");
    try {
      await push(ref(db, `${PATHS.transfers}/auction`), {
        name: form.name, club: form.club,
        startingBid: parseRaw(form.startingBid),
        createdBy: manager?.username || "Admin", createdAt: Date.now(), settled: false,
      });
      onClose();
    } catch (e) { setError("Failed: " + e.message); }
    setSaving(false);
  }

  const field = (label, key, placeholder, type = "text") => (
    <div style={{ marginBottom: "16px" }}>
      <label style={{ color: "rgba(255,255,255,0.5)", fontSize: "1rem", display: "block", marginBottom: "6px", textTransform: "uppercase", letterSpacing: "1px" }}>{label}</label>
      <input type={type} value={form[key]} onChange={e => set_(key, e.target.value)} placeholder={placeholder} style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }} />
    </div>
  );

  return (
    <div style={{ fontFamily: "'Inter', sans-serif", maxWidth: "560px", margin: "0 auto" }}>
      <div style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3rem", letterSpacing: "3px", marginBottom: "6px" }}>🔨 NEW AUCTION</div>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1rem", marginBottom: "28px" }}>
        Created by: <span style={{ color: "#FF1493", fontWeight: 700 }}>{manager?.username || "Admin"}</span>
      </div>
      {field("Player Name", "name", "e.g. Lionel Messi")}
      {field("Club", "club", "e.g. Inter Miami")}
      {field("Opening Bid (€)", "startingBid", "e.g. 40000000", "number")}
      {error && <div style={{ color: "#ff6b6b", fontSize: "1rem", marginBottom: "16px", padding: "12px", background: "rgba(255,0,0,0.1)", borderRadius: "10px" }}>❌ {error}</div>}
      <div style={{ display: "flex", gap: "12px" }}>
        <button onClick={handleCreate} disabled={saving} style={{ flex: 2, padding: "18px", background: saving ? "rgba(255,20,147,0.3)" : "#FF1493", border: "none", borderRadius: "14px", color: "#fff", fontWeight: 700, fontSize: "1.1rem", cursor: saving ? "not-allowed" : "pointer" }}>
          {saving ? "Creating..." : "✅ Create Auction"}
        </button>
        <button onClick={onClose} style={{ flex: 1, padding: "18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "14px", color: "#fff", cursor: "pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

function ManagerAuctionRequestModal({ manager, onClose }) {
  const [form, setForm] = useState({ name: "", club: "", startingBid: "" });
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  function set_(k, v) { setForm(prev => ({ ...prev, [k]: v })); }

  async function handleSubmit() {
    if (!form.name || !form.club || !form.startingBid) { setError("Player name, club and opening bid are required."); return; }
    setSaving(true); setError("");
    try {
      await push(ref(db, `${PATHS.transfers}/auctionRequests`), {
        name: form.name, club: form.club,
        startingBid: parseRaw(form.startingBid),
        requestedBy: manager?.username || "Manager",
        requestedByUid: manager?.uid || "",
        createdAt: Date.now(), status: "pending",
      });
      setDone(true);
      setTimeout(onClose, 1500);
    } catch (e) { setError("Failed: " + e.message); }
    setSaving(false);
  }

  const field = (label, key, placeholder, type = "text") => (
    <div style={{ marginBottom: "16px" }}>
      <label style={{ color: "rgba(255,255,255,0.5)", fontSize: "1rem", display: "block", marginBottom: "6px", textTransform: "uppercase", letterSpacing: "1px" }}>{label}</label>
      <input type={type} value={form[key]} onChange={e => set_(key, e.target.value)} placeholder={placeholder} style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }} />
    </div>
  );

  return (
    <div style={{ fontFamily: "'Inter', sans-serif", maxWidth: "560px", margin: "0 auto" }}>
      <div style={{ color: "#ffaa44", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3rem", letterSpacing: "3px", marginBottom: "6px" }}>📋 REQUEST AUCTION</div>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1rem", marginBottom: "28px" }}>
        Requested by: <span style={{ color: "#ffaa44", fontWeight: 700 }}>{manager?.username || "Manager"}</span> · Pending admin approval
      </div>
      {done ? (
        <div style={{ textAlign: "center", padding: "40px", color: "#00ff88", fontWeight: 700, fontSize: "1.4rem", background: "rgba(0,255,136,0.08)", borderRadius: "16px" }}>
          ✅ Request submitted! Waiting for admin approval.
        </div>
      ) : (
        <>
          {field("Player Name", "name", "e.g. Lionel Messi")}
          {field("Club", "club", "e.g. Inter Miami")}
          {field("Opening Bid (€)", "startingBid", "e.g. 40000000", "number")}
          {error && <div style={{ color: "#ff6b6b", fontSize: "1rem", marginBottom: "16px", padding: "12px", background: "rgba(255,0,0,0.1)", borderRadius: "10px" }}>❌ {error}</div>}
          <div style={{ display: "flex", gap: "12px" }}>
            <button onClick={handleSubmit} disabled={saving} style={{ flex: 2, padding: "18px", background: saving ? "rgba(255,170,0,0.3)" : "#ffaa44", border: "none", borderRadius: "14px", color: "#000", fontWeight: 700, fontSize: "1.1rem", cursor: saving ? "not-allowed" : "pointer" }}>
              {saving ? "Submitting..." : "📋 Submit Request"}
            </button>
            <button onClick={onClose} style={{ flex: 1, padding: "18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "14px", color: "#fff", cursor: "pointer" }}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}

function AuctionDeadlineModal({ onClose }) {
  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("23:59");
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState(null);

  useEffect(() => {
    const unsub = onValue(ref(db, `${PATHS.globalSettings}/auctionDeadline`), snap => { setCurrent(snap.val()); });
    return () => unsub();
  }, []);

  async function handleSave() {
    if (!dateStr) return;
    setSaving(true);
    const ts = new Date(`${dateStr}T${timeStr || "23:59"}`).getTime();
    await set(ref(db, `${PATHS.globalSettings}/auctionDeadline`), ts);
    setSaving(false); onClose();
  }

  async function handleReset() {
    setSaving(true);
    await set(ref(db, `${PATHS.globalSettings}/auctionDeadline`), null);
    setSaving(false); onClose();
  }

  const currentLabel = current ? new Date(current).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Not set";

  return (
    <div style={{ fontFamily: "'Inter', sans-serif", maxWidth: "440px", margin: "0 auto" }}>
      <div style={{ color: "#ffaa44", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3rem", letterSpacing: "3px", marginBottom: "6px" }}>⏰ AUCTION DEADLINE</div>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1rem", marginBottom: "24px" }}>Current: <span style={{ color: "#fff", fontWeight: 700 }}>{currentLabel}</span></div>
      <div style={{ marginBottom: "16px" }}>
        <label style={{ color: "rgba(255,255,255,0.5)", fontSize: "1rem", display: "block", marginBottom: "6px", textTransform: "uppercase", letterSpacing: "1px" }}>Date</label>
        <input type="date" value={dateStr} onChange={e => setDateStr(e.target.value)} style={{ ...inputStyle, width: "100%", boxSizing: "border-box", colorScheme: "dark" }} />
      </div>
      <div style={{ marginBottom: "24px" }}>
        <label style={{ color: "rgba(255,255,255,0.5)", fontSize: "1rem", display: "block", marginBottom: "6px", textTransform: "uppercase", letterSpacing: "1px" }}>Time</label>
        <input type="time" value={timeStr} onChange={e => setTimeStr(e.target.value)} style={{ ...inputStyle, width: "100%", boxSizing: "border-box", colorScheme: "dark" }} />
      </div>
      <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
        <button onClick={handleSave} disabled={saving || !dateStr} style={{ flex: 2, padding: "18px", background: "#ffaa44", border: "none", borderRadius: "14px", color: "#000", fontWeight: 700, fontSize: "1.1rem", cursor: saving || !dateStr ? "not-allowed" : "pointer" }}>
          {saving ? "Saving..." : "✅ Set Deadline"}
        </button>
        <button onClick={handleReset} disabled={saving} style={{ flex: 1, padding: "18px", background: "rgba(255,0,0,0.15)", border: "1px solid rgba(255,0,0,0.3)", borderRadius: "14px", color: "#ff6b6b", fontWeight: 700, cursor: "pointer" }}>🗑️ Reset</button>
        <button onClick={onClose} style={{ flex: 1, padding: "18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "14px", color: "#fff", cursor: "pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

function formatDate(ts) {
  if (!ts) return null;
  return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// ── Contract details popup — full deal info for a negotiation or signing ──────
function ContractDetailsModal({ offer, onClose }) {
  if (!offer) return null;
  const amount = offer.offerAmount || offer.loanAmount || offer.bidAmount || null;
  const includedPlayers = offer.includedPlayers || [];
  const clauses = offer.clauses || [];

  const rows = [
    ["Sent By", offer.fromClub || offer.fromManagerName || "—"],
    ["Received By", offer.toClub || offer.playerClub || "—"],
    amount && [offer.type === "auction" ? "Winning Bid" : offer.type === "loan" ? "Loan Fee" : "Transfer Fee", amount],
    ["Date Sent", formatDate(offer.createdAt) || "—"],
    offer.status === "accepted" && ["Date Signed", formatDate(offer.acceptedAt) || "—"],
    offer.contractLength && ["Contract Length", offer.contractLength],
    offer.loanTerm && ["Loan Term", offer.loanTerm],
    offer.buyOptionClause && ["Buy Option", offer.buyOptionClause],
    offer.buyBackPrice && ["Buy-back Clause", offer.buyBackPrice],
    offer.callBack && ["Call-back Clause", "Yes"],
  ].filter(Boolean);

  return (
    <div style={{ fontFamily: "'Inter', sans-serif", maxWidth: "560px", margin: "0 auto" }}>
      <div style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px", marginBottom: "4px" }}>
        📄 CONTRACT DETAILS
      </div>
      <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "2.2rem", marginBottom: "22px" }}>{offer.playerName}</div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "20px" }}>
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "rgba(255,255,255,0.05)", borderRadius: "12px", padding: "12px 18px" }}>
            <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.7rem", textTransform: "uppercase", letterSpacing: "0.8px" }}>{label}</span>
            <span style={{ color: "#fff", fontWeight: 700, fontSize: "2rem", textAlign: "right" }}>{value}</span>
          </div>
        ))}
      </div>

      {includedPlayers.length > 0 && (
        <div style={{ marginBottom: "20px" }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.7rem", textTransform: "uppercase", letterSpacing: "0.8px", marginBottom: "8px" }}>Players Included In Deal</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
            {includedPlayers.map((p, i) => (
              <span key={i} style={{ background: "rgba(255,20,147,0.12)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "20px", padding: "6px 14px", color: "#fff", fontSize: "1.8rem" }}>{p.name || p}</span>
            ))}
          </div>
        </div>
      )}

      {clauses.length > 0 && (
        <div style={{ marginBottom: "20px" }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.7rem", textTransform: "uppercase", letterSpacing: "0.8px", marginBottom: "8px" }}>Add-Ons & Clauses</div>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {clauses.map((c, i) => (
              <div key={i} style={{ background: "rgba(255,255,255,0.05)", borderRadius: "10px", padding: "10px 16px" }}>
                <div style={{ color: "#FF1493", fontWeight: 700, fontSize: "1.8rem" }}>{c.type}</div>
                {c.detail && <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.8rem", marginTop: "2px" }}>{c.detail}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      <button onClick={onClose} style={{ width: "100%", padding: "14px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "12px", color: "#fff", cursor: "pointer", fontWeight: 700 }}>
        Close
      </button>
    </div>
  );
}


// ── Admin permanent delete: undo an accepted deal's money AND player move(s),
//    then remove the record. Pending/rejected/cancelled offers just get removed
//    (nothing was ever charged or moved for those). ──
async function moveSquadPlayer(fromClub, toClub, playerName) {
  if (!fromClub || !toClub || !playerName) return;
  await update(ref(db), await planMoves([{ from: fromClub, to: toClub, playerName }]));
}

async function reverseAndDeleteOffer(offer) {
  if (offer.status === "accepted") {
    const buyingClub = offer.fromClub;
    const sellingClub = offer.toClub || offer.playerClub;

    // Reverse the money: remove every transaction tagged with this deal, on both sides.
    for (const club of new Set([buyingClub, sellingClub, offer.swapPlayerClub].filter(Boolean))) {
      const snap = await get(ref(db, `career_team_management/${club}/finance/transactions`));
      const txs = snap.val() || {};
      for (const [key, t] of Object.entries(txs)) {
        if (t.negotiationId === offer.id) {
          await remove(ref(db, `career_team_management/${club}/finance/transactions/${key}`));
        }
      }
    }

    if (offer.investorId) await remove(ref(db, `career_investors/${offer.investorId}/transactions/neg_${offer.id}`));

    // Reverse the player move(s), sending each player back to where they came from.
    if (offer.type === "swap") {
      await moveSquadPlayer(sellingClub, offer.swapPlayerClub, offer.swapPlayerName);
      await moveSquadPlayer(buyingClub, sellingClub, offer.playerName);
    } else if (offer.type === "loan") {
      await endLoan(sellingClub, buyingClub, offer.playerName);
    } else if (offer.type === "buy") {
      await moveSquadPlayer(buyingClub, sellingClub, offer.playerName);
    } else if (offer.type === "freeAgent" && buyingClub) {
      // Free agent signing: the player came from nowhere, so just take them out of the squad again
      const sq = (await get(ref(db, `career_team_management/${buyingClub}/squad`))).val() || {};
      for (const [key, pl] of Object.entries(sq)) {
        if (pl.name === offer.playerName) { await remove(ref(db, `career_team_management/${buyingClub}/squad/${key}`)); break; }
      }
    }
  }
  await remove(ref(db, `${PATHS.transfers}/negotiations/${offer.id}`));
}

function NegotiationCard({ offer, isOwn, isAdmin, manager, managedClubs, windowOpen, onViewContract }) {
  // Who may answer: the selling club's manager, or its investor owner when it has no manager.
  const seller = offer.toClub || offer.playerClub;
  const sellsHere = manager?.role === "investor"
    ? !!managedClubs && manager.clubs.includes(seller) && !managedClubs.has(seller)
    : !!manager && (offer.toClub === manager.team || offer.playerClub === manager.team);
  const statusColors = { pending: "#ffaa44", accepted: "#00ff88", rejected: "#ff6b6b", cancelled: "#aaaaaa" };
  const statusColor = statusColors[offer.status] || "#ffaa44";
  const [processing, setProcessing] = useState(false);
  const [actionError, setActionError] = useState("");

  async function handleAccept() {
    setProcessing(true); setActionError("");
    try {
      const amt = Number((offer.offerAmount || offer.loanAmount || offer.bidAmount || "0").replace(/[^0-9.]/g, ""));
      const now = new Date();
      const monthIndex = now.getMonth();
      const monthName = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][monthIndex];
      const year = now.getFullYear();
      const buyingClub = offer.fromClub;
      const sellingClub = offer.toClub || offer.playerClub;

      // Free agent: admin approval adds the player straight to the manager's squad. No money moves.
      if (offer.type === "freeAgent") {
        if (!isAdmin) { setActionError("Only the admin can approve free agent signings."); setProcessing(false); return; }
        const squadSnap = await get(ref(db, `career_team_management/${buyingClub}/squad`));
        const squad = squadSnap.val() || {};
        const already = Object.values(squad).some(p => (p.name || "").toLowerCase() === (offer.playerName || "").toLowerCase());
        if (!already) {
          const slot = freeSlot((await getWageBudgetInfo(buyingClub)).players);
          if (!slot) { setActionError("That squad has no empty slot."); setProcessing(false); return; }
          await push(ref(db, `career_team_management/${buyingClub}/squad`), { name: offer.playerName, ...slot, signedAs: "freeAgent" });
        }
        await update(ref(db, `${PATHS.transfers}/negotiations/${offer.id}`), { status: "accepted", acceptedAt: Date.now() });
        setProcessing(false);
        return;
      }

      if (offer.type === "swap") {
        const due = Number((offer.cashAddOn || "0").replace(/[^0-9.]/g, ""));
        if (due > 0) {
          const fit = checkTransferFits(await getTeamBalance(buyingClub), due);
          if (!fit.ok) { setActionError(fit.message); setProcessing(false); return; }
        }
        // A two-way move, checked and written together.
        const swapWrites = await planMoves([
          { from: offer.swapPlayerClub, to: sellingClub, playerName: offer.swapPlayerName },
          { from: sellingClub, to: buyingClub, playerName: offer.playerName },
        ]);
        await update(ref(db), swapWrites);

        const cash = Number((offer.cashAddOn || "0").replace(/[^0-9.]/g, ""));
        if (cash > 0) {
          const source = `${offer.swapPlayerName} ⇄ ${offer.playerName}`;
          await push(ref(db, `career_team_management/${buyingClub}/finance/transactions`), {
            type: "expense", category: "Player Swap Cash", source, amount: cash, month: monthName, monthIndex, year, createdAt: Date.now(), negotiationId: offer.id,
          });
          await push(ref(db, `career_team_management/${sellingClub}/finance/transactions`), {
            type: "income", category: "Player Swap Cash", source: `${offer.swapPlayerName} ⇄ ${offer.playerName}`, amount: cash, month: monthName, monthIndex, year, createdAt: Date.now(), negotiationId: offer.id,
          });
        }
        await update(ref(db, `${PATHS.transfers}/negotiations/${offer.id}`), { status: "accepted", acceptedAt: Date.now() });
        setProcessing(false);
        return;
      }

      // Transfer budget: a buy, loan or auction deal must fit in the buyer's budget (70% of its balance),
      // read fresh at the moment the deal settles. Nothing is charged or moved if it does not.
      if (buyingClub && amt > 0) {
        const fit = checkTransferFits(await getTeamBalance(buyingClub), amt);
        if (!fit.ok) { setActionError(fit.message); setProcessing(false); return; }
      }

      // Check there is room before any money moves.
      const price = Number((offer.buyBackPrice || "").replace(/[^0-9.]/g, ""));
      const moveWrites = offer.type === "buy"
        ? await planMoves([{ from: sellingClub, to: buyingClub, playerName: offer.playerName, patch: price > 0 ? { buyBack: { club: sellingClub, price } } : {} }])
        : offer.type === "loan" ? await planLoan(sellingClub, buyingClub, offer.playerName, { callBack: !!offer.callBack })
        : {};

      if (buyingClub && amt > 0) {
        await push(ref(db, `career_team_management/${buyingClub}/finance/transactions`), {
          type: "expense", category: "Player Purchase", source: offer.playerName, amount: amt, month: monthName, monthIndex, year, createdAt: Date.now(), negotiationId: offer.id,
        });
      }
      if (sellingClub && amt > 0) {
        await push(ref(db, `career_team_management/${sellingClub}/finance/transactions`), {
          type: "income", category: "Player Sales", source: offer.playerName, amount: amt, month: monthName, monthIndex, year, createdAt: Date.now(), negotiationId: offer.id,
        });
      }

      if (Object.keys(moveWrites).length) await update(ref(db), moveWrites);
      await update(ref(db, `${PATHS.transfers}/negotiations/${offer.id}`), { status: "accepted", acceptedAt: Date.now() });
    } catch (e) { setActionError("Failed: " + e.message); }
    setProcessing(false);
  }

  async function handleReject() {
    setProcessing(true); setActionError("");
    try { await update(ref(db, `${PATHS.transfers}/negotiations/${offer.id}`), { status: "rejected" }); }
    catch (e) { setActionError("Failed: " + e.message); }
    setProcessing(false);
  }

  async function handleCancel() {
    setProcessing(true); setActionError("");
    try { await update(ref(db, `${PATHS.transfers}/negotiations/${offer.id}`), { status: "cancelled" }); }
    catch (e) { setActionError("Failed: " + e.message); }
    setProcessing(false);
  }

  async function handlePermanentDelete() {
    const warn = offer.status === "accepted"
      ? "Permanently delete this signing? This will reverse the money back to the sender, move the player(s) back, and remove this card. This cannot be undone."
      : "Permanently delete this offer? This cannot be undone.";
    if (!window.confirm(warn)) return;
    setProcessing(true); setActionError("");
    try { await reverseAndDeleteOffer(offer); }
    catch (e) { setActionError("Failed to delete: " + e.message); setProcessing(false); }
  }

  return (
    <div style={{ padding: "24px 28px", background: isOwn ? "rgba(255,20,147,0.1)" : "rgba(255,255,255,0.03)", border: `1px solid ${isOwn ? "rgba(255,20,147,0.4)" : "rgba(255,255,255,0.08)"}`, borderRadius: "20px", marginBottom: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "14px" }}>
        <div style={{ color: "#fff", fontWeight: 700, fontSize: offer.type === "swap" ? "1.8rem" : "2.6rem", lineHeight: 1.2 }}>
          {offer.type === "swap" ? <>{offer.swapPlayerName} <span style={{ color: "#44aaff" }}>⇄</span> {offer.playerName}</> : offer.playerName}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px" }}>
          <span style={{ background: offer.type === "buy" ? "rgba(255,20,147,0.2)" : offer.type === "loan" ? "rgba(0,150,255,0.2)" : offer.type === "swap" ? "rgba(68,170,255,0.2)" : offer.type === "freeAgent" ? "rgba(0,255,136,0.2)" : "rgba(255,170,0,0.2)", color: offer.type === "buy" ? "#FF1493" : offer.type === "loan" ? "#44aaff" : offer.type === "swap" ? "#44aaff" : offer.type === "freeAgent" ? "#00ff88" : "#ffaa44", padding: "10px 28px", borderRadius: "40px", fontSize: "1.8rem", fontWeight: 700, textTransform: "uppercase" }}>{offer.type === "freeAgent" ? "FREE AGENT" : offer.type}</span>
          <span style={{ background: `${statusColor}22`, color: statusColor, padding: "10px 28px", borderRadius: "40px", fontSize: "1.8rem", fontWeight: 700, textTransform: "uppercase" }}>{offer.status}</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
        {(offer.type === "swap" ? [
          ["From", offer.fromClub || offer.fromManagerName],
          ["To", offer.toClub || offer.playerClub || "—"],
          ["Cash Add-On", offer.cashAddOn || "None"],
          ["Date Sent", formatDate(offer.createdAt) || "—"],
        ] : [
          ["From", offer.fromClub || offer.fromManagerName],
          ["To", offer.toClub || offer.playerClub || "—"],
          [offer.type === "auction" ? "Bid" : offer.type === "loan" ? "Loan Fee" : "Offer", offer.type !== "freeAgent" ? (offer.offerAmount || offer.loanAmount || offer.bidAmount || "—") : "—"],
          ["Date Sent", formatDate(offer.createdAt) || "—"],
        ]).map(([label, value]) => (
          <div key={label} style={{ background: "rgba(255,255,255,0.05)", borderRadius: "12px", padding: "12px 16px" }}>
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.8px", marginBottom: "4px" }}>{label}</div>
            <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.1rem" }}>{value || "—"}</div>
          </div>
        ))}
      </div>
      {(offer.buyBackPrice || offer.callBack) && (
        <div style={{ marginTop: "12px", color: "#fff", fontWeight: 700, fontSize: "1.1rem" }}>
          {offer.buyBackPrice ? `Buy-back clause: ${offer.buyBackPrice}` : "Call-back clause included"}
        </div>
      )}
      <button
        onClick={() => onViewContract && onViewContract(offer)}
        style={{ width: "100%", marginTop: "12px", padding: "12px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "12px", color: "rgba(255,255,255,0.7)", fontWeight: 700, fontSize: "0.9rem", textAlign: "center", cursor: "pointer" }}
      >
        📄 View Contract
      </button>
      {isOwn && <div style={{ marginTop: "10px", color: "#fff", fontSize: "0.9rem", fontWeight: 700 }}>YOUR OFFER</div>}
      {isOwn && offer.status === "pending" && (windowOpen || offer.type === "freeAgent") && (
        <div style={{ marginTop: "14px" }}>
          <button onClick={handleCancel} disabled={processing} style={{ width: "100%", padding: "12px", background: "rgba(170,170,170,0.12)", border: "1px solid rgba(170,170,170,0.4)", borderRadius: "12px", color: "#aaa", fontWeight: 700, fontSize: "1rem", cursor: processing ? "not-allowed" : "pointer" }}>
            {processing ? "Cancelling..." : "🚫 Cancel Bid"}
          </button>
        </div>
      )}
      {offer.type === "freeAgent" && offer.status === "pending" && !isAdmin && (
        <div style={{ marginTop: "12px", color: "#FF1493", fontSize: "0.95rem", fontWeight: 700 }}>⏳ Awaiting admin approval</div>
      )}
      {(offer.type === "freeAgent"
        ? isAdmin
        : (isAdmin || (sellsHere && offer.fromClub !== seller))
      ) && offer.status === "pending" && (windowOpen || offer.type === "freeAgent") && (
        <div style={{ display: "flex", gap: "12px", marginTop: "16px" }}>
          <button onClick={handleAccept} disabled={processing} style={{ flex: 1, padding: "12px", background: processing ? "rgba(0,204,102,0.2)" : "#00cc66", border: "none", borderRadius: "12px", color: "#fff", fontWeight: 700, fontSize: "1rem", cursor: processing ? "not-allowed" : "pointer" }}>
            {processing ? "Processing..." : "✅ Accept"}
          </button>
          <button onClick={handleReject} disabled={processing} style={{ flex: 1, padding: "12px", background: processing ? "rgba(255,68,68,0.2)" : "rgba(255,68,68,0.8)", border: "none", borderRadius: "12px", color: "#fff", fontWeight: 700, fontSize: "1rem", cursor: processing ? "not-allowed" : "pointer" }}>
            ❌ Reject
          </button>
        </div>
      )}
      {isAdmin && (
        <button onClick={handlePermanentDelete} disabled={processing} style={{ width: "100%", marginTop: "10px", padding: "10px", background: "rgba(255,50,50,0.08)", border: "1px solid rgba(255,50,50,0.3)", borderRadius: "12px", color: "#ff6b6b", fontWeight: 700, fontSize: "0.85rem", cursor: processing ? "not-allowed" : "pointer" }}>
          {processing ? "Working..." : "🗑️ Delete Permanently"}
        </button>
      )}
      {actionError && <div style={{ color: "#ff6b6b", fontSize: "0.9rem", marginTop: "10px", padding: "10px", background: "rgba(255,0,0,0.1)", borderRadius: "10px" }}>{actionError}</div>}
    </div>
  );
}

// ── Signing card ─────────────────────────────────────────────────────────────
function SigningCard({ offer, isAdmin, onViewContract }) {
  const [processing, setProcessing] = useState(false);
  const [actionError, setActionError] = useState("");

  async function handlePermanentDelete() {
    if (!window.confirm("Permanently delete this signing? This will reverse the money back to the sender, move the player(s) back, and remove this card. This cannot be undone.")) return;
    setProcessing(true); setActionError("");
    try { await reverseAndDeleteOffer(offer); }
    catch (e) { setActionError("Failed to delete: " + e.message); setProcessing(false); }
  }

  const typeColor = offer.type === "buy" ? "#FF1493" : offer.type === "loan" ? "#44aaff" : offer.type === "freeAgent" ? "#00ff88" : "#ffaa44";
  const typeBg   = offer.type === "buy" ? "rgba(255,20,147,0.2)" : offer.type === "loan" ? "rgba(0,150,255,0.2)" : offer.type === "freeAgent" ? "rgba(0,255,136,0.2)" : "rgba(255,170,0,0.2)";

  const details = [
    ["From", offer.fromClub || offer.fromManagerName],
    ["To",   offer.toClub || offer.playerClub || "—"],
    [offer.type === "loan" ? "Loan Fee" : "Transfer Fee", offer.type !== "freeAgent" ? (offer.offerAmount || offer.loanAmount || offer.bidAmount || "—") : "—"],
    ["Date Signed", formatDate(offer.acceptedAt) || "—"],
  ];

  return (
    <div style={{ padding: "24px 28px", background: "rgba(0,255,136,0.06)", border: "1px solid rgba(0,255,136,0.2)", borderRadius: "20px", marginBottom: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "14px" }}>
        <div style={{ color: "#fff", fontWeight: 700, fontSize: "2.6rem", lineHeight: 1.1 }}>{offer.playerName}</div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px" }}>
          <span style={{ background: typeBg, color: typeColor, padding: "10px 28px", borderRadius: "40px", fontSize: "1.8rem", fontWeight: 700, textTransform: "uppercase" }}>
            {offer.type === "freeAgent" ? "FREE AGENT" : offer.type}
          </span>
          <span style={{ background: "rgba(0,255,136,0.15)", color: "#00ff88", padding: "10px 28px", borderRadius: "40px", fontSize: "1.8rem", fontWeight: 700 }}>
            ✅ SIGNED
          </span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
        {details.map(([label, value]) => (
          <div key={label} style={{ background: "rgba(255,255,255,0.05)", borderRadius: "12px", padding: "12px 16px" }}>
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.8px", marginBottom: "4px" }}>{label}</div>
            <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.1rem" }}>{value || "—"}</div>
          </div>
        ))}
      </div>
      {(offer.buyBackPrice || offer.callBack) && (
        <div style={{ marginTop: "12px", color: "#fff", fontWeight: 700, fontSize: "1.1rem" }}>
          {offer.buyBackPrice ? `Buy-back clause: ${offer.buyBackPrice}` : "Call-back clause included"}
        </div>
      )}
      <button
        onClick={() => onViewContract && onViewContract(offer)}
        style={{ width: "100%", marginTop: "12px", padding: "12px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "12px", color: "rgba(255,255,255,0.7)", fontWeight: 700, fontSize: "0.9rem", textAlign: "center", cursor: "pointer" }}
      >
        📄 View Contract
      </button>
      {isAdmin && (
        <button onClick={handlePermanentDelete} disabled={processing} style={{ width: "100%", marginTop: "10px", padding: "10px", background: "rgba(255,50,50,0.08)", border: "1px solid rgba(255,50,50,0.3)", borderRadius: "12px", color: "#ff6b6b", fontWeight: 700, fontSize: "0.85rem", cursor: processing ? "not-allowed" : "pointer" }}>
          {processing ? "Working..." : "🗑️ Delete Permanently"}
        </button>
      )}
      {actionError && <div style={{ color: "#ff6b6b", fontSize: "0.9rem", marginTop: "10px", padding: "10px", background: "rgba(255,0,0,0.1)", borderRadius: "10px" }}>{actionError}</div>}
    </div>
  );
}

// ── Filter & Sort Bar ────────────────────────────────────────────────────────
function FilterSortBar({ filterName, setFilterName, filterClub, setFilterClub, filterTypes, setFilterTypes, sortBy, setSortBy, clubOptions, showAuctionChip }) {
  // "freeagent" is the lower-cased form of the stored offer type "freeAgent"
  // (applyFilters compares against offer.type.toLowerCase()).
  const TYPE_CHIPS = showAuctionChip
    ? [{ id: "buy", label: "BUY" }, { id: "loan", label: "LOAN" }, { id: "freeagent", label: "FREE AGENTS" }, { id: "auction", label: "AUCTION" }]
    : [{ id: "buy", label: "BUY" }, { id: "loan", label: "LOAN" }, { id: "freeagent", label: "FREE AGENTS" }];

  const SORT_OPTIONS = [
    { id: "latest",  label: "Latest First" },
    { id: "earliest", label: "Earliest First" },
    { id: "highest", label: "Highest Amount" },
    { id: "lowest",  label: "Lowest Amount" },
  ];

  function toggleType(id) {
    setFilterTypes(prev =>
      prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id]
    );
  }

  const chipActive = (id) => filterTypes.includes(id);

  return (
    <div style={{ marginBottom: "24px", display: "flex", flexDirection: "column", gap: "18px" }}>
      <div style={{ display: "flex", gap: "14px", flexWrap: "wrap" }}>
        <input
          type="text"
          placeholder="🔍 Search by player name..."
          value={filterName}
          onChange={e => setFilterName(e.target.value)}
          style={{
            flex: "1 1 220px",
            padding: "20px 28px",
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,20,147,0.35)",
            borderRadius: "14px",
            color: "#fff",
            fontFamily: "inherit",
            fontSize: "1.4rem",
            outline: "none",
          }}
        />
        <select
          value={filterClub}
          onChange={e => setFilterClub(e.target.value)}
          style={{
            flex: "1 1 200px",
            padding: "20px 28px",
            background: "rgba(20,0,30,0.95)",
            border: "1px solid rgba(255,20,147,0.35)",
            borderRadius: "14px",
            color: filterClub ? "#fff" : "rgba(255,255,255,0.4)",
            fontFamily: "inherit",
            fontSize: "1.4rem",
            outline: "none",
            cursor: "pointer",
          }}
        >
          <option value="">All Clubs</option>
          {clubOptions.map(club => (
            <option key={club} value={club}>{club}</option>
          ))}
        </select>
      </div>

      <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: "20px", flexWrap: "wrap" }}>
          {TYPE_CHIPS.map(chip => (
            <button
              key={chip.id}
              onClick={() => toggleType(chip.id)}
              style={{
                padding: "32px 72px",
                borderRadius: "60px",
                border: chipActive(chip.id)
                  ? "1px solid rgba(255,20,147,0.9)"
                  : "1px solid rgba(255,255,255,0.15)",
                background: chipActive(chip.id)
                  ? "rgba(255,20,147,0.25)"
                  : "rgba(255,255,255,0.05)",
                color: chipActive(chip.id) ? "#FF1493" : "rgba(255,255,255,0.5)",
                fontWeight: 700,
                fontSize: "2.6rem",
                letterSpacing: "2px",
                cursor: "pointer",
                transition: "all 0.18s",
              }}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <select
          value={sortBy}
          onChange={e => setSortBy(e.target.value)}
          style={{
            padding: "16px 28px",
            background: "rgba(20,0,30,0.95)",
            border: "1px solid rgba(255,20,147,0.35)",
            borderRadius: "14px",
            color: "#fff",
            fontFamily: "inherit",
            fontSize: "1.3rem",
            outline: "none",
            cursor: "pointer",
          }}
        >
          {SORT_OPTIONS.map(opt => (
            <option key={opt.id} value={opt.id}>{opt.label}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

// ── Main page ────────────────────────────────────────────────────────────────
export default function TransferMarketPage() {
  const { isAdmin, investor, teamIconsCache } = useAdmin();
  const manager = useBuyer();
  // An investor needs a team selected before he can send anything.
  function openClause() {
    if (investor && !manager?.team) { alert("Add a football club to an investor's assets first."); return; }
    setShowClause(true);
  }

  function openBuySell(mode) {
    if (investor && !manager?.team) { alert("Add a football club to an investor's assets first."); return; }
    setBuySellMode(mode);
    setShowBuySellModal(true);
  }

  const TABS = isAdmin ? ADMIN_TABS : MANAGER_TABS;
  const [tab, setTab] = useState(isAdmin ? ADMIN_DEFAULT_TAB : MANAGER_DEFAULT_TAB);

  const [playersLoaded, setPlayersLoaded] = useState({ topTargets: false, freeAgents: false, auction: false });
  const [showOlder, setShowOlder] = useState(false);
  const [showClause, setShowClause] = useState(false);
  const [managedClubs, setManagedClubs] = useState(null);
  useEffect(() => onValue(ref(db, PATHS.accounts), snap => {
    setManagedClubs(new Set(Object.values(snap.val() || {}).filter(a => a.role === "manager" && a.team).map(a => a.team)));
  }), []);

  const [players, setPlayers]           = useState({});
  const [auctionBids, setAuctionBids]   = useState({});
  const [countdowns, setCountdowns]     = useState([]);
  const [headlineImage, setHeadlineImage] = useState("");
  const [transferSlides, setTransferSlides] = useState([]);
  const [teamIcons, setTeamIcons]       = useState({});
  const [windowOpen, setWindowOpen]     = useState(true);

  const [filterName, setFilterName]   = useState("");
  const [topTargetsSearch, setTopTargetsSearch] = useState("");
  const [filterClub, setFilterClub]   = useState("");
  const [filterTypes, setFilterTypes] = useState([]);
  const [sortBy, setSortBy]           = useState("latest");

  // Searching, filtering or sorting looks through every saved offer, not just the recent ones.
  const needAll = showOlder || !!(filterName || filterClub || filterTypes.length || topTargetsSearch.trim()) || sortBy !== "latest";
  const { list: negotiations, loaded: negsLoaded, complete: allNegsLoaded } = useNegotiations(needAll);

  const [selectedPlayer, setSelectedPlayer]     = useState(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState(null);
  const [showAddModal, setShowAddModal]         = useState(false);
  const [editingPlayer, setEditingPlayer]       = useState(null);
  const [showBuySellModal, setShowBuySellModal] = useState(false);
  const [buySellMode, setBuySellMode]           = useState("buy");
  const [showNewAuction, setShowNewAuction]     = useState(false);
  const [showDeadlineModal, setShowDeadlineModal] = useState(false);
  const [selectedAuction, setSelectedAuction]   = useState(null);
  const [selectedAuctionId, setSelectedAuctionId] = useState(null);
  const [visibleCount, setVisibleCount]         = useState(12);
  const [auctionSearch, setAuctionSearch]       = useState("");
  const [auctionRequests, setAuctionRequests]   = useState([]);
  const [showRequestAuction, setShowRequestAuction] = useState(false);
  const [viewingContract, setViewingContract] = useState(null);
  const [selectedFreeAgent, setSelectedFreeAgent] = useState(null);
  const [freeAgentSearch, setFreeAgentSearch] = useState("");

  // Admin close-all auctions state
  const [closingAllAuctions, setClosingAllAuctions] = useState(false);
  const [closeAllMsg, setCloseAllMsg] = useState("");

  useEffect(() => {
    const playerTabs = ["topTargets", "freeAgents", "auction"];
    const unsubs = playerTabs.map(t =>
      onCached(ref(db, `${PATHS.transfers}/${t}`), snap => {
        const data = snap.val();
        setPlayers(prev => ({ ...prev, [t]: data ? Object.entries(data).map(([k, v]) => ({ id: k, ...v })) : [] }));
        setPlayersLoaded(prev => ({ ...prev, [t]: true }));
      })
    );
    const cdUnsub = onCached(ref(db, `${PATHS.globalSettings}/transferCountdowns`), snap => {
      const data = snap.val();
      setCountdowns(data ? Object.entries(data).map(([k, v]) => ({ id: k, ...v })) : []);
    });
    const slidesUnsub = onCached(ref(db, "career_global_settings/transferSlides"), snap => {
      const data = snap.val();
      if (data) {
        const list = Object.values(data).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setTransferSlides(list);
        setHeadlineImage(list[0]?.imageUrl || "");
      }
    });
    const iconsUnsub = onCached(ref(db, `${PATHS.teamIcons}`), snap => {
      if (snap.val()) setTeamIcons(snap.val());
    });
    const winUnsub = onValue(ref(db, `${PATHS.globalSettings}/transferWindowOpen`), snap => {
      const val = snap.val();
      setWindowOpen(val === null || val === undefined ? true : !!val);
    });
    const reqUnsub = onCached(ref(db, `${PATHS.transfers}/auctionRequests`), snap => {
      const data = snap.val();
      setAuctionRequests(data ? Object.entries(data).map(([k, v]) => ({ id: k, ...v })) : []);
    });
    return () => { unsubs.forEach(u => u()); cdUnsub(); slidesUnsub(); iconsUnsub(); winUnsub(); reqUnsub(); };
  }, []);

  useEffect(() => {
    const auctionPlayers = players.auction || [];
    if (auctionPlayers.length === 0) return;
    const unsubs = auctionPlayers.map(p =>
      onCached(ref(db, `${PATHS.transfers}/auction/${p.id}/bids`), snap => {
        const data = snap.val();
        const bids = data ? Object.values(data) : [];
        const uniqueManagers = [...new Set(bids.map(b => b.fromClub || b.fromManagerUid))].length;
        setAuctionBids(prev => ({ ...prev, [p.id]: uniqueManagers }));
      })
    );
    return () => unsubs.forEach(u => u());
  }, [players.auction]);

  // ── Admin: Close All Auctions ────────────────────────────────────────────
  async function handleCloseAllAuctions() {
    if (!window.confirm("Close all OPEN auctions now? The highest bidder on each open auction will be declared the winner. Auctions already marked SOLD are never charged again.")) return;
    setClosingAllAuctions(true);
    setCloseAllMsg("");
    try {
      const open = (players.auction || []).filter(isAuctionOpen);
      if (open.length === 0) {
        setCloseAllMsg("⚠️ No open auctions to close.");
        setClosingAllAuctions(false);
        return;
      }
      let closed = 0, skipped = 0, failed = 0;
      const blocked = []; // winning bids the buyer cannot afford: auction left open, nothing charged
      // One at a time (not in parallel) so payments are written in a predictable order
      for (const p of open) {
        const r = await settleAuction(p, p.id);
        if (r.status === "closed") closed++;
        else if (r.status === "error") failed++;
        else if (r.status === "insufficient") blocked.push(`${p.name} (${r.club})`);
        else skipped++;
      }
      setCloseAllMsg(
        `✅ ${closed} auction${closed !== 1 ? "s" : ""} closed.` +
        (skipped ? ` ${skipped} already closed — skipped, not charged again.` : "") +
        (failed ? ` ⚠️ ${failed} failed — check and retry.` : "") +
        (blocked.length ? ` ⚠️ Not closed, insufficient funds for the winning bid: ${blocked.join(", ")}. Cancel that bid in the auction, then close again.` : "")
      );
      setTimeout(() => setCloseAllMsg(""), blocked.length ? 15000 : 6000);
    } catch (e) {
      setCloseAllMsg("❌ Failed: " + e.message);
    }
    setClosingAllAuctions(false);
  }

  // ── Admin: Delete auction request ────────────────────────────────────────
  async function handleDeleteAuctionRequest(reqId) {
    if (!window.confirm("Delete this auction request?")) return;
    try {
      await remove(ref(db, `${PATHS.transfers}/auctionRequests/${reqId}`));
    } catch (e) { console.error("Delete request error:", e); }
  }

  // ── Derived data ────────────────────────────────────────────────────────────
  function offerAmount(offer) {
    const raw = offer.offerAmount || offer.loanAmount || offer.bidAmount || "0";
    return Number(String(raw).replace(/[^0-9.]/g, "")) || 0;
  }

  function applySort(arr, sort) {
    return [...arr].sort((a, b) => {
      if (sort === "latest")   return (b.createdAt || 0) - (a.createdAt || 0);
      if (sort === "earliest") return (a.createdAt || 0) - (b.createdAt || 0);
      if (sort === "highest")  return offerAmount(b) - offerAmount(a);
      if (sort === "lowest")   return offerAmount(a) - offerAmount(b);
      return 0;
    });
  }

  function applyFilters(arr) {
    return arr.filter(offer => {
      if (filterName) {
        const q = filterName.toLowerCase();
        if (!(offer.playerName || "").toLowerCase().includes(q)) return false;
      }
      if (filterClub) {
        const clubs = [offer.fromClub, offer.toClub, offer.playerClub, offer.fromManagerName].map(c => (c || "").toLowerCase());
        if (!clubs.some(c => c === filterClub.toLowerCase())) return false;
      }
      if (filterTypes.length > 0) {
        if (!filterTypes.includes((offer.type || "").toLowerCase())) return false;
      }
      return true;
    });
  }

  function extractClubs(arr) {
    const set = new Set();
    arr.forEach(offer => {
      [offer.fromClub, offer.toClub, offer.playerClub].forEach(c => { if (c) set.add(c); });
    });
    return [...set].sort();
  }

  const allAcceptedSignings = negotiations.filter(n => n.status === "accepted");

  // Top Targets search → most recent signing that matches the typed name, so the
  // manager can see which club currently has that player before sending an offer.
  const topTargetsQuery = topTargetsSearch.trim().toLowerCase();
  const topTargetsMatches = topTargetsQuery
    ? allAcceptedSignings
        .filter(n => (n.playerName || "").toLowerCase().includes(topTargetsQuery))
        .sort((a, b) => (b.acceptedAt || 0) - (a.acceptedAt || 0))
    : [];
  const topTargetsLatestMatch = topTargetsMatches[0] || null;

  const negsClubOptions       = [...new Set([...extractClubs(negotiations), ...(managedClubs || [])])].sort();
  const filteredNegotiations  = applySort(applyFilters(negotiations), sortBy);

  // Cards the admin has placed (an `order` number) come first, in that order.
  // Everything else follows, most valuable first (the original behaviour).
  const hasOrder = p => p.order !== undefined && p.order !== null && p.order !== "" && Number.isFinite(Number(p.order));
  const currentTabPlayers = [...(players[tab] || [])].sort((a, b) => {
    if (hasOrder(a) && hasOrder(b)) return Number(a.order) - Number(b.order);
    if (hasOrder(a)) return -1;
    if (hasOrder(b)) return 1;
    const av = Number(String(a.value || a.price || "").replace(/[^0-9]/g, "") || 0);
    const bv = Number(String(b.value || b.price || "").replace(/[^0-9]/g, "") || 0);
    return bv - av;
  });

  // Free agents: the most recently released come first.
  const freeAgentList = [...(players.freeAgents || [])].sort((a, b) => (Number(b.releasedAt) || 0) - (Number(a.releasedAt) || 0));

  const visiblePlayers    = currentTabPlayers.slice(0, visibleCount);
  const hasMore           = currentTabPlayers.length > visibleCount;
  const mergedIcons       = { ...teamIconsCache, ...teamIcons };

  async function handleDeletePlayer(playerId) {
    if (!isAdmin || !tab || tab === "negotiations") return;
    try { await remove(ref(db, `${PATHS.transfers}/${tab}/${playerId}`)); }
    catch (e) { console.error("Delete failed:", e); }
  }

  // Move a card to position `newPos` (1 = first). Every card gets a fresh order number
  // in one write, so the list is always clean: 1, 2, 3 …
  async function moveToPosition(playerId, newPos) {
    if (!isAdmin || !tab) return;
    const ids = currentTabPlayers.map(p => p.id);
    const from = ids.indexOf(playerId);
    if (from < 0) return;
    const to = Math.min(Math.max(1, Math.round(newPos)), ids.length) - 1;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    const updates = {};
    ids.forEach((id, i) => { updates[`${PATHS.transfers}/${tab}/${id}/order`] = i + 1; });
    try { await update(ref(db), updates); }
    catch (e) { console.error("Reorder failed:", e); alert("Could not change the order: " + e.message); }
  }

  const tabLoading = tab === "negotiations" ? !negsLoaded : !playersLoaded[tab];

  function handleTabChange(nextTab) {
    setTab(nextTab);
    setVisibleCount(12);
    setFilterName("");
    setFilterClub("");
    setFilterTypes([]);
    setSortBy("latest");
  }

  return (
    <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif", position: "relative" }}>
      <BackgroundVideo />
      <Navbar
        extraActions={
          <div style={{ display: "flex", gap: "10px" }}>
            {isAdmin && (
              <>
                <button onClick={() => setShowAddModal(true)} style={{ padding: "10px 18px", background: "#FF1493", border: "none", borderRadius: "10px", color: "#fff", fontWeight: 700, cursor: "pointer", fontSize: "0.95rem" }}>
                  ➕ Add Player
                </button>
                <button onClick={() => setShowDeadlineModal(true)} style={{ padding: "10px 18px", background: "rgba(255,170,0,0.15)", border: "1px solid rgba(255,170,0,0.4)", borderRadius: "10px", color: "#ffaa44", fontWeight: 700, cursor: "pointer", fontSize: "0.95rem" }}>
                  ⏰ Auction Deadline
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Transfer window closed banner */}
      {!windowOpen && (
        <div style={{ background: "rgba(255,68,68,0.12)", borderBottom: "1px solid rgba(255,68,68,0.3)", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "center", gap: "12px" }}>
          <span style={{ fontSize: "1.4rem" }}>🔒</span>
          <span style={{ color: "#ff6b6b", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px" }}>TRANSFER WINDOW CLOSED — No new bids or offers can be submitted (Free Agent requests are still open)</span>
        </div>
      )}

      {headlineImage ? (
        <div style={{ position: "relative", width: "100%", aspectRatio: "16/7", overflow: "hidden" }}>
          <img src={headlineImage} alt="Transfer Window" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: "60%", background: "linear-gradient(to top, rgba(0,0,20,0.75), transparent)", pointerEvents: "none" }} />
          <div style={{ position: "absolute", bottom: "20px", left: "20px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "3px", textShadow: "0 2px 12px rgba(0,0,0,0.8)" }}>
            💸 Transfer Window
          </div>
        </div>
      ) : (
        <div style={{ width: "100%", aspectRatio: "16/7", background: "rgba(255,20,147,0.04)", border: "1px solid rgba(255,20,147,0.1)", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: "12px" }}>
          <span style={{ fontSize: "3rem" }}>🖼️</span>
          <span style={{ color: "rgba(255,255,255,0.3)", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.2rem", letterSpacing: "2px" }}>Transfer Window Image</span>
        </div>
      )}

      {/* Bottom padding must clear the fixed 128px BottomNavBar so the last row's
          edit / move buttons stay tappable. */}
      <div style={{ padding: "24px 20px calc(240px + env(safe-area-inset-bottom, 0px))" }}>
        {/* ── Buy / Loan / Swap / Free Agent buttons — managers only.
            Buy / Loan / Swap need an open window; Free Agent is always available (admin approves). ── */}
        {investor && !isAdmin && <InvestorTeams buyer={manager} />}
        {!isAdmin && (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "20px" }}>
            {windowOpen && (
              <>
                <div style={{ display: "flex", gap: "12px" }}>
                  <button
                    onClick={() => openBuySell("buy")}
                    style={{ flex: 1, padding: "18px", background: "#00cc66", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px", cursor: "pointer", boxShadow: "0 4px 20px rgba(0,204,102,0.3)" }}
                    onMouseOver={e => e.currentTarget.style.background = "#00aa55"}
                    onMouseOut={e => e.currentTarget.style.background = "#00cc66"}
                  >
                    💰 BUY PLAYER
                  </button>
                  <button
                    onClick={() => openBuySell("loan")}
                    style={{ flex: 1, padding: "18px", background: "#ffaa44", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px", cursor: "pointer", boxShadow: "0 4px 20px rgba(255,170,68,0.3)" }}
                    onMouseOver={e => e.currentTarget.style.background = "#e09030"}
                    onMouseOut={e => e.currentTarget.style.background = "#ffaa44"}
                  >
                    🔄 LOAN PLAYER
                  </button>
                </div>
                <div style={{ display: "flex", gap: "12px" }}>
                <button
                  onClick={openClause}
                  style={{ flex: 1, padding: "18px", background: "#b388ff", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px", cursor: "pointer", boxShadow: "0 4px 20px rgba(179,136,255,0.3)" }}
                >
                  📜 RELEASE CLAUSE
                </button>
                <button
                  onClick={() => openBuySell("swap")}
                  style={{ flex: 1, padding: "18px", background: "#44aaff", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px", cursor: "pointer", boxShadow: "0 4px 20px rgba(68,170,255,0.3)" }}
                  onMouseOver={e => e.currentTarget.style.background = "#2e8fe0"}
                  onMouseOut={e => e.currentTarget.style.background = "#44aaff"}
                >
                  🔃 SWAP PLAYER
                </button>
                </div>
              </>
            )}
            <button
              onClick={() => openBuySell("freeAgent")}
              style={{ width: "100%", padding: "18px", background: "#FF1493", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px", cursor: "pointer", boxShadow: "0 4px 20px rgba(255,20,147,0.4)" }}
              onMouseOver={e => e.currentTarget.style.background = "#e0117f"}
              onMouseOut={e => e.currentTarget.style.background = "#FF1493"}
            >
              🆓 FREE AGENT
            </button>
          </div>
        )}

        <div style={{ marginBottom: "24px" }}>
          <TabBar tabs={TABS} activeTab={tab} onTabChange={handleTabChange} />
        </div>

        {countdowns.length > 0 && <CountdownSlideshow countdowns={countdowns} />}

        {/* ── Tab content ── */}
        {tabLoading ? (
          <TabSpinner />

        ) : tab === "freeAgents" ? (
          <div style={{ width: "100%" }}>
            <div style={{ marginBottom: "20px" }}>
              <input
                type="text"
                placeholder="🔍 Search free agents by player name..."
                value={freeAgentSearch}
                onChange={e => setFreeAgentSearch(e.target.value)}
                style={{
                  width: "100%", boxSizing: "border-box",
                  padding: "20px 28px",
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,20,147,0.35)",
                  borderRadius: "14px",
                  color: "#fff", fontFamily: "inherit",
                  fontSize: "1.4rem", outline: "none",
                }}
              />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: "20px" }}>
              {freeAgentList
                .filter(p => !freeAgentSearch || (p.name || "").toLowerCase().includes(freeAgentSearch.toLowerCase()))
                .map(player => (
                  <FreeAgentGridCard key={player.id} player={player} onClick={() => setSelectedFreeAgent(player)} />
                ))}
              {freeAgentList.length === 0 && (
                <div style={{ gridColumn: "1/-1", textAlign: "center", padding: "80px 20px", color: "rgba(255,255,255,0.3)" }}>
                  <div style={{ fontSize: "4rem", marginBottom: "16px" }}>🆓</div>
                  <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px" }}>No Free Agents</div>
                  <div style={{ fontSize: "1rem", marginTop: "10px" }}>Players released by a club will appear here.</div>
                </div>
              )}
            </div>
          </div>

        ) : tab === "negotiations" ? (
          <div style={{ width: "100%" }}>
            <ReleaseClauseCards buyer={manager} isAdmin={isAdmin} />
            {!isAdmin && <BuyBackCards buyer={manager} />}
            <FilterSortBar
              filterName={filterName} setFilterName={setFilterName}
              filterClub={filterClub} setFilterClub={setFilterClub}
              filterTypes={filterTypes} setFilterTypes={setFilterTypes}
              sortBy={sortBy} setSortBy={setSortBy}
              clubOptions={negsClubOptions}
              showAuctionChip={isAdmin}
            />
            {filteredNegotiations.length === 0 ? (
              <div style={{ textAlign: "center", padding: "80px 20px", color: "rgba(255,255,255,0.3)" }}>
                <div style={{ fontSize: "4rem", marginBottom: "16px" }}>📋</div>
                <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px" }}>
                  {needAll && !allNegsLoaded ? "Searching…" : negotiations.length === 0 ? (allNegsLoaded ? "No Negotiations Yet" : "No Recent Negotiations") : "No Results Match"}
                </div>
                {negotiations.length > 0 && (
                  <div style={{ fontSize: "1rem", marginTop: "10px" }}>Try adjusting your filters.</div>
                )}
              </div>
            ) : filteredNegotiations.map(offer => (
              <NegotiationCard key={offer.id} offer={offer} isOwn={offer.fromManagerUid === manager?.uid} isAdmin={isAdmin} manager={manager} managedClubs={managedClubs} windowOpen={windowOpen} onViewContract={setViewingContract} />
            ))}
            {!allNegsLoaded && (
              <button onClick={() => setShowOlder(true)} style={{ width: "100%", padding: "18px", background: "rgba(255,20,147,0.12)", border: "1px solid rgba(255,20,147,0.4)", borderRadius: "14px", color: "#fff", fontFamily: "inherit", fontWeight: 700, fontSize: "1.4rem", cursor: "pointer" }}>
                {needAll ? "Loading…" : "View more"}
              </button>
            )}
          </div>

        ) : tab === "auction" ? (
          <div style={{ width: "100%" }}>

            {/* ── Admin: Close All Auctions + feedback ── */}
            {isAdmin && (
              <div style={{ marginBottom: "24px", padding: "20px 24px", background: "rgba(0,255,136,0.06)", border: "1px solid rgba(0,255,136,0.2)", borderRadius: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
                <div>
                  <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.6rem", letterSpacing: "2px" }}>🏆 CLOSE ALL AUCTIONS</div>
                  <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.1rem", marginTop: "4px" }}>Declares the highest bidder as winner on every open auction. SOLD auctions are never charged again.</div>
                  {closeAllMsg && (
                    <div style={{ marginTop: "8px", fontSize: "1.2rem", color: closeAllMsg.startsWith("✅") ? "#00ff88" : closeAllMsg.startsWith("⚠️") ? "#ffaa44" : "#ff6b6b" }}>
                      {closeAllMsg}
                    </div>
                  )}
                </div>
                <button
                  onClick={handleCloseAllAuctions}
                  disabled={closingAllAuctions}
                  style={{ padding: "18px 32px", background: closingAllAuctions ? "rgba(0,255,136,0.15)" : "#00cc66", border: "none", borderRadius: "14px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.6rem", letterSpacing: "2px", cursor: closingAllAuctions ? "not-allowed" : "pointer", whiteSpace: "nowrap", opacity: closingAllAuctions ? 0.6 : 1 }}
                >
                  {closingAllAuctions ? "Closing..." : "🔒 Close All"}
                </button>
              </div>
            )}

            {/* Search bar */}
            <div style={{ marginBottom: "20px" }}>
              <input
                type="text"
                placeholder="🔍 Search auction by player name..."
                value={auctionSearch}
                onChange={e => setAuctionSearch(e.target.value)}
                style={{
                  width: "100%", boxSizing: "border-box",
                  padding: "20px 28px",
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,20,147,0.35)",
                  borderRadius: "14px",
                  color: "#fff", fontFamily: "inherit",
                  fontSize: "1.4rem", outline: "none",
                }}
              />
            </div>

            {/* Admin: pending auction requests */}
            {isAdmin && auctionRequests.filter(r => r.status === "pending").length > 0 && (
              <div style={{ marginBottom: "28px" }}>
                <div style={{ color: "#ffaa44", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.8rem", letterSpacing: "2px", marginBottom: "14px" }}>
                  ⏳ PENDING AUCTION REQUESTS ({auctionRequests.filter(r => r.status === "pending").length})
                </div>
                {auctionRequests.filter(r => r.status === "pending").map(req => (
                  <div key={req.id} style={{ background: "rgba(255,170,0,0.08)", border: "1px solid rgba(255,170,0,0.3)", borderRadius: "16px", padding: "20px 24px", marginBottom: "12px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
                    <div>
                      <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.3rem" }}>{req.name}</div>
                      <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.95rem", marginTop: "4px" }}>{req.club} · Starting bid: {req.startingBid ? `€${Number(req.startingBid).toLocaleString()}` : "—"}</div>
                      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.85rem", marginTop: "2px" }}>Requested by: {req.requestedBy || "—"}</div>
                    </div>
                    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                      <button
                        onClick={async () => {
                          try {
                            const newRef = await push(ref(db, `${PATHS.transfers}/auction`), {
                              name: req.name, club: req.club,
                              startingBid: req.startingBid || 0,
                              createdBy: req.requestedBy || "Manager", createdAt: Date.now(), settled: false,
                            });
                            const newPlayerId = newRef.key;
                            if (req.requestedByUid && req.startingBid) {
                              const autoBid = {
                                type: "auction",
                                playerName: req.name,
                                playerClub: req.club,
                                playerId: newPlayerId,
                                bidAmount: `€${Number(req.startingBid).toLocaleString()}`,
                                bidAmountRaw: req.startingBid,
                                fromManagerUid: req.requestedByUid,
                                fromManagerName: req.requestedBy || "Manager",
                                fromClub: "",
                                status: "pending",
                                createdAt: Date.now(),
                              };
                              await push(ref(db, `${PATHS.transfers}/auction/${newPlayerId}/bids`), autoBid);
                              await push(ref(db, `${PATHS.transfers}/negotiations`), autoBid);
                            }
                            await update(ref(db, `${PATHS.transfers}/auctionRequests/${req.id}`), { status: "approved" });
                          } catch (e) { console.error("Approve failed:", e); }
                        }}
                        style={{ padding: "14px 28px", background: "#00cc66", border: "none", borderRadius: "12px", color: "#fff", fontWeight: 700, fontSize: "1rem", cursor: "pointer", whiteSpace: "nowrap" }}
                      >
                        ✅ Approve
                      </button>
                      <button
                        onClick={() => handleDeleteAuctionRequest(req.id)}
                        style={{ padding: "14px 20px", background: "rgba(255,0,0,0.15)", border: "1px solid rgba(255,0,0,0.3)", borderRadius: "12px", color: "#ff6b6b", fontWeight: 700, fontSize: "1rem", cursor: "pointer", whiteSpace: "nowrap" }}
                      >
                        🗑️ Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Request auction bar — manager only, and only while the window is open */}
            {!isAdmin && windowOpen && (
              <div
                onClick={() => setShowRequestAuction(true)}
                style={{ width: "100%", boxSizing: "border-box", padding: "16px 20px", background: "linear-gradient(135deg, rgba(255,170,0,0.18), rgba(255,170,0,0.06))", border: "1px solid rgba(255,170,0,0.5)", borderRadius: "14px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", marginBottom: "16px", transition: "all 0.2s" }}
                onMouseOver={e => { e.currentTarget.style.background = "linear-gradient(135deg, rgba(255,170,0,0.28), rgba(255,170,0,0.12))"; e.currentTarget.style.borderColor = "rgba(255,170,0,0.8)"; }}
                onMouseOut={e => { e.currentTarget.style.background = "linear-gradient(135deg, rgba(255,170,0,0.18), rgba(255,170,0,0.06))"; e.currentTarget.style.borderColor = "rgba(255,170,0,0.5)"; }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                  <span style={{ fontSize: "1.8rem" }}>📋</span>
                  <div>
                    <div style={{ color: "#ffaa44", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px" }}>REQUEST AUCTION</div>
                    <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.85rem", marginTop: "2px" }}>Submit a player for admin approval</div>
                  </div>
                </div>
                <span style={{ color: "#ffaa44", fontSize: "1.6rem", fontWeight: 700 }}>›</span>
              </div>
            )}

            {/* Auction grid */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: "20px" }}>
              {isAdmin && (
                <NewAuctionCard onClick={() => setShowNewAuction(true)} />
              )}

              {[...currentTabPlayers]
                .sort(auctionOrder)
                .filter(p => !auctionSearch || (p.name || "").toLowerCase().includes(auctionSearch.toLowerCase()))
                .map(player => (
                  <div key={player.id} style={{ position: "relative" }}>
                    <AuctionGridCard
                      player={player}
                      bidCount={auctionBids[player.id] || 0}
                      onClick={() => { setSelectedAuction(player); setSelectedAuctionId(player.id); }}
                    />
                    {isAdmin && (
                      <button
                        onClick={() => handleDeletePlayer(player.id)}
                        style={{ position: "absolute", top: "8px", right: "8px", background: "rgba(255,0,0,0.8)", border: "none", borderRadius: "8px", color: "#fff", fontWeight: 700, fontSize: "0.8rem", padding: "4px 8px", cursor: "pointer", zIndex: 10 }}
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                ))}

              {currentTabPlayers.length === 0 && (
                <div style={{ gridColumn: "1/-1", textAlign: "center", padding: "80px 20px", color: "rgba(255,255,255,0.3)" }}>
                  <div style={{ fontSize: "4rem", marginBottom: "16px" }}>🔨</div>
                  <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px" }}>No Auctions Yet</div>
                </div>
              )}
            </div>
          </div>

        ) : (
          <>
            {tab === "topTargets" && (
              <div style={{ marginBottom: "24px" }}>
                <input
                  value={topTargetsSearch}
                  onChange={e => setTopTargetsSearch(e.target.value)}
                  placeholder="🔍 Search a player — e.g. Mbappé — to see which club currently has them…"
                  style={{ width: "100%", padding: "18px 22px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.35)", borderRadius: "16px", color: "#fff", fontFamily: "inherit", fontSize: "1.6rem", outline: "none", boxSizing: "border-box" }}
                />
              </div>
            )}

            {tab === "topTargets" && topTargetsQuery ? (
              topTargetsLatestMatch ? (
                <div style={{ padding: "28px 32px", background: "rgba(68,170,255,0.07)", border: "1px solid rgba(68,170,255,0.3)", borderRadius: "20px" }}>
                  <div style={{ color: "#fff", fontWeight: 800, fontSize: "2.4rem", marginBottom: "10px" }}>{topTargetsLatestMatch.playerName}</div>
                  <div style={{ color: "#44aaff", fontSize: "1.9rem", fontWeight: 700, marginBottom: "6px" }}>
                    Currently at: {topTargetsLatestMatch.fromClub || topTargetsLatestMatch.fromManagerName || "—"}
                  </div>
                  <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", marginBottom: "22px" }}>
                    Last signed {formatDate(topTargetsLatestMatch.acceptedAt) || "—"}
                    {topTargetsLatestMatch.toClub || topTargetsLatestMatch.playerClub ? ` from ${topTargetsLatestMatch.toClub || topTargetsLatestMatch.playerClub}` : ""}
                  </div>
                  {!isAdmin && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      {windowOpen && (
                        <>
                          <div style={{ display: "flex", gap: "12px" }}>
                            <button onClick={() => openBuySell("buy")} style={{ flex: 1, padding: "16px", background: "#00cc66", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.3rem", letterSpacing: "1px", cursor: "pointer" }}>💰 Send Buy Offer</button>
                            <button onClick={() => openBuySell("loan")} style={{ flex: 1, padding: "16px", background: "#ffaa44", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.3rem", letterSpacing: "1px", cursor: "pointer" }}>🔄 Send Loan Offer</button>
                          </div>
                          <div style={{ display: "flex", gap: "12px" }}>
                            <button onClick={openClause} style={{ flex: 1, padding: "16px", background: "#b388ff", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.3rem", letterSpacing: "1px", cursor: "pointer" }}>📜 Release Clause</button>
                            <button onClick={() => openBuySell("swap")} style={{ flex: 1, padding: "16px", background: "#44aaff", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.3rem", letterSpacing: "1px", cursor: "pointer" }}>🔃 Send Swap Offer</button>
                          </div>
                        </>
                      )}
                      <button onClick={() => openBuySell("freeAgent")} style={{ width: "100%", padding: "16px", background: "#FF1493", border: "none", borderRadius: "14px", color: "#000", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.3rem", letterSpacing: "1px", cursor: "pointer" }}>🆓 Sign Free Agent</button>
                    </div>
                  )}
                  <div style={{ color: "rgba(255,255,255,0.3)", fontSize: "1.3rem", marginTop: "18px" }}>
                    You'll still enter the club and player yourself in the offer form — nothing is filled in automatically.
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: "center", padding: "60px 20px", color: "rgba(255,255,255,0.3)" }}>
                  <div style={{ fontSize: "4rem", marginBottom: "16px" }}>🔍</div>
                  <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px" }}>No Signing Record For "{topTargetsSearch}"</div>
                  <div style={{ fontSize: "1.4rem", marginTop: "10px" }}>No club has signed a matching player yet in this save.</div>
                </div>
              )
            ) : (
          currentTabPlayers.length === 0 ? (
            <div style={{ textAlign: "center", padding: "80px 20px", color: "rgba(255,255,255,0.3)" }}>
              <div style={{ fontSize: "4rem", marginBottom: "16px" }}>⚽</div>
              <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px" }}>No Players Found</div>
              <div style={{ fontSize: "1rem", marginTop: "10px" }}>{isAdmin ? "Use the + button above to add players." : "Check back soon."}</div>
            </div>
          ) : (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: "20px", width: "100%" }}>
                {visiblePlayers.map(player => (
                  <div key={player.id} style={{ position: "relative" }}>
                    <PlayerGridCard player={player} teamIcons={mergedIcons} onClick={() => { setSelectedPlayer(player); setSelectedPlayerId(player.id); }} />
                    {isAdmin && (
                      <button onClick={() => handleDeletePlayer(player.id)} style={{ position: "absolute", top: "8px", right: "8px", background: "rgba(255,0,0,0.8)", border: "none", borderRadius: "8px", color: "#fff", fontWeight: 700, fontSize: "0.8rem", padding: "4px 8px", cursor: "pointer", zIndex: 10 }}>🗑️</button>
                    )}
                    {isAdmin && tab === "topTargets" && (() => {
                      const pos = currentTabPlayers.findIndex(p => p.id === player.id) + 1;
                      const barBtn = (disabled) => ({ flex: "0 0 auto", padding: "10px 18px", background: "rgba(255,20,147,0.12)", border: "1px solid rgba(255,20,147,0.4)", borderRadius: "12px", color: "#fff", fontWeight: 700, fontSize: "1.7rem", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.35 : 1 });
                      return (
                        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "10px" }}>
                          <span style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "1px", minWidth: "70px" }}>#{pos}</span>
                          <button disabled={pos <= 1} onClick={() => moveToPosition(player.id, pos - 1)} title="Move earlier" style={barBtn(pos <= 1)}>⬆️</button>
                          <button disabled={pos >= currentTabPlayers.length} onClick={() => moveToPosition(player.id, pos + 1)} title="Move later" style={barBtn(pos >= currentTabPlayers.length)}>⬇️</button>
                          <button onClick={() => setEditingPlayer(player)} style={{ ...barBtn(false), flex: 1 }}>✏️ Edit</button>
                        </div>
                      );
                    })()}
                  </div>
                ))}
              </div>
              {hasMore && (
                <div style={{ textAlign: "center", marginTop: "40px" }}>
                  <button onClick={() => setVisibleCount(v => v + 12)} style={{ padding: "20px 60px", background: "rgba(255,20,147,0.12)", border: "2px solid rgba(255,20,147,0.5)", borderRadius: "16px", color: "#fff", fontWeight: 800, fontSize: "1.2rem", cursor: "pointer", letterSpacing: "1px" }}
                    onMouseOver={e => { e.currentTarget.style.background = "#FF1493"; e.currentTarget.style.color = "#fff"; }}
                    onMouseOut={e => { e.currentTarget.style.background = "rgba(255,20,147,0.12)"; e.currentTarget.style.color = "#fff"; }}>
                    🔍 Load More ({currentTabPlayers.length - visibleCount} remaining)
                  </button>
                </div>
              )}
            </>
          )
            )}
          </>
        )}
      </div>

      {/* ── Modals ── */}
      <Modal active={!!selectedPlayer} onClose={() => { setSelectedPlayer(null); setSelectedPlayerId(null); }} wide>
        {selectedPlayer && <PlayerPopupModal player={selectedPlayer} playerId={selectedPlayerId} playerTab={tab} teamIcons={mergedIcons} onClose={() => { setSelectedPlayer(null); setSelectedPlayerId(null); }} />}
      </Modal>

      <Modal active={!!selectedAuction} onClose={() => { setSelectedAuction(null); setSelectedAuctionId(null); }} wide>
        {selectedAuction && <AuctionBidModal player={selectedAuction} playerId={selectedAuctionId} isAdmin={isAdmin} windowOpen={windowOpen} onClose={() => { setSelectedAuction(null); setSelectedAuctionId(null); }} />}
      </Modal>

      <Modal active={!!selectedFreeAgent} onClose={() => setSelectedFreeAgent(null)} wide>
        {selectedFreeAgent && <FreeAgentModal key={selectedFreeAgent.id} player={selectedFreeAgent} isAdmin={isAdmin} manager={manager} onClose={() => setSelectedFreeAgent(null)} />}
      </Modal>

      <Modal active={showRequestAuction} onClose={() => setShowRequestAuction(false)} wide>
        <ManagerAuctionRequestModal manager={manager} onClose={() => setShowRequestAuction(false)} />
      </Modal>

      <Modal active={!!viewingContract} onClose={() => setViewingContract(null)} wide>
        <ContractDetailsModal offer={viewingContract} onClose={() => setViewingContract(null)} />
      </Modal>

      {isAdmin && (
        <>
          <Modal active={showNewAuction} onClose={() => setShowNewAuction(false)} wide>
            <NewAuctionModal manager={manager} onClose={() => setShowNewAuction(false)} />
          </Modal>
          <Modal active={showDeadlineModal} onClose={() => setShowDeadlineModal(false)} wide>
            <AuctionDeadlineModal onClose={() => setShowDeadlineModal(false)} />
          </Modal>
        </>
      )}

      <Modal active={showAddModal} onClose={() => setShowAddModal(false)} wide>
        <AddPlayerModal onClose={() => setShowAddModal(false)} isAdmin={isAdmin} />
      </Modal>

      <Modal active={!!editingPlayer} onClose={() => setEditingPlayer(null)} wide>
        {editingPlayer && (
          <AddPlayerModal
            key={editingPlayer.id}
            editPlayer={editingPlayer}
            editTab={tab}
            editPosition={currentTabPlayers.findIndex(p => p.id === editingPlayer.id) + 1}
            listSize={currentTabPlayers.length}
            onMove={moveToPosition}
            onClose={() => setEditingPlayer(null)}
            isAdmin={isAdmin}
          />
        )}
      </Modal>

      <Modal active={showClause} onClose={() => setShowClause(false)} wide>
        {showClause && <ReleaseClauseSearch buyer={manager} />}
      </Modal>

      <Modal active={showBuySellModal} onClose={() => setShowBuySellModal(false)} wide>
        <BuySellModal mode={buySellMode} manager={manager} onClose={() => setShowBuySellModal(false)} />
      </Modal>

      <style>{`select option { background: #000033; color: #fff; } input::placeholder { color: rgba(255,255,255,0.3); }`}</style>
    </div>
  );
}
