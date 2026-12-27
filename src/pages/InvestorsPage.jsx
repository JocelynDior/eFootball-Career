import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { db } from "../firebase";
import { ref, onValue, push, update, remove } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import Navbar from "../components/Navbar";
import Modal from "../components/Modal";
import { uploadToImgBB } from "../utils/imgUpload";
import { INVESTORS, money, capitalOf } from "../utils/investors";
import { card, input, button, ghost, title } from "../components/investorUi";

function InvestorForm({ investor, onClose }) {
  const [name, setName] = useState(investor.name || "");
  const [capital, setCapital] = useState(investor.id ? String(capitalOf(investor)) : "");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const total = Number(String(capital).replace(/,/g, "") || 0);
    if (!name.trim()) return setError("Enter the investor's name.");
    if (!Number.isFinite(total)) return setError("Capital must be a number.");
    setBusy(true); setError("");
    try {
      const logo = file ? await uploadToImgBB(file) : investor.logo || null;
      const id = investor.id || push(ref(db, INVESTORS)).key;
      const changes = { name: name.trim(), logo };
      const diff = total - (investor.id ? capitalOf(investor) : 0);
      if (diff) {
        const txId = push(ref(db, `${INVESTORS}/${id}/transactions`)).key;
        changes[`transactions/${txId}`] = { type: diff > 0 ? "income" : "expense", amount: Math.abs(diff), source: investor.id ? "Capital adjustment" : "Opening capital", createdAt: Date.now() };
      }
      await update(ref(db, `${INVESTORS}/${id}`), changes);
      onClose();
    } catch (e) {
      setError("Couldn't save. " + e.message);
      setBusy(false);
    }
  }

  return (
    <div style={{ color: "#fff" }}>
      <h3 style={{ ...title, fontSize: "2rem" }}>{investor.id ? "Edit investor" : "Add investor"}</h3>
      <input style={input} value={name} onChange={e => setName(e.target.value)} placeholder="Name, e.g. Morgan Bank" />
      <input style={input} value={capital} onChange={e => setCapital(e.target.value)} placeholder="Total capital (€)" inputMode="numeric" />
      <label style={{ display: "block", marginBottom: "6px" }}>Logo</label>
      <input style={input} type="file" accept="image/*" onChange={e => setFile(e.target.files[0] || null)} />
      {error && <div style={{ color: "#ff6b6b", marginBottom: "12px" }}>{error}</div>}
      <button style={button} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      {investor.id && (
        <button style={{ ...ghost, marginLeft: "12px" }} onClick={async () => {
          if (!confirm(`Delete ${investor.name} and all its assets and history?`)) return;
          await remove(ref(db, `${INVESTORS}/${investor.id}`));
          onClose();
        }}>Delete</button>
      )}
    </div>
  );
}

export default function InvestorsPage() {
  const { investorMode, investorKeyOn, unlockInvestorMode, lockInvestorMode } = useAdmin();
  const [investors, setInvestors] = useState(null);
  const [editing, setEditing] = useState(null);
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState("");
  const navigate = useNavigate();

  useEffect(() => onValue(ref(db, INVESTORS), snap => {
    setInvestors(Object.entries(snap.val() || {}).map(([id, v]) => ({ id, ...v })).sort((a, b) => capitalOf(b) - capitalOf(a)));
  }), []);

  return (
    <div style={{ minHeight: "100vh" }}>
      <Navbar />
      <div style={{ padding: "24px 20px 240px" }}>
        <h1 style={{ ...title, color: "#FF1493", fontSize: "3rem" }}>Investors</h1>

        {!investorMode && (
          <div style={{ display: "flex", gap: "8px" }}>
            <input style={input} type="password" value={key} onChange={e => setKey(e.target.value)} placeholder="Investor key" />
            <button style={{ ...button, marginBottom: "12px" }} onClick={() => setKeyError(unlockInvestorMode(key) ? "" : "Invalid investor key.")}>Unlock</button>
          </div>
        )}
        {keyError && !investorMode && <div style={{ color: "#ff6b6b" }}>{keyError}</div>}
        {investorKeyOn && <button style={{ ...ghost, marginRight: "12px", marginBottom: "16px" }} onClick={lockInvestorMode}>Leave investor mode</button>}
        {investorMode && <button style={{ ...button, marginBottom: "16px" }} onClick={() => setEditing({})}>+ Add investor</button>}

        {investors === null && <p style={{ color: "#fff" }}>Loading…</p>}
        {investors?.length === 0 && <p style={{ color: "rgba(255,255,255,0.5)" }}>No investors yet.</p>}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "20px" }}>
          {investors?.map(inv => (
            <div key={inv.id} style={{ ...card, textAlign: "center" }}>
              {inv.logo
                ? <img src={inv.logo} alt="" style={{ width: "140px", height: "140px", objectFit: "contain", display: "block", margin: "0 auto" }} />
                : <div style={{ fontSize: "6rem" }}>🏦</div>}
              <h2 style={{ ...title, fontSize: "2.4rem", margin: "16px 0" }}>{inv.name}</h2>
              <div style={{ opacity: 0.6, textTransform: "uppercase" }}>Total capital</div>
              <div style={{ fontSize: "2rem", fontWeight: 700, margin: "4px 0 20px" }}>{money(capitalOf(inv))}</div>
              <button style={button} onClick={() => navigate(`/investors/${inv.id}`)}>View investor</button>
              {investorMode && <button style={{ ...ghost, marginLeft: "8px" }} onClick={() => setEditing(inv)}>Edit finances</button>}
            </div>
          ))}
        </div>
      </div>
      <Modal active={!!editing} onClose={() => setEditing(null)}>
        {editing && <InvestorForm key={editing.id || "new"} investor={editing} onClose={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}
