import { useState, useEffect } from "react";
import { db } from "../firebase";
import { ref, onValue, update, remove } from "firebase/database";
import {
  FREE_AGENTS_PATH, SQUAD_MAX, activePlayers, getWageBudgetInfo, suggestSquadNumber, checkSquadNumber, signFreeAgent,
} from "../utils/squadContracts";

// The popup behind a Free Agents card (Transfer Market).
//   player   the free agent record, { id, name, ... } (kept live, so it reacts if someone else signs him)
//   isAdmin  true: edit wage and value, delete the player. false: a manager sees wage and value and can Sign.
//   manager  the logged-in manager (manager.team is the club that signs him)
// Signing is free of any fee: the manager only pays his wage per season. The first club to confirm gets him.

const money = (n) => `€${Number(n || 0).toLocaleString("en-US")}`;
const digits = (v, max = 12) => String(v).replace(/[^0-9]/g, "").slice(0, max);

const inputStyle = {
  width: "100%", padding: "20px 24px", background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.15)", borderRadius: "12px", color: "#fff",
  fontFamily: "inherit", fontSize: "1.8rem", outline: "none", boxSizing: "border-box",
};
const labelStyle = {
  color: "rgba(255,255,255,0.65)", fontSize: "1.3rem", display: "block", marginBottom: "8px",
  textTransform: "uppercase", letterSpacing: "0.8px", fontWeight: 700,
};
const btn = (bg, border, color = "#fff", enabled = true) => ({
  flex: 1, minWidth: "180px", padding: "20px", background: bg, border: `1px solid ${border}`,
  borderRadius: "12px", color, fontWeight: 700, fontSize: "1.8rem", cursor: enabled ? "pointer" : "not-allowed",
  fontFamily: "inherit", opacity: enabled ? 1 : 0.5, whiteSpace: "normal", overflowWrap: "anywhere",
});

function Row({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: "16px", padding: "16px 0", borderBottom: "1px solid rgba(255,255,255,0.07)", fontSize: "1.8rem" }}>
      <span style={{ color: "rgba(255,255,255,0.5)" }}>{label}</span>
      <span style={{ color: "#fff", fontWeight: 700, textAlign: "right", overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}

export default function FreeAgentModal({ player, isAdmin = false, manager = null, onClose }) {
  const playerId = player?.id;
  const team = manager?.team || null;

  const [fa, setFa] = useState(player || null);       // live record; null once he is gone
  const [gone, setGone] = useState(false);
  const [wage, setWage] = useState(Number(player?.wagePerSeason) > 0 ? String(player.wagePerSeason) : "");
  const [value, setValue] = useState(Number(player?.value) > 0 ? String(player.value) : "");
  const [step, setStep] = useState("view");           // "view" | "confirm" | "delete" | "done"
  const [number, setNumber] = useState("");
  const [askNumber, setAskNumber] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  // Keep the record live. If he is signed by another club (or deleted) while this is open, say so.
  useEffect(() => {
    if (!playerId) return;
    const unsub = onValue(ref(db, `${FREE_AGENTS_PATH}/${playerId}`), (snap) => {
      const v = snap.val();
      if (v) setFa({ ...v, id: playerId });
      else setGone(true);
    });
    return () => unsub();
  }, [playerId]);

  if (!fa) return null;

  const faWage = Number(fa.wagePerSeason) || 0;
  const faValue = Number(fa.value) || 0;
  const priced = faWage > 0 && faValue > 0;
  const canSign = !isAdmin && !!team && priced && !gone && step !== "done";

  async function handleSaveAdmin() {
    setError(""); setInfo("");
    const w = Number(wage), v = Number(value);
    if (!(w > 0) || !(v > 0)) { setError("Wage and value must both be more than 0."); return; }
    setBusy(true);
    try {
      await update(ref(db, `${FREE_AGENTS_PATH}/${playerId}`), { wagePerSeason: w, value: v });
      setInfo("Saved.");
    } catch (e) { setError("Could not save: " + e.message); }
    setBusy(false);
  }

  async function handleDelete() {
    setBusy(true); setError("");
    try {
      await remove(ref(db, `${FREE_AGENTS_PATH}/${playerId}`));
      onClose();
    } catch (e) { setError("Could not delete the player: " + e.message); setBusy(false); setStep("view"); }
  }

  // Sign pressed: show the wage notice. If his old number is not free in this squad, also ask for a number.
  async function handleStartSign() {
    setError(""); setInfo("");
    if (!team) { setError("You need a club to sign a player."); return; }
    setBusy(true);
    try {
      const { players } = await getWageBudgetInfo(team);
      const now = Date.now();
      if (activePlayers(players, now).length >= SQUAD_MAX) {
        setError(`Your squad is full (${SQUAD_MAX} players).`);
        setBusy(false);
        return;
      }
      const preferred = Number(fa.squadNumber);
      const oldFree = Number.isInteger(preferred) && preferred >= 1 && preferred <= 99 && checkSquadNumber(players, null, preferred, now).ok;
      setAskNumber(!oldFree);
      setNumber(String(suggestSquadNumber(players, preferred, now) || ""));
      setStep("confirm");
    } catch (e) { setError("Could not check your squad: " + e.message); }
    setBusy(false);
  }

  async function handleConfirmSign() {
    setError("");
    setBusy(true);
    try {
      const res = await signFreeAgent(team, playerId, { squadNumber: askNumber ? Number(number) : null, by: "manager" });
      if (res.ok) {
        setInfo(res.message);
        setStep("done");
      } else {
        const extra = res.kind === "wage" && res.outstanding > 0 ? `\nWage ${money(res.needed)} · Remaining wage budget ${money(Math.max(0, Math.floor(res.remaining || 0)))} · Outstanding ${money(res.outstanding)}` : "";
        setError(res.message + extra);
        setStep("view");
      }
    } catch (e) { setError("Signing failed: " + e.message); setStep("view"); }
    setBusy(false);
  }

  const title = step === "confirm" ? "SIGN FREE AGENT" : step === "delete" ? "DELETE FREE AGENT" : "FREE AGENT";

  return (
    <div style={{ color: "#fff", fontFamily: "inherit" }}>
      <h2 style={{ fontFamily: "'Bebas Neue', sans-serif", letterSpacing: "3px", color: "#FF1493", margin: "0 0 8px" }}>{title}</h2>
      <div style={{ fontSize: "2.4rem", fontWeight: 800, marginBottom: "6px", overflowWrap: "anywhere" }}>{fa.name || "Unknown player"}</div>
      <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.5rem", marginBottom: "20px" }}>
        {fa.formerClub ? `Former club: ${fa.formerClub}` : "Free agent"}
        {fa.position ? ` · ${fa.position}` : ""}
      </div>

      {gone && step !== "done" && (
        <div style={{ background: "rgba(255,170,0,0.12)", border: "1px solid #ffaa44", borderRadius: "12px", padding: "16px 20px", marginBottom: "18px", color: "#ffaa44", fontSize: "1.6rem", fontWeight: 700 }}>
          This player has already been signed or removed.
        </div>
      )}

      {/* ───── Admin: edit wage and value, delete ───── */}
      {isAdmin && !gone && step === "view" && (
        <>
          <div style={{ marginBottom: "18px" }}>
            <label style={labelStyle}>Wage per season (€)</label>
            <input value={wage} onChange={(e) => setWage(digits(e.target.value))} inputMode="numeric" placeholder="e.g. 2000000" style={inputStyle} />
          </div>
          <div style={{ marginBottom: "18px" }}>
            <label style={labelStyle}>Value (€)</label>
            <input value={value} onChange={(e) => setValue(digits(e.target.value))} inputMode="numeric" placeholder="e.g. 15000000" style={inputStyle} />
          </div>
        </>
      )}

      {/* ───── Manager: the numbers ───── */}
      {!isAdmin && step !== "done" && (
        <div style={{ marginBottom: "18px" }}>
          <Row label="Wage per season" value={faWage > 0 ? money(faWage) : "Not set yet"} />
          <Row label="Value" value={faValue > 0 ? money(faValue) : "Not set yet"} />
        </div>
      )}

      {!isAdmin && !priced && !gone && step === "view" && (
        <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.5rem", marginBottom: "14px" }}>
          The admin has not set this player's wage and value yet, so he can't be signed.
        </div>
      )}
      {!isAdmin && !team && step === "view" && (
        <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.5rem", marginBottom: "14px" }}>You need a club before you can sign a player.</div>
      )}

      {/* ───── Sign confirmation ───── */}
      {step === "confirm" && (
        <div style={{ marginBottom: "18px" }}>
          <div style={{ background: "rgba(255,20,147,0.1)", border: "1px solid rgba(255,20,147,0.4)", borderRadius: "12px", padding: "20px 24px", fontSize: "1.8rem", lineHeight: 1.4 }}>
            This player is free, but you will pay his wage of {money(faWage)} per season.
          </div>
          {askNumber && (
            <div style={{ marginTop: "18px" }}>
              <label style={labelStyle}>His old shirt number is taken. Pick a squad number (1–99)</label>
              <input value={number} onChange={(e) => setNumber(digits(e.target.value, 2))} inputMode="numeric" style={inputStyle} />
            </div>
          )}
        </div>
      )}

      {step === "delete" && (
        <div style={{ background: "rgba(255,50,50,0.12)", border: "1px solid rgba(255,50,50,0.4)", borderRadius: "12px", padding: "20px 24px", fontSize: "1.8rem", marginBottom: "18px" }}>
          Are you sure you want to delete this free agent? He disappears from the Free Agents list. This action can't be undone.
        </div>
      )}

      {step === "done" && (
        <div style={{ background: "rgba(0,255,136,0.1)", border: "1px solid rgba(0,255,136,0.4)", borderRadius: "12px", padding: "20px 24px", fontSize: "1.8rem", marginBottom: "18px", color: "#00ff88" }}>
          ✅ {info}
        </div>
      )}

      {error && (
        <div style={{ background: "rgba(255,50,50,0.12)", border: "1px solid rgba(255,50,50,0.4)", borderRadius: "12px", padding: "16px 20px", marginBottom: "18px", color: "#ff6b6b", fontSize: "1.6rem", whiteSpace: "pre-line" }}>
          {error}
        </div>
      )}
      {info && step !== "done" && (
        <div style={{ color: "#00ff88", fontSize: "1.6rem", marginBottom: "14px" }}>{info}</div>
      )}

      {/* ───── Buttons ───── */}
      <div style={{ display: "flex", gap: "14px", flexWrap: "wrap", marginTop: "10px" }}>
        {step === "view" && isAdmin && !gone && (
          <>
            <button onClick={handleSaveAdmin} disabled={busy} style={btn("#FF1493", "#FF1493", "#fff", !busy)}>{busy ? "Saving..." : "💾 Save"}</button>
            <button onClick={() => { setStep("delete"); setError(""); setInfo(""); }} disabled={busy} style={btn("rgba(255,50,50,0.15)", "rgba(255,50,50,0.4)", "#ff6b6b", !busy)}>🗑️ Delete</button>
          </>
        )}
        {step === "view" && !isAdmin && (
          <button onClick={handleStartSign} disabled={busy || !canSign} style={btn("#FF1493", "#FF1493", "#fff", !busy && canSign)}>{busy ? "Checking..." : "✍️ Sign"}</button>
        )}
        {step === "confirm" && (
          <>
            <button onClick={handleConfirmSign} disabled={busy || (askNumber && !(Number(number) >= 1))} style={btn("#FF1493", "#FF1493", "#fff", !busy && !(askNumber && !(Number(number) >= 1)))}>{busy ? "Signing..." : "✅ Confirm"}</button>
            <button onClick={() => { setStep("view"); setError(""); }} disabled={busy} style={btn("rgba(255,255,255,0.06)", "rgba(255,255,255,0.15)", "#fff", !busy)}>Back</button>
          </>
        )}
        {step === "delete" && (
          <>
            <button onClick={handleDelete} disabled={busy} style={btn("rgba(255,50,50,0.2)", "rgba(255,50,50,0.55)", "#ff6b6b", !busy)}>{busy ? "Deleting..." : "🗑️ Yes, Delete"}</button>
            <button onClick={() => setStep("view")} disabled={busy} style={btn("rgba(255,255,255,0.06)", "rgba(255,255,255,0.15)", "#fff", !busy)}>Cancel</button>
          </>
        )}
        {step !== "confirm" && step !== "delete" && (
          <button onClick={onClose} disabled={busy} style={btn("rgba(255,255,255,0.08)", "rgba(255,255,255,0.2)", "#fff", !busy)}>Close</button>
        )}
      </div>
    </div>
  );
}
