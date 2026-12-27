import { useState, useEffect } from "react";
import { db, PATHS } from "../firebase";
import { ref, push, onValue, get, update, remove } from "firebase/database";
import { useBuyer } from "../hooks/useBuyer";
import { getTeamBalance } from "../utils/squadContracts";
import { checkTransferFits, transferBudget } from "../utils/budgets";

const GLASS = {
  background: "rgba(255,255,255,0.04)",
  backdropFilter: "blur(12px)",
  WebkitBackdropFilter: "blur(12px)",
  border: "1px solid rgba(255,20,147,0.2)",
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

function useCountdown(deadlineTs) {
  const [time, setTime] = useState({ d: 0, h: 0, m: 0, s: 0, expired: false });
  useEffect(() => {
    function tick() {
      const diff = (deadlineTs || 0) - Date.now();
      if (diff <= 0) { setTime({ d: 0, h: 0, m: 0, s: 0, expired: true }); return; }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setTime({ d, h, m, s, expired: false });
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadlineTs]);
  return time;
}

export default function AuctionBidModal({ player, playerId, onClose, isAdmin }) {
  const manager = useBuyer();
  const [bids, setBids] = useState([]);
  const [bidsLoading, setBidsLoading] = useState(true);
  const [deadline, setDeadline] = useState(null);
  const [bidInput, setBidInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [adminImageUrl, setAdminImageUrl] = useState(player.imageUrl || "");
  const [adminValue, setAdminValue] = useState(player.value || "");
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [resettingTimer, setResettingTimer] = useState(false);
  const [resetMsg, setResetMsg] = useState("");
  const [cancellingBid, setCancellingBid] = useState(null);

  const [auctionCard, setAuctionCard] = useState({
    settled: player.settled || false,
    adminReset: player.adminReset || false,
  });

  const countdown = useCountdown(deadline);

  // The bidding club's transfer budget (70% of its balance), shown under the bid box and checked on submit.
  const [balance, setBalance] = useState(null);
  useEffect(() => {
    if (!manager?.team) return;
    let cancelled = false;
    getTeamBalance(manager.team).then((b) => { if (!cancelled) setBalance(b); }).catch(() => {});
    return () => { cancelled = true; };
  }, [manager?.team]);

  const startingBidRaw = parseRaw(player.startingBid || player.value);

  useEffect(() => {
    if (!playerId) return;

    const unsubBids = onValue(ref(db, `${PATHS.transfers}/auction/${playerId}/bids`), snap => {
      const data = snap.val();
      setBids(
        data
          ? Object.entries(data)
              .map(([k, v]) => ({ id: k, ...v }))
              .sort((a, b) => (b.bidAmountRaw || 0) - (a.bidAmountRaw || 0))
          : []
      );
      setBidsLoading(false);
    });

    const unsubDeadline = onValue(ref(db, `${PATHS.globalSettings}/auctionDeadline`), snap => {
      setDeadline(snap.val() || null);
    });

    const unsubCard = onValue(ref(db, `${PATHS.transfers}/auction/${playerId}`), snap => {
      const data = snap.val() || {};
      setAuctionCard({
        settled: data.settled || false,
        adminReset: data.adminReset || false,
      });
    });

    return () => { unsubBids(); unsubDeadline(); unsubCard(); };
  }, [playerId]);

  const leadingBid = bids[0] || null;
  const leadingRaw = leadingBid ? (leadingBid.bidAmountRaw || 0) : startingBidRaw;
  const interestedCount = [...new Set(bids.map(b => b.fromManagerUid))].length;

  // For managers: find their own latest bid (by most recent createdAt)
  const myBid = manager
    ? [...bids]
        .filter(b => b.fromManagerUid === manager.uid)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] || null
    : null;

  // Unique interested managers for display — no amounts shown to managers
  const interestedManagers = bids.reduce((acc, b) => {
    if (!acc.find(x => x.fromManagerUid === b.fromManagerUid)) {
      acc.push({ fromManagerUid: b.fromManagerUid, fromManagerName: b.fromManagerName, fromClub: b.fromClub });
    }
    return acc;
  }, []);

  const isClosed = auctionCard.settled && !auctionCard.adminReset;
  const showCountdown = !!deadline && !isClosed;

  // Split bids: winner (index 0) and lost bids (rest)
  const winnerBid = bids[0] || null;
  const lostBids = bids.slice(1);
  const onlyOneBid = bids.length === 1;

  async function handleBid() {
    if (!manager) { setError("You must be logged in."); return; }
    if (manager.role === "investor") { setError("Investors buy with offers or release clauses, not auctions."); return; }
    const amt = parseRaw(bidInput);
    if (!amt || amt <= 0) {
      setError("Please enter a valid bid amount.");
      return;
    }
    if (amt <= startingBidRaw) {
      setError(`Your bid must be greater than the starting bid of ${formatAmt(startingBidRaw)}.`);
      return;
    }
    if (!manager.team) { setError("Your account has no club, so it cannot place bids."); return; }
    setSubmitting(true);
    setError("");
    try {
      // The bid must fit in the transfer budget (70% of the club's balance), read fresh.
      const fit = checkTransferFits(await getTeamBalance(manager.team), amt);
      if (!fit.ok) { setError(fit.message); setSubmitting(false); return; }

      const bidData = {
        type: "auction",
        playerName: player.name,
        playerClub: player.club,
        playerId,
        bidAmount: `€${Number(amt).toLocaleString()}`,
        bidAmountRaw: amt,
        fromManagerUid: manager.uid,
        fromManagerName: manager.username,
        fromClub: manager.team || "Unknown Club",
        status: "pending",
        createdAt: Date.now(),
      };

      // Check if this manager already has a bid node — if so, overwrite it
      const existingSnap = await get(ref(db, `${PATHS.transfers}/auction/${playerId}/bids`));
      const existingData = existingSnap.val();
      let existingBidKey = null;
      if (existingData) {
        for (const [k, v] of Object.entries(existingData)) {
          if (v.fromManagerUid === manager.uid) { existingBidKey = k; break; }
        }
      }

      if (existingBidKey) {
        // Overwrite existing bid (edit)
        await update(ref(db, `${PATHS.transfers}/auction/${playerId}/bids/${existingBidKey}`), bidData);
      } else {
        // First bid — push new node
        await push(ref(db, `${PATHS.transfers}/auction/${playerId}/bids`), bidData);
        // Also push to negotiations for the negotiations tab (only on first bid)
        await push(ref(db, `${PATHS.transfers}/negotiations`), bidData);
      }
      setBidInput("");
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch (e) {
      setError("Failed: " + e.message);
    }
    setSubmitting(false);
  }

  async function handleAdminSave() {
    setSavingAdmin(true);
    try {
      await update(ref(db, `${PATHS.transfers}/auction/${playerId}`), {
        imageUrl: adminImageUrl,
        value: adminValue,
      });
    } catch (e) { console.error(e); }
    setSavingAdmin(false);
  }

  async function handleResetTimer() {
    setResettingTimer(true);
    setResetMsg("");
    try {
      const snap = await get(ref(db, `${PATHS.globalSettings}/auctionDeadline`));
      const currentGlobalDeadline = snap.val();
      if (!currentGlobalDeadline) {
        setResetMsg("⚠️ No timer set. Use the + icon in the navbar to set an Auction Deadline first.");
        setResettingTimer(false);
        return;
      }
      await update(ref(db, `${PATHS.transfers}/auction/${playerId}`), {
        settled: false,
        adminReset: true,
        winnerId: null,
        winnerClub: null,
        winnerName: null,
        winningBid: null,
      });
      setResetMsg("✅ Timer reset — auction is open with the current deadline.");
      setTimeout(() => setResetMsg(""), 3000);
    } catch (e) {
      setResetMsg("❌ Failed: " + e.message);
    }
    setResettingTimer(false);
  }

  // Admin: cancel any bid
  async function handleAdminCancelBid(bidId, bidInfo) {
    if (!window.confirm(`Cancel bid by ${bidInfo.fromManagerName} (${bidInfo.fromClub}) — ${formatAmt(bidInfo.bidAmountRaw)}?`)) return;
    setCancellingBid(bidId);
    try {
      await remove(ref(db, `${PATHS.transfers}/auction/${playerId}/bids/${bidId}`));
    } catch (e) { console.error("Cancel bid error:", e); }
    setCancellingBid(null);
  }

  // Manager: cancel their own bid
  async function handleManagerCancelBid(bidId, bidInfo) {
    if (!window.confirm(`Cancel your bid of ${formatAmt(bidInfo.bidAmountRaw)}?`)) return;
    setCancellingBid(bidId);
    try {
      await remove(ref(db, `${PATHS.transfers}/auction/${playerId}/bids/${bidId}`));
    } catch (e) { console.error("Cancel bid error:", e); }
    setCancellingBid(null);
  }

  const inputStyle = {
    width: "100%", padding: "28px 32px",
    background: "rgba(255,255,255,0.06)",
    border: "1px solid rgba(255,20,147,0.4)",
    borderRadius: "16px", color: "#fff",
    fontFamily: "inherit", fontSize: "2.2rem",
    outline: "none", boxSizing: "border-box",
  };

  return (
    <div style={{ fontFamily: "'Inter', sans-serif", maxWidth: "900px", margin: "0 auto" }}>

      {/* Player image */}
      <div style={{ width: "100%", aspectRatio: "16/7", borderRadius: "20px", overflow: "hidden", marginBottom: "32px", background: "rgba(0,0,0,0.4)", position: "relative" }}>
        {(adminImageUrl || player.imageUrl) ? (
          <img src={adminImageUrl || player.imageUrl} alt={player.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "6rem" }}>⚽</div>
        )}
        {isClosed && (
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "6rem", letterSpacing: "6px", textShadow: "0 0 40px rgba(0,255,136,0.8)" }}>✅ SOLD</div>
          </div>
        )}
      </div>

      {/* Player name + club only */}
      <div style={{ textAlign: "center", marginBottom: "32px" }}>
        <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "4.8rem", letterSpacing: "4px", lineHeight: 1 }}>{player.name}</div>
        <div style={{ color: "rgba(255,255,255,0.6)", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "2px", marginTop: "8px" }}>{player.club || "—"}</div>
        <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px", marginTop: "4px" }}>{adminValue || player.value || "—"}</div>
      </div>

      {/* Info grid — position, overall, starting bid, interested managers */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "16px", marginBottom: "32px" }}>
        {[
          ["Position", player.position || "—"],
          ["Overall", player.overall || player.rating || "—"],
          ["Starting Bid", formatAmt(startingBidRaw)],
        ].map(([label, val]) => (
          <div key={label} style={{ ...GLASS, borderRadius: "16px", padding: "20px 24px", textAlign: "center" }}>
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.2rem", textTransform: "uppercase", letterSpacing: "1px", marginBottom: "8px" }}>{label}</div>
            <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.8rem" }}>{val}</div>
          </div>
        ))}
      </div>

      {/* Countdown — display only, no action on expire */}
      {showCountdown && (
        <div style={{ ...GLASS, borderRadius: "16px", padding: "28px", marginBottom: "32px", textAlign: "center", border: "1px solid rgba(255,20,147,0.3)" }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.4rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "16px" }}>
            {countdown.expired ? "Time Expired — Awaiting Admin Close" : "Auction Ends In"}
          </div>
          {countdown.expired ? (
            <div style={{ color: "#ffaa44", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "2px" }}>
              ⏰ TIMER ENDED
            </div>
          ) : (
            <div style={{ display: "flex", justifyContent: "center", gap: "24px" }}>
              {[["Days", countdown.d], ["Hours", countdown.h], ["Mins", countdown.m], ["Secs", countdown.s]].map(([label, val]) => (
                <div key={label} style={{ textAlign: "center" }}>
                  <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "4rem", lineHeight: 1, minWidth: "60px" }}>
                    {String(val).padStart(2, "0")}
                  </div>
                  <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.2rem", marginTop: "6px", textTransform: "uppercase", letterSpacing: "1px" }}>{label}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Leading bid display — admin sees full info, managers see starting bid + own bid only */}
      {isAdmin ? (
        <div style={{ textAlign: "center", marginBottom: "32px" }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "12px" }}>
            {bids.length > 0 ? "Leading Bid" : "Starting Bid"}
          </div>
          {bids.length > 0 ? (
            <>
              <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "5rem", letterSpacing: "3px", textShadow: "0 0 30px rgba(0,255,136,0.5)" }}>
                {formatAmt(leadingRaw)}
              </div>
              <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.8rem", marginTop: "10px" }}>
                {leadingBid.fromClub} · <span style={{ color: "#fff", fontWeight: 700 }}>{leadingBid.fromManagerName}</span>
              </div>
            </>
          ) : (
            <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "5rem", letterSpacing: "3px" }}>
              {formatAmt(startingBidRaw)}
            </div>
          )}
        </div>
      ) : (
        <div style={{ marginBottom: "32px" }}>
          {/* Starting bid */}
          <div style={{ textAlign: "center", marginBottom: "20px" }}>
            <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "12px" }}>Starting Bid</div>
            <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "5rem", letterSpacing: "3px" }}>
              {formatAmt(startingBidRaw)}
            </div>
          </div>
          {/* Manager's own latest bid */}
          {myBid && (
            <div style={{ background: "rgba(255,20,147,0.08)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "16px", padding: "20px 28px", textAlign: "center" }}>
              <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.3rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "8px" }}>Your Current Bid</div>
              <div style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.6rem", letterSpacing: "2px" }}>{formatAmt(myBid.bidAmountRaw)}</div>
              <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "1.2rem", marginTop: "8px" }}>
                Last updated: {new Date(myBid.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
              </div>
              {/* Manager cancel own bid */}
              <button
                onClick={() => handleManagerCancelBid(myBid.id, myBid)}
                disabled={cancellingBid === myBid.id || isClosed}
                style={{ marginTop: "14px", padding: "10px 24px", background: "rgba(255,0,0,0.15)", border: "1px solid rgba(255,0,0,0.3)", borderRadius: "10px", color: "#ff6b6b", fontWeight: 700, fontSize: "1.2rem", cursor: isClosed || cancellingBid === myBid.id ? "not-allowed" : "pointer", opacity: isClosed ? 0.5 : 1 }}
              >
                {cancellingBid === myBid.id ? "..." : "🚫 Cancel Bid"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Bid input — only when auction is open and manager is logged in */}
      {!isClosed && manager && (
        <div style={{ ...GLASS, borderRadius: "20px", padding: "32px", marginBottom: "32px", border: "1px solid rgba(255,20,147,0.4)" }}>
          <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "2px", marginBottom: "8px" }}>
            🔨 {myBid ? "EDIT YOUR BID" : "ENTER BID"}
          </div>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.4rem", marginBottom: "4px" }}>
            Bidding as: <span style={{ color: "#fff", fontWeight: 700 }}>{manager.username}</span> ({manager.team})
          </div>
          <div style={{ color: "rgba(255,255,255,0.3)", fontSize: "1.2rem", marginBottom: "20px" }}>
            Minimum bid: <span style={{ color: "#ffaa44", fontWeight: 700 }}>{formatAmt(startingBidRaw + 1)}</span>
          </div>
          {balance !== null && (
            <div style={{ color: parseRaw(bidInput) > transferBudget(balance) ? "#ff6b6b" : "rgba(255,255,255,0.3)", fontSize: "1.2rem", marginBottom: "20px", marginTop: "-12px" }}>
              Transfer budget: <span style={{ fontWeight: 700 }}>{transferBudget(balance) < 0 ? "-" : ""}{formatAmt(Math.abs(transferBudget(balance)))}</span>
            </div>
          )}
          <input
            value={bidInput}
            onChange={e => { const v = e.target.value.replace(/[^0-9]/g, ""); setBidInput(v); }}
            placeholder="Enter your bid amount (€)"
            style={inputStyle}
            type="number"
            min={startingBidRaw + 1}
          />
          {error && (
            <div style={{ color: "#ff6b6b", fontSize: "1.4rem", marginTop: "12px", padding: "14px", background: "rgba(255,0,0,0.1)", borderRadius: "12px" }}>{error}</div>
          )}
          {done && (
            <div style={{ color: "#00ff88", fontSize: "1.6rem", marginTop: "12px", padding: "14px", background: "rgba(0,255,136,0.1)", borderRadius: "12px", textAlign: "center", fontWeight: 700 }}>
              ✅ {myBid ? "Bid updated!" : "Bid placed!"}
            </div>
          )}
          <button
            onClick={handleBid}
            disabled={submitting}
            style={{ width: "100%", marginTop: "20px", padding: "28px", background: submitting ? "rgba(255,20,147,0.3)" : "linear-gradient(135deg,#FF1493,#cc0077)", border: "none", borderRadius: "16px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.6rem", letterSpacing: "3px", cursor: submitting ? "not-allowed" : "pointer" }}
          >
            {submitting ? "PLACING BID..." : myBid ? "🔨 UPDATE BID" : "🔨 PLACE BID"}
          </button>
        </div>
      )}

      {/* Auction closed banner */}
      {isClosed && (
        <div style={{ textAlign: "center", padding: "28px", background: "rgba(0,255,136,0.06)", border: "1px solid rgba(0,255,136,0.2)", borderRadius: "16px", marginBottom: "32px" }}>
          <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "2px" }}>🏆 AUCTION CLOSED</div>
          {leadingBid && (
            <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.6rem", marginTop: "10px" }}>
              Won by <span style={{ color: "#00ff88", fontWeight: 700 }}>{leadingBid.fromManagerName}</span> ({leadingBid.fromClub}) with <span style={{ color: "#00ff88", fontWeight: 700 }}>{formatAmt(leadingRaw)}</span>
            </div>
          )}
        </div>
      )}

      {/* Bids section */}
      {bidsLoading ? (
        <div style={{ textAlign: "center", padding: "32px", color: "rgba(255,255,255,0.4)", fontSize: "1.4rem" }}>
          Loading bids...
        </div>
      ) : isAdmin ? (
        /* ── ADMIN: full bid list with amounts ── */
        bids.length > 0 ? (
          <div style={{ marginBottom: "32px" }}>
            <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "12px" }}>
              {isClosed ? "🏆 Winning Bid" : "🥇 Leading Bid"}
            </div>
            {winnerBid && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "20px 24px", background: "rgba(0,255,136,0.06)", border: "1px solid rgba(0,255,136,0.25)", borderRadius: "14px", marginBottom: "20px" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <span style={{ background: "#00ff88", color: "#000", fontSize: "1rem", fontWeight: 700, padding: "3px 10px", borderRadius: "6px" }}>{isClosed ? "WINNER" : "LEADING"}</span>
                    <span style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.8rem", fontWeight: 700 }}>{winnerBid.fromClub}</span>
                  </div>
                  <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.4rem" }}>{winnerBid.fromManagerName}</span>
                  {winnerBid.createdAt && !onlyOneBid && (
                    <div style={{ color: "rgba(255,255,255,0.3)", fontSize: "1.2rem", marginTop: "4px" }}>{new Date(winnerBid.createdAt).toLocaleString()}</div>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                  <div style={{ color: "#00ff88", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "1px" }}>{formatAmt(winnerBid.bidAmountRaw)}</div>
                  <button onClick={() => handleAdminCancelBid(winnerBid.id, winnerBid)} disabled={cancellingBid === winnerBid.id} style={{ background: "rgba(255,0,0,0.15)", border: "1px solid rgba(255,0,0,0.3)", color: "#ff6b6b", padding: "10px 18px", borderRadius: "10px", cursor: "pointer", fontSize: "1.3rem", fontWeight: 700, opacity: cancellingBid === winnerBid.id ? 0.5 : 1 }}>
                    {cancellingBid === winnerBid.id ? "..." : "✕ Cancel"}
                  </button>
                </div>
              </div>
            )}
            {lostBids.length > 0 && (
              <>
                <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "12px" }}>❌ Lost Bids ({lostBids.length})</div>
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {lostBids.map((bid, i) => (
                    <div key={bid.id || i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 24px", background: "rgba(255,107,107,0.06)", border: "1px solid rgba(255,107,107,0.2)", borderRadius: "14px" }}>
                      <div>
                        <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.8rem", fontWeight: 700 }}>{bid.fromClub}</div>
                        <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.4rem" }}>{bid.fromManagerName}</span>
                        {bid.createdAt && <div style={{ color: "rgba(255,255,255,0.3)", fontSize: "1.2rem", marginTop: "4px" }}>{new Date(bid.createdAt).toLocaleString()}</div>}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                        <div style={{ color: "#ff6b6b", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "1px" }}>{formatAmt(bid.bidAmountRaw)}</div>
                        <button onClick={() => handleAdminCancelBid(bid.id, bid)} disabled={cancellingBid === bid.id} style={{ background: "rgba(255,0,0,0.15)", border: "1px solid rgba(255,0,0,0.3)", color: "#ff6b6b", padding: "10px 18px", borderRadius: "10px", cursor: "pointer", fontSize: "1.3rem", fontWeight: 700, opacity: cancellingBid === bid.id ? 0.5 : 1 }}>
                          {cancellingBid === bid.id ? "..." : "✕ Cancel"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div style={{ textAlign: "center", padding: "32px", color: "rgba(255,255,255,0.3)", fontSize: "1.4rem", marginBottom: "32px" }}>No bids placed yet.</div>
        )
      ) : (
        /* ── MANAGER: interested managers list, no amounts ── */
        <div style={{ marginBottom: "32px" }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", textTransform: "uppercase", letterSpacing: "2px", marginBottom: "16px" }}>
            👥 Interested Managers ({interestedCount})
          </div>
          {interestedManagers.length === 0 ? (
            <div style={{ textAlign: "center", padding: "28px", color: "rgba(255,255,255,0.3)", fontSize: "1.4rem" }}>No bids placed yet. Be the first!</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {interestedManagers.map((m, i) => (
                <div key={m.fromManagerUid || i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px", background: m.fromManagerUid === manager?.uid ? "rgba(255,20,147,0.1)" : "rgba(255,255,255,0.04)", border: `1px solid ${m.fromManagerUid === manager?.uid ? "rgba(255,20,147,0.4)" : "rgba(255,255,255,0.08)"}`, borderRadius: "12px" }}>
                  <div>
                    <div style={{ color: "#fff", fontWeight: 700, fontSize: "2.8rem", lineHeight: 1.2 }}>{m.fromClub}</div>
                    <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "2.2rem" }}>{m.fromManagerName}</div>
                  </div>
                  {m.fromManagerUid === manager?.uid && (
                    <span style={{ background: "rgba(255,20,147,0.2)", color: "#FF1493", padding: "4px 12px", borderRadius: "20px", fontSize: "0.9rem", fontWeight: 700 }}>YOU</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Admin panel */}
      {isAdmin && (
        <div style={{ ...GLASS, borderRadius: "16px", padding: "28px", marginBottom: "24px", border: "1px solid rgba(255,170,0,0.3)" }}>
          <div style={{ color: "#ffaa44", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px", marginBottom: "20px" }}>🔧 ADMIN CONTROLS</div>

          <div style={{ marginBottom: "24px", padding: "20px", background: "rgba(255,170,0,0.06)", border: "1px solid rgba(255,170,0,0.2)", borderRadius: "14px" }}>
            <div style={{ color: "#ffaa44", fontSize: "1.5rem", fontWeight: 700, marginBottom: "8px" }}>⏱️ Reset Timer</div>
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.3rem", marginBottom: "16px" }}>
              Reads the deadline set via the + icon in the navbar and reopens this auction.
            </div>
            <button
              onClick={handleResetTimer}
              disabled={resettingTimer}
              style={{
                padding: "18px 32px",
                background: resettingTimer ? "rgba(255,170,0,0.2)" : "rgba(255,170,0,0.25)",
                border: "1px solid rgba(255,170,0,0.5)", borderRadius: "12px",
                color: "#ffaa44", fontWeight: 700, fontSize: "1.5rem",
                cursor: resettingTimer ? "not-allowed" : "pointer",
              }}
            >
              {resettingTimer ? "Resetting..." : "🔄 Reset Timer"}
            </button>
            {resetMsg && (
              <div style={{ marginTop: "12px", fontSize: "1.3rem", color: resetMsg.startsWith("✅") ? "#00ff88" : resetMsg.startsWith("⚠️") ? "#ffaa44" : "#ff6b6b" }}>
                {resetMsg}
              </div>
            )}
          </div>

          <div style={{ marginBottom: "16px" }}>
            <label style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.2rem", display: "block", marginBottom: "8px", textTransform: "uppercase", letterSpacing: "1px" }}>Image URL</label>
            <input value={adminImageUrl} onChange={e => setAdminImageUrl(e.target.value)} placeholder="https://..." style={{ ...inputStyle, fontSize: "1.4rem", padding: "16px 20px" }} />
          </div>
          <div style={{ marginBottom: "20px" }}>
            <label style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.2rem", display: "block", marginBottom: "8px", textTransform: "uppercase", letterSpacing: "1px" }}>Player Value</label>
            <input value={adminValue} onChange={e => setAdminValue(e.target.value)} placeholder="e.g. €45M" style={{ ...inputStyle, fontSize: "1.4rem", padding: "16px 20px" }} />
          </div>
          <button
            onClick={handleAdminSave}
            disabled={savingAdmin}
            style={{ width: "100%", padding: "20px", background: "#ffaa44", border: "none", borderRadius: "14px", color: "#000", fontWeight: 700, fontSize: "1.6rem", cursor: savingAdmin ? "not-allowed" : "pointer" }}
          >
            {savingAdmin ? "Saving..." : "💾 Save Changes"}
          </button>
        </div>
      )}

      <button onClick={onClose} style={{ width: "100%", padding: "22px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "16px", color: "#fff", fontSize: "1.8rem", cursor: "pointer" }}>
        Close
      </button>
    </div>
  );
}
