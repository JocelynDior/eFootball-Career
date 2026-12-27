import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { db } from "../firebase";
import { ref, onValue, push, update, remove, runTransaction } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import { useBuyer } from "../hooks/useBuyer";
import Navbar from "../components/Navbar";
import TabBar from "../components/TabBar";
import LeagueHeadlineSlideshow from "../components/LeagueHeadlineSlideshow";
import { uploadToImgBB } from "../utils/imgUpload";
import { INVESTORS, money, capitalOf } from "../utils/investors";
import { card, input, button, ghost, title } from "../components/investorUi";

const TABS = [{ id: "assets", label: "ASSETS" }, { id: "finance", label: "FINANCE HISTORY" }];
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
  const [file, setFile] = useState(null);
  const [pay, setPay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add() {
    const value = num(form.value || 0);
    setError("");
    if (!form.name.trim()) return setError("Enter the asset's name.");
    if (!(value >= 0)) return setError("Value must be a number.");
    if (pay && value > capitalOf(investor)) return setError("Not enough capital for this asset.");
    setBusy(true);
    try {
      const image = file ? await uploadToImgBB(file) : null;
      const assetId = push(ref(db, `${INVESTORS}/${id}/assets`)).key;
      const changes = { [`assets/${assetId}`]: { name: form.name.trim(), value, image, createdAt: Date.now() } };
      if (pay && value) changes[`transactions/asset_${assetId}`] = { type: "expense", amount: value, source: `Bought ${form.name.trim()}`, createdAt: Date.now() };
      await update(ref(db, `${INVESTORS}/${id}`), changes);
      setForm({ name: "", value: "" }); setFile(null); setPay(false);
    } catch (e) { setError("Couldn't save. " + e.message); }
    setBusy(false);
  }

  return (
    <>
      {canEdit && (
        <div style={{ ...card, marginBottom: "20px" }}>
          <input style={input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Asset name" />
          <input style={input} value={form.value} onChange={e => setForm({ ...form, value: e.target.value })} placeholder="Value (€)" inputMode="numeric" />
          <input style={input} key={file ? "chosen" : "empty"} type="file" accept="image/*" onChange={e => setFile(e.target.files[0] || null)} />
          <label style={{ display: "block", marginBottom: "12px" }}>
            <input type="checkbox" checked={pay} onChange={e => setPay(e.target.checked)} /> Pay for it from total capital
          </label>
          {error && <div style={{ color: "#ff6b6b", marginBottom: "12px" }}>{error}</div>}
          <button style={button} disabled={busy} onClick={add}>{busy ? "Saving…" : "+ Add asset"}</button>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "16px" }}>
        {list(investor.assets).map(a => (
          <div key={a.id} style={{ ...card, textAlign: "center" }}>
            {a.image && <img src={a.image} alt="" style={{ width: "100%", aspectRatio: "4/3", objectFit: "cover", borderRadius: "12px" }} />}
            <h3 style={{ ...title, fontSize: "1.8rem" }}>{a.name}</h3>
            <div style={{ fontWeight: 700, fontSize: "1.3rem" }}>{money(a.value)}</div>
            {canEdit && <button style={{ ...ghost, marginTop: "12px" }} onClick={() => confirm(`Remove ${a.name}?`) && remove(ref(db, `${INVESTORS}/${id}/assets/${a.id}`))}>Remove</button>}
          </div>
        ))}
      </div>
      {!investor.assets && <p style={{ color: "rgba(255,255,255,0.5)" }}>No assets yet.</p>}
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
  const buyer = useBuyer();
  const [tx, setTx] = useState({ type: "income", amount: "", source: "" });
  const [loan, setLoan] = useState("");
  const [busy, setBusy] = useState(false);
  const txs = list(investor.transactions);
  const sum = type => txs.filter(t => t.type === type).reduce((s, t) => s + t.amount, 0);

  async function addTx() {
    const amount = num(tx.amount);
    if (!(amount > 0) || !tx.source.trim()) return alert("Enter a description and an amount above 0.");
    await push(ref(db, `${INVESTORS}/${id}/transactions`), { type: tx.type, amount, source: tx.source.trim(), createdAt: Date.now() });
    setTx({ type: "income", amount: "", source: "" });
  }

  async function requestLoan() {
    const amount = num(loan);
    if (!(amount > 0)) return alert("Enter an amount above 0.");
    await push(ref(db, `${INVESTORS}/${id}/loanRequests`), { team: buyer.team, byName: buyer.username, amount, status: "pending", createdAt: Date.now() });
    setLoan("");
  }

  async function decide(request, approve) {
    if (approve && request.amount > capitalOf(investor)) return alert("Not enough capital for this loan.");
    setBusy(true);
    try {
      // Claim the request first so it can't be paid twice from two phones.
      const claim = await runTransaction(ref(db, `${INVESTORS}/${id}/loanRequests/${request.id}/status`),
        s => (s === null || s === "pending" ? (approve ? "approved" : "declined") : undefined));
      if (claim.committed && approve) {
        const now = new Date();
        await update(ref(db), {
          [`${INVESTORS}/${id}/transactions/loan_${request.id}`]: { type: "expense", amount: request.amount, source: `Loan to ${request.team}`, createdAt: now.getTime() },
          [`career_team_management/${request.team}/finance/transactions/investor_${request.id}`]: {
            type: "income", category: "Loan Received", source: `Investor loan · ${investor.name}`, amount: request.amount,
            month: now.toLocaleString("en-US", { month: "long" }), monthIndex: now.getMonth(), year: now.getFullYear(),
            createdAt: now.getTime(), sentBy: "System (Investor)",
          },
        });
      }
    } catch (e) { alert("Couldn't update the request. " + e.message); }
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
      {buyer?.team && buyer.role !== "investor" && (
        <div style={{ display: "flex", gap: "8px" }}>
          <input style={input} value={loan} onChange={e => setLoan(e.target.value)} placeholder={`Loan amount for ${buyer.team} (€)`} inputMode="numeric" />
          <button style={{ ...button, marginBottom: "12px" }} onClick={requestLoan}>Request loan</button>
        </div>
      )}
      {list(investor.loanRequests).map(r => (
        <div key={r.id} style={{ ...card, marginBottom: "8px" }}>
          <b>{r.team}</b> · {money(r.amount)} · {r.status}
          {canEdit && r.status === "pending" && (
            <div style={{ marginTop: "8px" }}>
              <button style={button} disabled={busy} onClick={() => decide(r, true)}>Approve</button>
              <button style={{ ...ghost, marginLeft: "8px" }} disabled={busy} onClick={() => decide(r, false)}>Decline</button>
            </div>
          )}
        </div>
      ))}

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
            {tab === "assets"
              ? <Assets id={id} investor={investor} canEdit={investorMode} />
              : <Finance id={id} investor={investor} canEdit={investorMode} />}
          </>
        )}
      </div>
    </div>
  );
}
