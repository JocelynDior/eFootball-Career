import { useState, useEffect } from "react";
import { db, PATHS } from "../firebase";
import { ref, push, update } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import { getTeamBalance } from "../utils/squadContracts";
import { checkTransferFits, transferBudget } from "../utils/budgets";

const inputStyle = {
  width: "100%", padding: "12px 16px",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,20,147,0.35)",
  borderRadius: "12px", color: "#fff",
  fontFamily: "inherit", fontSize: "0.95rem",
  outline: "none", boxSizing: "border-box",
};

const labelStyle = {
  color: "rgba(255,255,255,0.55)", fontSize: "0.75rem",
  display: "block", marginBottom: "6px",
  textTransform: "uppercase", letterSpacing: "0.8px",
  marginTop: "14px",
};

export default function RequestBuyModal({ player, playerTab, playerId, onClose }) {
  const { manager } = useAdmin();
  const [offerAmount, setOfferAmount] = useState("");
  const [playerInOffer, setPlayerInOffer] = useState("");
  const [contractLength, setContractLength] = useState("1");
  const [wage, setWage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  // Transfer budget (70% of the club's balance), shown under the amount and checked on submit.
  const [balance, setBalance] = useState(null);
  useEffect(() => {
    if (!manager?.team) return;
    let cancelled = false;
    getTeamBalance(manager.team).then((b) => { if (!cancelled) setBalance(b); }).catch(() => {});
    return () => { cancelled = true; };
  }, [manager?.team]);

  async function handleSubmit() {
    if (!manager) { setError("You must be logged in as a manager."); return; }
    if (!offerAmount || Number(offerAmount) <= 0) { setError("Please enter an offer amount."); return; }
    if (!manager.team) { setError("Your account has no club, so it cannot make offers."); return; }
    setSubmitting(true);
    setError("");
    try {
      // The offer must fit in the transfer budget (70% of the club's balance), read fresh.
      const fit = checkTransferFits(await getTeamBalance(manager.team), Number(offerAmount));
      if (!fit.ok) { setError(fit.message); setSubmitting(false); return; }
      const offerData = {
        type: "buy",
        playerName: player.name,
        playerClub: player.club,
        playerId,
        playerTab,
        offerAmount: `€${Number(offerAmount).toLocaleString()}`,
        playerInOffer: playerInOffer.trim() || null,
        contractLength: `${contractLength} Month${contractLength > 1 ? "s" : ""}`,
        wage: wage ? `€${Number(wage).toLocaleString()}/week` : null,
        fromManagerUid: manager.uid,
        fromManagerName: manager.username,
        fromClub: manager.team || "Unknown Club",
        toClub: player.club,
        status: "pending",
        createdAt: Date.now(),
      };
      await push(ref(db, `${PATHS.transfers}/negotiations`), offerData);
      setDone(true);
      setTimeout(onClose, 1500);
    } catch (e) {
      setError("Failed to submit offer: " + e.message);
    }
    setSubmitting(false);
  }

  return (
    <div>
      <h3 style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px", marginBottom: "4px" }}>
        🛒 Request to Buy
      </h3>
      <p style={{ color: "rgba(255,255,255,0.5)", marginBottom: "20px", fontSize: "0.9rem" }}>
        {player.name} · {player.club}
      </p>

      {!manager && (
        <div style={{ background: "rgba(255,100,0,0.1)", border: "1px solid rgba(255,100,0,0.3)", borderRadius: "12px", padding: "14px", marginBottom: "16px", color: "#ffaa44", fontSize: "0.9rem" }}>
          ⚠️ You must be logged in as a manager to submit offers.
        </div>
      )}

      <label style={labelStyle}>Your Offer Amount (€)</label>
      <input
        value={offerAmount} onChange={e => setOfferAmount(e.target.value)}
        placeholder={`e.g. ${player.value || "50000000"}`}
        style={inputStyle} type="number"
      />
      {balance !== null && (
        <div style={{ color: Number(offerAmount) > transferBudget(balance) ? "#ff6b6b" : "rgba(255,255,255,0.45)", fontSize: "0.8rem", marginTop: "6px" }}>
          Transfer budget: {transferBudget(balance) < 0 ? "-" : ""}€{Math.abs(Math.floor(transferBudget(balance))).toLocaleString("en-US")}
        </div>
      )}

      <label style={labelStyle}>Player in Offer (optional)</label>
      <input
        value={playerInOffer} onChange={e => setPlayerInOffer(e.target.value)}
        placeholder="Include a player in the deal..."
        style={inputStyle}
      />

      <label style={labelStyle}>Contract Length</label>
      <select value={contractLength} onChange={e => setContractLength(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
        <option value="1">1 Month</option>
        <option value="2">2 Months</option>
        <option value="3">3 Months</option>
      </select>

      <label style={labelStyle}>Wage Offer (€/week)</label>
      <input
        value={wage} onChange={e => setWage(e.target.value)}
        placeholder={`Current: ${player.weeklyWage || "Unknown"}`}
        style={inputStyle} type="number"
      />

      {error && <div style={{ color: "#ff6b6b", fontSize: "0.85rem", marginTop: "12px", padding: "10px", background: "rgba(255,0,0,0.1)", borderRadius: "8px" }}>{error}</div>}

      {done ? (
        <div style={{ textAlign: "center", color: "#00ff88", fontWeight: 700, padding: "14px", background: "rgba(0,255,136,0.1)", borderRadius: "12px", marginTop: "16px" }}>
          ✅ Offer Submitted!
        </div>
      ) : (
        <div style={{ display: "flex", gap: "12px", marginTop: "20px" }}>
          <button onClick={handleSubmit} disabled={submitting || !manager} style={{
            flex: 1, padding: "14px", background: "#FF1493", border: "none",
            borderRadius: "12px", color: "#fff", fontWeight: 700,
            cursor: submitting || !manager ? "not-allowed" : "pointer",
            opacity: submitting || !manager ? 0.6 : 1,
          }}>
            {submitting ? "Submitting..." : "Submit Offer"}
          </button>
          <button onClick={onClose} style={{
            flex: 1, padding: "14px", background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,20,147,0.3)", borderRadius: "12px",
            color: "#fff", cursor: "pointer",
          }}>Cancel</button>
        </div>
      )}
    </div>
  );
}
