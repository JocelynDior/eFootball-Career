import { useState, useEffect } from "react";
import { db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { isExpired } from "../utils/squadContracts";
import { exerciseBuyBack, endLoan } from "../utils/playerMoves";
import { card, input, button } from "./investorUi";

const money = n => `€${Number(n).toLocaleString("en-US")}`;

function ClauseCard({ item }) {
  const { club, holder, id, p, kind } = item;
  const [wage, setWage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run() {
    const question = kind === "back" ? `Buy ${p.name} back for ${money(p.buyBack.price)}?` : `Cancel the loan and bring ${p.name} back?`;
    if (!window.confirm(question)) return;
    setBusy(true); setError("");
    try {
      if (kind === "back") setError(await exerciseBuyBack(club, holder, id, Number(wage.replace(/,/g, ""))));
      else await endLoan(club, p.loanClub, p.name);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  return (
    <div style={{ ...card, marginBottom: "14px", color: "#fff" }}>
      <div style={{ fontSize: "2rem", fontWeight: 700 }}>{p.name}</div>
      {kind === "back" ? (
        <>
          <div style={{ marginBottom: "10px" }}>Buy-back clause · {club} can re-sign him from {holder} for {money(p.buyBack.price)}</div>
          <input style={input} value={wage} inputMode="numeric" onChange={e => setWage(e.target.value)} placeholder={`Wage per season, at least ${money(p.wagePerSeason || 1)}`} />
        </>
      ) : (
        <div style={{ marginBottom: "10px" }}>Call-back clause · on loan from {club} to {p.loanClub}</div>
      )}
      {error && <div style={{ color: "#ff6b6b", marginBottom: "8px" }}>{error}</div>}
      <button style={{ ...button, width: "100%" }} disabled={busy} onClick={run}>{busy ? "Working…" : kind === "back" ? "Buy him back" : "Call him back"}</button>
    </div>
  );
}

// The buy-back and call-back clauses your club (or clubs) can use. They never expire.
export default function BuyBackCards({ buyer }) {
  const [clubs, setClubs] = useState({});
  useEffect(() => onValue(ref(db, "career_team_management"), s => setClubs(s.val() || {})), []);
  const mine = buyer?.role === "investor" ? buyer.clubs : buyer?.team ? [buyer.team] : [];

  const items = Object.entries(clubs).flatMap(([holder, data]) =>
    Object.entries(data.squad || {}).flatMap(([id, p]) => {
      if (mine.includes(p.buyBack?.club) && p.buyBack.club !== holder && !p.loanStatus && !isExpired(p)) return [{ kind: "back", club: p.buyBack.club, holder, id, p }];
      if (p.callBack && p.loanStatus === "out" && mine.includes(holder)) return [{ kind: "call", club: holder, holder, id, p }];
      return [];
    }));

  return <>{items.map(item => <ClauseCard key={`${item.holder}_${item.id}`} item={item} />)}</>;
}
