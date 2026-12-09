import { useState, useEffect, useMemo } from "react";
import { db, ref, push } from "../firebase";
import { onValue } from "firebase/database";
import { listSponsors, formatEuro } from "../utils/sponsorParser";

// Opened from the Overview tab sponsor line (pages/TeamManagementPage.jsx).
// Props: { team: string, isAdmin: boolean, onClose }
//   team    = the club being viewed (in admin mode, the club selected in the dropdown)
//   isAdmin = shows the Fund buttons; everyone else only sees the list
//
// Lists the club's saved sponsor deals (career_team_management/<team>/sponsors) with their per-season amounts.
// Fund (admin only): confirmation first, then ONE "Sponsorship" income transaction with the sponsor's name
// as the source. The same sponsor can be funded as many times as wanted. Funding never changes the saved deals.

const ALL_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

const primaryBtn = (enabled) => ({
  flex: 1, minWidth: "180px", padding: "16px 22px", borderRadius: "14px", border: "none",
  background: enabled ? "linear-gradient(90deg, #FF1493, #FF69B4)" : "rgba(255,255,255,0.08)",
  color: enabled ? "#fff" : "rgba(255,255,255,0.3)", fontWeight: 800, fontSize: "1.4rem",
  cursor: enabled ? "pointer" : "not-allowed",
});
const secondaryBtn = {
  padding: "16px 24px", borderRadius: "14px", background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.2)", color: "#fff", fontWeight: 700, fontSize: "1.4rem", cursor: "pointer",
};

export default function SponsorsModal({ team, isAdmin = false, onClose }) {
  const [record, setRecord] = useState(undefined); // undefined = still loading, null = no deals saved
  const [confirming, setConfirming] = useState(null); // the sponsor row being funded
  const [saving, setSaving] = useState(false);
  const [funded, setFunded] = useState(null); // { name, amount } shown after a successful fund
  const [error, setError] = useState("");

  // Live read, so a paste on the admin page shows up straight away
  useEffect(() => {
    if (!team) return;
    setRecord(undefined);
    const unsub = onValue(
      ref(db, `career_team_management/${team}/sponsors`),
      (snap) => setRecord(snap.val() || null),
      () => setRecord(null)
    );
    return () => unsub();
  }, [team]);

  const sponsors = useMemo(() => listSponsors(record), [record]);
  const total = sponsors.reduce((s, d) => s + d.amount, 0);

  async function handleFund() {
    if (!isAdmin || !confirming || saving) return;
    setSaving(true);
    setError("");
    try {
      const now = new Date();
      await push(ref(db, `career_team_management/${team}/finance/transactions`), {
        type: "income",
        category: "Sponsorship",
        source: confirming.name,
        amount: confirming.amount,
        month: ALL_MONTHS[now.getMonth()],
        monthIndex: now.getMonth(),
        year: now.getFullYear(),
        createdAt: Date.now(),
        addedByAdmin: true,
        sentBy: "Admin",
        receivedBy: team,
      });
      setFunded({ name: confirming.name, amount: confirming.amount });
      setConfirming(null);
      setTimeout(() => setFunded(null), 3000);
    } catch (err) {
      setError("Nothing was added. " + (err?.message || "Something went wrong."));
    }
    setSaving(false);
  }

  return (
    <div>
      <div style={{ color: "#ff1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "2px", marginBottom: "6px" }}>
        SPONSORS
      </div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", marginBottom: "20px" }}>
        {team}{sponsors.length > 0 ? ` · ${formatEuro(total)} per season in total` : ""}
      </div>

      {record === undefined ? (
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.4rem", padding: "24px 0" }}>Loading sponsors...</div>
      ) : sponsors.length === 0 ? (
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.4rem", padding: "24px 0" }}>
          {team} has no sponsor deals yet.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "18px" }}>
          {sponsors.map((s) => (
            <div key={s.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", flexWrap: "wrap", background: "rgba(255,20,147,0.05)", border: "1px solid rgba(255,20,147,0.15)", borderRadius: "14px", padding: "14px 18px" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.1rem", textTransform: "uppercase", letterSpacing: "0.8px", fontWeight: 700 }}>{s.label}</div>
                <div style={{ color: "#fff", fontSize: "1.6rem", fontWeight: 700, overflowWrap: "anywhere" }}>{s.name}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ color: "#4ade80", fontSize: "1.5rem", fontWeight: 800, whiteSpace: "nowrap" }}>{formatEuro(s.amount)}</div>
                  <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1rem" }}>per season</div>
                </div>
                {isAdmin && (
                  <button
                    disabled={saving}
                    onClick={() => { setError(""); setConfirming(s); }}
                    style={{ padding: "12px 22px", borderRadius: "12px", border: "none", background: "linear-gradient(90deg, #FF1493, #FF69B4)", color: "#fff", fontWeight: 800, fontSize: "1.3rem", cursor: "pointer" }}
                  >
                    Fund
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {funded && (
        <div style={{ background: "rgba(74,222,128,0.1)", border: "1px solid rgba(74,222,128,0.5)", borderRadius: "14px", padding: "12px 18px", marginBottom: "14px", color: "#4ade80", fontSize: "1.3rem", fontWeight: 700 }}>
          ✅ {formatEuro(funded.amount)} from {funded.name} added to {team}.
        </div>
      )}

      {/* Confirmation (admin only) */}
      {isAdmin && confirming && (
        <div style={{ background: "rgba(255,170,68,0.1)", border: "1px solid rgba(255,170,68,0.5)", borderRadius: "14px", padding: "16px 20px", marginBottom: "14px" }}>
          <div style={{ color: "#fff", fontSize: "1.5rem", fontWeight: 800, marginBottom: "4px" }}>
            Add {formatEuro(confirming.amount)} to {team}?
          </div>
          <div style={{ color: "rgba(255,255,255,0.65)", fontSize: "1.2rem", marginBottom: "14px" }}>
            This adds a Sponsorship income from {confirming.name} to the club&apos;s balance. You can fund the same sponsor again later.
          </div>
          {error && <div style={{ color: "#ff6b6b", fontSize: "1.2rem", marginBottom: "10px" }}>{error}</div>}
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button disabled={saving} onClick={handleFund} style={primaryBtn(!saving)}>{saving ? "Adding..." : "Confirm"}</button>
            <button disabled={saving} onClick={() => setConfirming(null)} style={secondaryBtn}>Cancel</button>
          </div>
        </div>
      )}

      <button onClick={onClose} style={secondaryBtn}>Close</button>
    </div>
  );
}
