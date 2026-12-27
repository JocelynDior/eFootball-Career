import { useState } from "react";
import { db, PATHS } from "../firebase";
import { ref, get, push, update } from "firebase/database";

const field = { flex: 1, minWidth: 0, padding: "14px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.35)", borderRadius: "12px", color: "#fff", fontSize: "1.2rem" };

export default function InvestorTeams({ investor, activeTeam }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const base = `${PATHS.accounts}/${investor.uid}`;
  const teams = Object.values(investor.teams || {});

  async function addTeam() {
    const team = name.trim();
    setError("");
    if (!team) return;
    if (/[.#$\/\[\]]/.test(team)) return setError("Team names can't contain . # $ / [ ]");
    const accounts = Object.entries((await get(ref(db, PATHS.accounts))).val() || {});
    const same = t => String(t).toLowerCase() === team.toLowerCase();
    const owned = accounts.some(([, a]) => (a.team && same(a.team)) || Object.values(a.teams || {}).some(same));
    if (owned) return setError("That team already has an owner.");
    const key = push(ref(db, `${base}/teams`)).key;
    await update(ref(db, base), { [`teams/${key}`]: team, activeTeam: team });
    setName("");
  }

  return (
    <div style={{ marginBottom: "20px", padding: "20px", borderRadius: "16px", border: "1px solid rgba(255,20,147,0.25)", background: "rgba(255,255,255,0.04)", color: "#fff" }}>
      <div style={{ fontWeight: 700, fontSize: "1.3rem", marginBottom: "12px" }}>Your teams</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
        {teams.length === 0 && <span style={{ opacity: 0.6 }}>No teams yet. Add one to start buying.</span>}
        {teams.map(t => (
          <button key={t} onClick={() => update(ref(db, base), { activeTeam: t })} style={{ padding: "12px 18px", borderRadius: "30px", border: "1px solid #FF1493", background: t === activeTeam ? "#FF1493" : "transparent", color: "#fff", fontWeight: 700, fontSize: "1.1rem", cursor: "pointer" }}>{t}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: "8px" }}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="New team name" style={field} />
        <button onClick={addTeam} style={{ padding: "14px 22px", borderRadius: "12px", border: "none", background: "#FF1493", color: "#fff", fontWeight: 700, cursor: "pointer" }}>Add</button>
      </div>
      {error && <div style={{ color: "#ff6b6b", marginTop: "8px" }}>{error}</div>}
    </div>
  );
}
