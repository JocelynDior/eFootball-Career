import { useState, useEffect } from "react";
import { db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { isRegistered } from "../utils/squadContracts";
import { CLAUSES_PATH, triggerClause, raiseBid, settleReleaseClauses } from "../utils/releaseClause";
import { minimumBid } from "../utils/releaseRules";
import { card, input, button } from "./investorUi";

const money = n => `€${Number(n).toLocaleString("en-US")}`;

function left(ms) {
  if (ms <= 0) return "Time is up";
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s left`;
}

function Offer({ min, label, onSend }) {
  const [wage, setWage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true); setError("");
    try { const problem = await onSend(Number(wage.replace(/,/g, ""))); setError(problem); if (!problem) setWage(""); }
    catch (e) { setError(e.message); }
    setBusy(false);
  }
  return (
    <div style={{ marginTop: "12px" }}>
      <input style={input} value={wage} inputMode="numeric" onChange={e => setWage(e.target.value)} placeholder={`Wage per season, at least ${money(min)}`} />
      {error && <div style={{ color: "#ff6b6b", marginBottom: "8px" }}>{error}</div>}
      <button style={{ ...button, width: "100%" }} disabled={busy} onClick={send}>{busy ? "Checking…" : label}</button>
    </div>
  );
}

function useContests() {
  const [contests, setContests] = useState({});
  const [now, setNow] = useState(Date.now());
  useEffect(() => onValue(ref(db, CLAUSES_PATH), s => setContests(s.val() || {})), []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return [contests, now];
}

// Opened by the Release Clause button: find a player and trigger his clause.
export function ReleaseClauseSearch({ buyer }) {
  const [clubs, setClubs] = useState({});
  const [search, setSearch] = useState("");
  const [done, setDone] = useState("");
  useEffect(() => onValue(ref(db, "career_team_management"), s => setClubs(s.val() || {})), []);

  const q = search.trim().toLowerCase();
  const players = q ? Object.entries(clubs).flatMap(([club, data]) =>
    Object.entries(data.squad || {})
      .filter(([, p]) => Number(p.releaseClause) > 0 && !p.loanStatus && isRegistered(p) && String(p.name).toLowerCase().includes(q))
      .map(([id, p]) => ({ ...p, id, club }))) : [];

  return (
    <div style={{ width: "100%", color: "#fff" }}>
      <input style={input} value={search} onChange={e => { setSearch(e.target.value); setDone(""); }} placeholder="🔍 Search a player to trigger his release clause" />
      {done && <p style={{ color: "#00ff88" }}>{done} was triggered. Follow it in the Negotiations tab.</p>}
      {q && !players.length && <p style={{ color: "rgba(255,255,255,0.5)" }}>No signed player with a release clause matches.</p>}
      {players.map(p => (
        <div key={p.id} style={{ ...card, marginBottom: "12px" }}>
          <div style={{ fontSize: "2rem", fontWeight: 700 }}>{p.name}</div>
          <div>{p.club} · Clause {money(p.releaseClause)} · Wage {money(p.wagePerSeason)}</div>
          {buyer?.team && buyer.team !== p.club && (
            <Offer min={minimumBid(p.wagePerSeason)} label="Trigger release clause" onSend={async w => {
              const problem = await triggerClause(buyer, p.club, p.id, w);
              if (!problem) setDone(`${p.name}'s release clause`);
              return problem;
            }} />
          )}
        </div>
      ))}
    </div>
  );
}

// The contests themselves, shown in the Negotiations tab.
export function ReleaseClauseCards({ buyer, isAdmin }) {
  const [contests, now] = useContests();
  const due = Object.values(contests).some(c => c.status === "active" && now >= c.endsAt);
  useEffect(() => { if (due) settleReleaseClauses(); }, [due]);

  const canBid = !isAdmin && !!buyer?.team;
  const list = Object.values(contests).sort((a, b) => b.startedAt - a.startedAt);

  return (
    <>
      {list.map(c => {
        const open = c.status === "active" && now < c.endsAt;
        return (
          <div key={c.playerId} style={{ ...card, marginBottom: "14px" }}>
            <div style={{ fontSize: "2.4rem", fontWeight: 700 }}>{c.playerName}</div>
            <div>{c.fromClub} · Release clause {money(c.clause)}</div>
            <div style={{ margin: "8px 0", fontSize: "1.3rem" }}>Leading: <b>{c.leader}</b> at <b>{money(c.leadingWage)}</b> per season</div>
            <div style={{ color: open ? "#00ff88" : "#aaa", fontWeight: 700 }}>
              {open ? left(c.endsAt - now) : c.status === "completed" ? `Done: ${c.winner} at ${money(c.winningWage)}` : c.status === "failed" ? "Failed: no offer could be paid" : "Closing…"}
            </div>
            {Object.values(c.bids || {}).sort((a, b) => b.wage - a.wage).map((b, i) => (
              <div key={i} style={{ opacity: 0.6 }}>{b.team} · {money(b.wage)}</div>
            ))}
            {open && canBid && c.leader !== buyer.team && (
              <Offer min={minimumBid(c.leadingWage)} label={buyer.team === c.fromClub ? "Outbid to keep him" : "Outbid"} onSend={w => raiseBid(buyer, c.playerId, w)} />
            )}
          </div>
        );
      })}
    </>
  );
}
