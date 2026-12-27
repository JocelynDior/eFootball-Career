import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { db, PATHS } from "../firebase";
import { processClubLoanInstallments, getLoanStats, txDateFields } from "../utils/clubLoans";
import { ref, onValue, push, update, remove, get, runTransaction } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import Navbar from "../components/Navbar";
import TabBar from "../components/TabBar";
import LeagueHeadlineSlideshow from "../components/LeagueHeadlineSlideshow";
import { uploadToImgBB } from "../utils/imgUpload";
import { INVESTORS, money, capitalOf } from "../utils/investors";
import { card, input, button, ghost, title } from "../components/investorUi";

const TABS = [{ id: "assets", label: "ASSETS" }, { id: "finance", label: "FINANCE HISTORY" }, { id: "income", label: "INCOME" }];
const num = v => Number(String(v).replace(/,/g, ""));
const list = obj => Object.entries(obj || {}).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.createdAt - a.createdAt);

// Headline image shown at the top; investor mode can replace it.
function Headline({ id, canEdit }) {
  const [busy, setBusy] = useState(false);
  async function upload(file) {
    if (!file) return;
    setBusy(true);
    try {
      const imageUrl = await uploadToImgBB(file);
      await update(ref(db, `career_investor_${id}_settings/headlines/main`), { imageUrl });
    } catch (e) { alert("Upload failed. " + e.message); }
    setBusy(false);
  }
  return (
    <>
      <LeagueHeadlineSlideshow league={`investor_${id}`} />
      {canEdit && (
        <label style={{ ...ghost, display: "inline-block", margin: "12px 20px 0" }}>
          {busy ? "Uploading…" : "🖼️ Set headline image"}
          <input type="file" accept="image/*" hidden onChange={e => upload(e.target.files[0])} />
        </label>
      )}
    </>
  );
}

function Assets({ id, investor, canEdit }) {
  const [form, setForm] = useState({ name: "", value: "" });
  const [isClub, setIsClub] = useState(false);
  const [clubs, setClubs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => onValue(ref(db, PATHS.accounts), snap =>
    setClubs([...new Set(Object.values(snap.val() || {}).map(a => a.team).filter(Boolean))].sort())), []);

  async function add() {
    const name = form.name.trim();
    const value = num(form.value);
    setError("");
    if (!name) return setError("Enter the asset's name.");
    if (!(value >= 0) || form.value === "") return setError("Enter the price.");
    if (isClub && /[.#$\/\[\]]/.test(name)) return setError("Club names can't contain . # $ / [ ]");
    if (value > capitalOf(investor)) return setError("Not enough capital for this asset.");
    setBusy(true);
    try {
      if (isClub) {
        const all = Object.values((await get(ref(db, INVESTORS))).val() || {});
        const owned = all.some(i => Object.values(i.assets || {}).some(a => a.isClub && a.name.toLowerCase() === name.toLowerCase()));
        if (owned) throw new Error("An investor already owns that club.");
      }
      const assetId = push(ref(db, `${INVESTORS}/${id}/assets`)).key;
      const now = Date.now();
      const changes = { [`assets/${assetId}`]: { name, value, isClub, createdAt: now } };
      if (value) changes[`transactions/asset_${assetId}`] = { type: "expense", amount: value, source: `Acquired ${name}`, createdAt: now };
      await update(ref(db, `${INVESTORS}/${id}`), changes);
      setForm({ name: "", value: "" }); setIsClub(false);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  return (
    <>
      {canEdit && (
        <div style={{ ...card, marginBottom: "20px" }}>
          <input style={input} list="club-names" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Asset name, e.g. FC Barcelona" />
          <datalist id="club-names">{clubs.map(c => <option key={c} value={c} />)}</datalist>
          <input style={input} value={form.value} onChange={e => setForm({ ...form, value: e.target.value })} placeholder="Price (€)" inputMode="numeric" />
          <label style={{ display: "block", marginBottom: "12px" }}>
            <input type="checkbox" checked={isClub} onChange={e => setIsClub(e.target.checked)} /> This is a football club
          </label>
          {error && <div style={{ color: "#ff6b6b", marginBottom: "12px" }}>{error}</div>}
          <button style={button} disabled={busy} onClick={add}>{busy ? "Saving…" : "+ Add asset"}</button>
        </div>
      )}
      {list(investor.assets).map(a => (
        <div key={a.id} style={{ ...card, marginBottom: "14px" }}>
          <div style={{ fontWeight: 700, fontSize: "2.6rem", textAlign: "center", marginBottom: "14px" }}>{a.name}</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            {[["Acquired", new Date(a.createdAt).toLocaleDateString("en-GB")], ["Price", money(a.value)]].map(([label, v]) => (
              <div key={label} style={{ background: "rgba(255,255,255,0.05)", borderRadius: "12px", padding: "12px 16px" }}>
                <div style={{ opacity: 0.4, fontSize: "0.8rem", textTransform: "uppercase" }}>{label}</div>
                <div style={{ fontWeight: 700, fontSize: "1.1rem" }}>{v}</div>
              </div>
            ))}
          </div>
          {canEdit && <button style={{ ...ghost, marginTop: "12px", width: "100%" }} onClick={() => confirm(`Remove ${a.name}? The price is not refunded.`) && remove(ref(db, `${INVESTORS}/${id}/assets/${a.id}`))}>Remove</button>}
        </div>
      ))}
      {!investor.assets && <p style={{ color: "rgba(255,255,255,0.5)" }}>No assets yet.</p>}
    </>
  );
}

function useInvestorLoans(id) {
  const [loans, setLoans] = useState([]);
  useEffect(() => onValue(ref(db, PATHS.clubLoans), snap => {
    const mine = list(snap.val()).filter(l => l.lenderInvestorId === id);
    setLoans(mine);
    // Collect any repayments that have come due.
    [...new Set(mine.filter(l => l.status === "active").map(l => l.borrowerClub))].forEach(processClubLoanInstallments);
  }), [id]);
  return loans;
}

function Income({ id, investor }) {
  const loans = useInvestorLoans(id).filter(l => l.status === "active" || l.status === "completed");
  const received = list(investor.transactions).filter(t => t.loanId && t.type === "income");
  return (
    <>
      <div style={{ ...card, marginBottom: "16px" }}>Income from loans
        <div style={{ color: "#00cc66", fontWeight: 700, fontSize: "2rem" }}>{money(received.reduce((s, t) => s + t.amount, 0))}</div>
      </div>
      {loans.map(l => {
        const x = getLoanStats(l);
        return (
          <div key={l.id} style={{ ...card, marginBottom: "8px" }}>
            <b>{l.borrowerClub}</b> · {l.status}
            <div style={{ opacity: 0.6 }}>Lent {money(x.amount)} · {money(x.repaid)} of {money(x.repay)} repaid · profit when repaid {money(x.interest)}</div>
          </div>
        );
      })}
      {received.map(t => (
        <div key={t.id} style={{ ...card, marginBottom: "8px", display: "flex", justifyContent: "space-between", gap: "12px" }}>
          <span>{t.source}</span><b style={{ color: "#00cc66" }}>+{money(t.amount)}</b>
        </div>
      ))}
      {!loans.length && !received.length && <p style={{ color: "rgba(255,255,255,0.5)" }}>No income yet.</p>}
    </>
  );
}

// Capital over time.
function Graph({ txs }) {
  let total = 0;
  const points = [0, ...[...txs].reverse().map(t => (total += (t.type === "income" ? 1 : -1) * t.amount))];
  const min = Math.min(...points), span = Math.max(...points) - min || 1;
  const line = points.map((v, i) => `${(i / Math.max(points.length - 1, 1)) * 300},${110 - ((v - min) / span) * 100}`).join(" ");
  return (
    <svg viewBox="0 0 300 120" style={{ width: "100%", ...card, boxSizing: "border-box" }}>
      <polyline points={line} fill="none" stroke="#FF1493" strokeWidth="2" />
    </svg>
  );
}

function Finance({ id, investor, canEdit }) {
  const [tx, setTx] = useState({ type: "income", amount: "", source: "" });
  const [busy, setBusy] = useState(false);
  const loans = useInvestorLoans(id);
  const txs = list(investor.transactions);
  const sum = type => txs.filter(t => t.type === type).reduce((s, t) => s + t.amount, 0);

  async function addTx() {
    const amount = num(tx.amount);
    if (!(amount > 0) || !tx.source.trim()) return alert("Enter a description and an amount above 0.");
    await push(ref(db, `${INVESTORS}/${id}/transactions`), { type: tx.type, amount, source: tx.source.trim(), createdAt: Date.now() });
    setTx({ type: "income", amount: "", source: "" });
  }

  async function decide(loan, approve) {
    if (approve && loan.amount > capitalOf(investor)) return alert("Not enough capital for this loan.");
    setBusy(true);
    try {
      // Claim the request first so it can't be paid twice from two phones.
      const claim = await runTransaction(ref(db, `${PATHS.clubLoans}/${loan.id}/status`),
        s => (s === null || s === "pending" ? (approve ? "accepting" : "rejected") : undefined));
      if (claim.committed && approve) {
        const now = new Date();
        const common = { amount: loan.amount, ...txDateFields(now), createdAt: now.getTime(), loanId: loan.id, sentBy: "System (Investor Loan)" };
        await update(ref(db), {
          [`${PATHS.clubLoans}/${loan.id}/status`]: "active",
          [`${PATHS.clubLoans}/${loan.id}/acceptedAt`]: now.getTime(),
          [`${PATHS.clubLoans}/${loan.id}/startTs`]: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
          [`${INVESTORS}/${id}/transactions/loan_${loan.id}_out`]: { type: "expense", amount: loan.amount, source: `Loan to ${loan.borrowerClub}`, createdAt: now.getTime() },
          [`career_team_management/${loan.borrowerClub}/finance/transactions/loan_${loan.id}_in`]: { ...common, type: "income", category: "Loan Received", source: `Loan from ${investor.name}` },
        });
      }
    } catch (e) {
      alert("Couldn't update the request. " + e.message);
      if (approve) await update(ref(db, `${PATHS.clubLoans}/${loan.id}`), { status: "pending" });
    }
    setBusy(false);
  }

  return (
    <>
      <div style={{ display: "flex", gap: "12px", marginBottom: "16px" }}>
        <div style={{ ...card, flex: 1 }}>Made<div style={{ color: "#00cc66", fontWeight: 700, fontSize: "1.5rem" }}>{money(sum("income"))}</div></div>
        <div style={{ ...card, flex: 1 }}>Spent<div style={{ color: "#ff6b6b", fontWeight: 700, fontSize: "1.5rem" }}>{money(sum("expense"))}</div></div>
      </div>
      <Graph txs={txs} />

      {canEdit && (
        <div style={{ ...card, margin: "16px 0" }}>
          <select style={input} value={tx.type} onChange={e => setTx({ ...tx, type: e.target.value })}>
            <option value="income">Money made</option>
            <option value="expense">Money spent</option>
          </select>
          <input style={input} value={tx.source} onChange={e => setTx({ ...tx, source: e.target.value })} placeholder="Description" />
          <input style={input} value={tx.amount} onChange={e => setTx({ ...tx, amount: e.target.value })} placeholder="Amount (€)" inputMode="numeric" />
          <button style={button} onClick={addTx}>+ Add transaction</button>
        </div>
      )}

      <h2 style={{ ...title, color: "#fff" }}>Loan requests</h2>
      {loans.map(l => (
        <div key={l.id} style={{ ...card, marginBottom: "8px" }}>
          <b>{l.borrowerClub}</b> · {money(l.amount)} · repays {money(l.repayAmount)} in {l.installments} · {l.status}
          {canEdit && l.status === "pending" && (
            <div style={{ marginTop: "8px" }}>
              <button style={button} disabled={busy} onClick={() => decide(l, true)}>Approve</button>
              <button style={{ ...ghost, marginLeft: "8px" }} disabled={busy} onClick={() => decide(l, false)}>Decline</button>
            </div>
          )}
        </div>
      ))}
      {!loans.length && <p style={{ color: "rgba(255,255,255,0.5)" }}>No loan requests.</p>}

      <h2 style={{ ...title, color: "#fff" }}>Transactions</h2>
      {txs.map(t => (
        <div key={t.id} style={{ ...card, marginBottom: "8px", display: "flex", justifyContent: "space-between", gap: "12px" }}>
          <span>{t.source}<br /><small style={{ opacity: 0.5 }}>{new Date(t.createdAt).toLocaleDateString("en-GB")}</small></span>
          <b style={{ color: t.type === "income" ? "#00cc66" : "#ff6b6b" }}>{t.type === "income" ? "+" : "-"}{money(t.amount)}</b>
        </div>
      ))}
    </>
  );
}

export default function InvestorDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { investorMode } = useAdmin();
  const [investor, setInvestor] = useState(undefined);
  const [tab, setTab] = useState("assets");

  useEffect(() => onValue(ref(db, `${INVESTORS}/${id}`), snap => setInvestor(snap.val())), [id]);

  return (
    <div style={{ minHeight: "100vh" }}>
      <Navbar />
      {investor && <Headline id={id} canEdit={investorMode} />}
      <div style={{ padding: "20px 20px 240px" }}>
        <button style={ghost} onClick={() => navigate("/investors")}>← Investors</button>
        {investor === undefined && <p style={{ color: "#fff" }}>Loading…</p>}
        {investor === null && <p style={{ color: "#fff" }}>Investor not found.</p>}
        {investor && (
          <>
            <h1 style={{ ...title, color: "#FF1493", fontSize: "3rem", textAlign: "center" }}>{investor.name}</h1>
            <TabBar tabs={TABS} activeTab={tab} onTabChange={setTab} />
            {tab === "assets" && <Assets id={id} investor={investor} canEdit={investorMode} />}
            {tab === "finance" && <Finance id={id} investor={investor} canEdit={investorMode} />}
            {tab === "income" && <Income id={id} investor={investor} />}
          </>
        )}
      </div>
    </div>
  );
}
