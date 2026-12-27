import { useState, useEffect } from "react";
import ReactDOM from "react-dom";
import { db } from "../firebase";
import { ref, update, onValue } from "firebase/database";
import {
  SQUAD_ROLES, SQUAD_MAX, CONTRACT_DAYS, FIRST_SIGNING_FEE, SIGNING_CONTRACT_DAYS, EXPIRED_MESSAGE,
  isComplete, isExpired, isRegistered, daysLeft, getStatus, STATUS_LABELS, squadRoleLabel,
  squadCounts, checkRoleLimit, checkSquadNumber, signContract, renewContract, deletePlayer, releasePlayer, checkWageBudgetFor,
} from "../utils/squadContracts";
import { checkWageFits } from "../utils/budgets";

const POSITIONS = ["GK","LB","CB","RB","LWB","RWB","CDM","CM","CAM","LM","RM","LW","RW","CF","ST"];

// Every text and number in this popup is shown at double size.
const TEXT_SCALE = 2;
const fs = (rem) => `${rem * TEXT_SCALE}rem`;

const DELETE_CONFIRM = "Are you sure you want to delete this player? This action can't be undone.";
const RELEASE_CONFIRM = "Are you sure you want to release this player? He leaves the club and joins the Free Agents list in the Transfer Market, where any club can sign him. His wage payments stop, which frees wage budget straight away. The signing fee is not refunded and wages already paid stay paid. This action can't be undone.";
const RELEASE_CONFIRM_EXPIRED = "This player's contract has expired. Releasing him removes him from your squad and puts him on the Free Agents list in the Transfer Market. This action can't be undone.";
const releaseConfirmLoanedIn = (from) => `Are you sure? The loan ends and he goes back to ${from || "his own club"}. This action can't be undone.`;

const inputStyle = {
  width: "100%", padding: "22px 28px", background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.15)", borderRadius: "12px", color: "#fff",
  fontFamily: "inherit", fontSize: fs(2), outline: "none", boxSizing: "border-box",
};
const labelStyle = {
  color: "rgba(255,255,255,0.65)", fontSize: fs(1.5), display: "block", marginBottom: "8px",
  textTransform: "uppercase", letterSpacing: "0.8px", fontWeight: 700, overflowWrap: "anywhere",
};
const btn = (bg, border, color = "#fff") => ({
  flex: 1, minWidth: "180px", padding: "20px", background: bg, border: `1px solid ${border}`,
  borderRadius: "12px", color, fontWeight: 700, fontSize: fs(1.9), cursor: "pointer", fontFamily: "inherit",
  whiteSpace: "normal", overflowWrap: "anywhere",
});

const money = (n) => `€${Number(n || 0).toLocaleString("en-US")}`;
// 500000 -> "€500k", 1000000 -> "€1M"
const moneyShort = (n) => {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `€${+(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `€${+(v / 1_000).toFixed(1)}k`;
  return `€${v}`;
};
const fmtDate = (ts) => (ts ? new Date(Number(ts)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
const digits = (v, max) => String(v).replace(/[^0-9]/g, "").slice(0, max);

const SIGNING_MONTHS = Math.round(SIGNING_CONTRACT_DAYS / 30);

// A failed signing/registration explained with the numbers: what is needed, what there is and what is outstanding.
const signedMoney = (n) => `${Number(n) < 0 ? "-" : ""}${money(Math.abs(Math.floor(Number(n) || 0)))}`;
function failureText(res) {
  const out = Math.ceil(Number(res?.outstanding) || 0);
  if (!(out > 0)) return res?.message || "Something went wrong.";
  if (res.kind === "fee") {
    return `${res.message}\nSigning fee ${money(res.needed)} · Balance ${signedMoney(res.balance)} · Outstanding ${money(out)}`;
  }
  return `${res.message}\nWage ${money(res.needed)} · Remaining wage budget ${signedMoney(res.remaining)} · Outstanding ${money(out)}`;
}

function Row({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: "16px", padding: "16px 0", borderBottom: "1px solid rgba(255,255,255,0.07)", fontSize: fs(1.8) }}>
      <span style={{ color: "rgba(255,255,255,0.5)" }}>{label}</span>
      <span style={{ color: "#fff", fontWeight: 700, textAlign: "right", overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}

// Add / edit sheet + contract flow.
//   player      existing player (or null when adding to an empty slot)
//   role, slotIndex   where a NEW player goes ("starting" | "bench" | "reserve")
//   allPlayers  every player in the squad (for role / number limits)
export default function PlayerContractModal({ team, player = null, role = "reserve", slotIndex = 0, allPlayers = [], isAdmin = false, onClose }) {
  const now = Date.now();
  const teamPath = `career_team_management/${team}/squad`;
  const by = isAdmin ? "admin" : "manager";

  const existing = player;
  const isLoanedOut = existing?.loanStatus === "out";
  const isLoanedIn = existing?.loanStatus === "in";
  const expired = !!existing && isExpired(existing, now);
  const signed = !!existing?.contract?.signedAt;
  const active = !!existing && isRegistered(existing, now);

  const [view, setView] = useState(expired ? "expired" : signed || isLoanedOut ? "review" : "form");
  // "form" | "notice" | "review" | "renew" | "expired"
  const [savedId, setSavedId] = useState(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingRelease, setConfirmingRelease] = useState(false);
  const [form, setForm] = useState({
    name: existing?.name || "",
    squadNumber: Number(existing?.squadNumber) > 0 ? String(existing.squadNumber) : "",
    wagePerSeason: Number(existing?.wagePerSeason) > 0 ? String(existing.wagePerSeason) : "",
    value: Number(existing?.value) > 0 ? String(existing.value) : "",
    position: existing?.position || "",
    releaseClause: Number(existing?.releaseClause) > 0 ? String(existing.releaseClause) : "",
    // A new player starts with no role picked. Players saved before this field existed count as rotation.
    squadRole: existing ? (existing.squadRole ?? "rotation") : "",
  });
  const [renewName, setRenewName] = useState(existing?.name || "");
  const [renewWage, setRenewWage] = useState(Number(existing?.wagePerSeason) > 0 ? String(existing.wagePerSeason) : "");
  const [renewClause, setRenewClause] = useState(Number(existing?.releaseClause) > 0 ? String(existing.releaseClause) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const selfId = existing?.id || savedId;

  // Club balance, live, so the remaining wage budget on screen stays current.
  const [balance, setBalance] = useState(null);
  useEffect(() => {
    if (!team) return;
    const unsub = onValue(ref(db, `career_team_management/${team}/finance/transactions`), (snap) => {
      const data = snap.val();
      setBalance(data ? Object.values(data).reduce((sum, tx) => {
        const amt = Number(tx?.amount) || 0;
        return tx?.type === "income" ? sum + amt : sum - amt;
      }, 0) : 0);
    }, () => setBalance(0));
    return () => unsub();
  }, [team]);
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setError(""); };

  const parsed = {
    name: form.name.trim(),
    squadNumber: form.squadNumber === "" ? 0 : Number(form.squadNumber),
    wagePerSeason: form.wagePerSeason === "" ? 0 : Number(form.wagePerSeason),
    value: form.value === "" ? 0 : Number(form.value),
  };
  // Register needs name, squad number, wage, value AND a squad role.
  const formComplete = isComplete(parsed) && !!form.squadRole;
  // Wage budget = 30% of balance − wages of every signed player. Null until the balance has loaded.
  const wageFit = balance === null ? null : checkWageFits(balance, allPlayers, parsed.wagePerSeason, { excludePlayerId: selfId, now });
  // What the review screen shows
  const current = { ...(existing || {}), ...parsed, position: form.position, squadRole: form.squadRole };
  const status = getStatus(existing && signed ? existing : { ...current, contract: existing?.contract }, now);

  // ── Save (works even when a mandatory field is missing → label "Invalid") ──
  async function persist() {
    if (!parsed.name && !parsed.squadNumber && !parsed.wagePerSeason && !parsed.value) {
      return { ok: false, message: "Enter at least one detail before saving." };
    }
    if (parsed.squadNumber) {
      const c = checkSquadNumber(allPlayers, selfId, parsed.squadNumber, now);
      if (!c.ok) return { ok: false, message: c.message };
    }
    const r = checkRoleLimit(allPlayers, selfId, form.squadRole, now);
    if (!r.ok) return { ok: false, message: r.message };
    if (!selfId && squadCounts(allPlayers, now).total >= SQUAD_MAX) {
      return { ok: false, message: `The squad is full (${SQUAD_MAX} players).` };
    }
    const id = selfId || `${role}_${slotIndex}_${Date.now()}`;
    await update(ref(db, `${teamPath}/${id}`), {
      id,
      name: parsed.name,
      position: form.position || "",
      role: existing?.role || role,
      slotIndex: existing?.slotIndex ?? slotIndex,
      squadNumber: parsed.squadNumber,
      wagePerSeason: parsed.wagePerSeason,
      value: parsed.value,
      squadRole: form.squadRole,
      releaseClause: Number(form.releaseClause) || null,
    });
    setSavedId(id);
    return { ok: true, id };
  }

  async function handleSave() {
    setBusy(true); setError("");
    try {
      const res = await persist();
      if (!res.ok) setError(res.message); else onClose();
    } catch (e) { setError("Save failed: " + e.message); }
    setBusy(false);
  }

  async function handleRegister() {
    setBusy(true); setError("");
    try {
      // Same rule as signing, read fresh from the database. Nothing is saved if the wage does not fit.
      const fit = await checkWageBudgetFor(team, parsed.wagePerSeason, selfId);
      if (!fit.ok) { setError(failureText(fit)); setBusy(false); return; }
      const res = await persist();
      if (!res.ok) setError(res.message); else setView("notice");
    } catch (e) { setError("Save failed: " + e.message); }
    setBusy(false);
  }

  // Charges the signing fee, signs the contract and sets up the daily wage.
  async function handleSign() {
    setBusy(true); setError("");
    const res = await signContract(team, selfId, by);
    setBusy(false);
    if (res.ok) onClose(); else setError(failureText(res));
  }

  // Back to editing. Nothing is discarded: the form keeps every value and the player is already saved.
  function handleReviewContract() {
    setView("form"); setError("");
  }

  // Renewal: any wage above 0 is allowed (no fee, no cap). Shown only as information: what is left of the
  // wage budget once this wage replaces the player's current one.
  const renewWageNum = renewWage === "" ? 0 : Number(renewWage);
  const canSignRenewal = !!renewName.trim() && renewWageNum > 0;
  const renewBudgetLeft = balance === null || !existing
    ? null
    : checkWageFits(balance, allPlayers, renewWageNum, { excludePlayerId: existing.id, now }).remaining - renewWageNum;

  async function handleRenew() {
    setBusy(true); setError("");
    const res = await renewContract(team, existing.id, { name: renewName, wagePerSeason: Number(renewWage), by });
    if (res.ok) await update(ref(db, `career_team_management/${team}/squad/${existing.id}`), { releaseClause: Number(renewClause) || null });
    setBusy(false);
    if (res.ok) onClose(); else setError(res.message); // the player keeps his slot either way
  }

  // Manager can delete before signing; once signed only the admin can.
  const canDelete = !!selfId && !isLoanedOut && (isAdmin || !signed);
  async function handleDelete() {
    if (!canDelete) return;
    setBusy(true); setError("");
    try {
      const res = await deletePlayer(team, selfId); // also stops the player's wages
      if (res.ok) onClose(); else { setError(res.message); setConfirmingDelete(false); }
    } catch (e) { setError("Delete failed: " + e.message); setConfirmingDelete(false); }
    setBusy(false);
  }

  // Release: any signed player (expired contracts too) who is not out on loan. Managers (their own players)
  // and the admin can both do it. It is free. A released player joins the Free Agents list; a player on loan IN
  // goes back to his own club instead.
  const canRelease = !!existing && signed && !isLoanedOut;
  const releaseBlockedReason = !existing || canRelease ? "" :
    isLoanedOut ? `Release is blocked: he is on loan${existing.loanClub ? ` to ${existing.loanClub}` : ""} and can't be released until he returns.` :
    "Release is blocked: only a signed player can be released. An unsigned player can be deleted instead.";
  const deleteBlockedReason = !existing || canDelete ? "" :
    isLoanedOut ? "Delete is blocked: he is out on loan." :
    "Delete is blocked: only the admin can delete a signed player. Release him instead.";
  const releaseConfirmText = isLoanedIn ? releaseConfirmLoanedIn(existing?.loanFrom) : expired ? RELEASE_CONFIRM_EXPIRED : RELEASE_CONFIRM;
  const releaseWord = isLoanedIn ? "Return" : "Release";
  async function handleRelease() {
    if (!canRelease) return;
    setBusy(true); setError("");
    try {
      const res = await releasePlayer(team, existing.id, { by });
      if (res.ok) onClose(); else { setError(res.message); setConfirmingRelease(false); }
    } catch (e) { setError("Release failed: " + e.message); setConfirmingRelease(false); }
    setBusy(false);
  }

  // The four contract actions share one 2x2 grid. The ones that don't apply to this player are greyed out.
  const canRegister = !signed && !isLoanedOut && formComplete;
  const canRenew = active && !isLoanedOut;
  const canSave = !signed && !isLoanedOut;
  const showGrid = !confirmingDelete && !confirmingRelease && (view === "form" || view === "review" || view === "expired");
  const gridBtn = (bg, border, color, enabled) => ({
    ...btn(bg, border, color), flex: "none", minWidth: 0, width: "100%",
    opacity: enabled && !busy ? 1 : 0.35, cursor: enabled && !busy ? "pointer" : "not-allowed",
  });
  const greyBg = ["rgba(255,255,255,0.06)", "rgba(255,255,255,0.12)"];

  const slotText = existing
    ? (existing.role === "starting" ? "Starting XI" : existing.role === "bench" ? "Bench" : "Reserves")
    : (role === "starting" ? `Starting XI · Slot ${slotIndex + 1}` : role === "bench" ? `Bench · Slot ${slotIndex + 1}` : "Reserves");

  const title =
    confirmingDelete ? "DELETE PLAYER" :
    confirmingRelease ? (isLoanedIn ? "RETURN PLAYER" : "RELEASE PLAYER") :
    view === "notice" ? "REGISTER PLAYER" :
    view === "renew" ? "RENEW CONTRACT" :
    view === "expired" ? "CONTRACT EXPIRED" :
    view === "review" ? "REVIEW PLAYER" :
    existing || savedId ? "EDIT PLAYER" : "ADD PLAYER";

  const playerLabel = parsed.name || "this player";

  return ReactDOM.createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", fontFamily: "'Inter', sans-serif" }} onClick={onClose}>
      <div style={{ background: "#0a0015", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "24px", padding: "clamp(24px, 5vw, 56px)", maxWidth: "960px", width: "100%", position: "relative", maxHeight: "92vh", overflowY: "auto", boxSizing: "border-box" }} onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} aria-label="Close" style={{ position: "absolute", top: "14px", right: "14px", background: "rgba(255,255,255,0.1)", border: "none", color: "#fff", borderRadius: "50%", width: "84px", height: "84px", cursor: "pointer", fontSize: fs(1.4) }}>✕</button>

        <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: fs(3.6), letterSpacing: "2px", marginBottom: "6px", paddingRight: "96px", overflowWrap: "anywhere", lineHeight: 1.05 }}>{title}</div>
        <div style={{ color: "rgba(255,255,255,0.35)", fontSize: fs(1.5), marginBottom: "24px", textTransform: "uppercase", letterSpacing: "1px" }}>{slotText}</div>

        {isLoanedOut && <div style={{ background: "rgba(255,170,0,0.15)", border: "1px solid #ffaa44", borderRadius: "12px", padding: "14px 18px", marginBottom: "18px", color: "#ffaa44", fontSize: fs(1.8), fontWeight: 700 }}>🔁 On Loan to {existing.loanClub || "another club"}</div>}
        {isLoanedIn && <div style={{ background: "rgba(255,170,0,0.15)", border: "1px solid #ffaa44", borderRadius: "12px", padding: "14px 18px", marginBottom: "18px", color: "#ffaa44", fontSize: fs(1.8), fontWeight: 700 }}>🔁 On Loan from {existing.loanFrom || "another club"}</div>}

        {/* ───────── DELETE CONFIRMATION ───────── */}
        {confirmingDelete && (
          <div style={{ background: "rgba(255,50,50,0.1)", border: "1px solid rgba(255,50,50,0.45)", borderRadius: "16px", padding: "28px", color: "#ff8a8a", fontSize: fs(2), lineHeight: 1.5, marginBottom: "20px" }}>
            {DELETE_CONFIRM}
            {parsed.name ? <div style={{ color: "rgba(255,255,255,0.6)", fontSize: fs(1.6), marginTop: "10px" }}>{parsed.name}</div> : null}
          </div>
        )}

        {/* ───────── RELEASE CONFIRMATION ───────── */}
        {confirmingRelease && (
          <div style={{ background: "rgba(255,170,0,0.1)", border: "1px solid rgba(255,170,0,0.45)", borderRadius: "16px", padding: "28px", color: "#ffb84d", fontSize: fs(2), lineHeight: 1.5, marginBottom: "20px" }}>
            {releaseConfirmText}
            {existing?.name ? <div style={{ color: "rgba(255,255,255,0.6)", fontSize: fs(1.6), marginTop: "10px" }}>{existing.name}</div> : null}
          </div>
        )}

        {/* ───────── ADD / EDIT ───────── */}
        {!confirmingDelete && !confirmingRelease && view === "form" && (
          <>
            <div style={{ marginBottom: "16px" }}>
              <label style={labelStyle}>Player name *</label>
              <input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Kylian Mbappe" style={inputStyle} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px", marginBottom: "16px" }}>
              <div>
                <label style={labelStyle}>Squad number *</label>
                <input value={form.squadNumber} inputMode="numeric" onChange={(e) => set("squadNumber", digits(e.target.value, 2))} placeholder="1 - 99" style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Position (optional)</label>
                <select value={form.position} onChange={(e) => set("position", e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
                  <option value="">None</option>
                  {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px", marginBottom: "16px" }}>
              <div>
                <label style={labelStyle}>Wage per season (€) *</label>
                <input value={form.wagePerSeason} inputMode="numeric" onChange={(e) => set("wagePerSeason", digits(e.target.value, 12))} placeholder="e.g. 5000000" style={inputStyle} />
                {parsed.wagePerSeason > 0 && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: fs(1.4), marginTop: "6px" }}>{money(parsed.wagePerSeason)} per season</div>}
                {wageFit && (
                  <div style={{ color: wageFit.remaining < 0 || (parsed.wagePerSeason > 0 && !wageFit.ok) ? "#ff6b6b" : "rgba(255,255,255,0.45)", fontSize: fs(1.4), marginTop: "6px", overflowWrap: "anywhere" }}>
                    Remaining wage budget: {wageFit.remaining < 0 ? "-" : ""}{money(Math.abs(Math.floor(wageFit.remaining)))}
                  </div>
                )}
              </div>
              <div>
                <label style={labelStyle}>Player value (€) *</label>
                <input value={form.value} inputMode="numeric" onChange={(e) => set("value", digits(e.target.value, 12))} placeholder="e.g. 80000000" style={inputStyle} />
                {parsed.value > 0 && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: fs(1.4), marginTop: "6px" }}>{money(parsed.value)}</div>}
              </div>
            </div>
            <div style={{ marginBottom: "16px" }}>
              <label style={labelStyle}>Release clause (€, optional)</label>
              <input value={form.releaseClause} inputMode="numeric" onChange={(e) => set("releaseClause", digits(e.target.value, 12))} placeholder="Leave empty for none" style={inputStyle} />
            </div>
            <div style={{ marginBottom: "20px" }}>
              <label style={labelStyle}>Squad role *</label>
              <select value={form.squadRole} onChange={(e) => set("squadRole", e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
                <option value="">Select a role</option>
                {SQUAD_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
              <div style={{ color: "rgba(255,255,255,0.35)", fontSize: fs(1.3), marginTop: "6px" }}>1 captain, 1 vice captain, up to 3 key players, up to 8 starters. Everyone else is a rotation player.</div>
            </div>

            <div style={{ color: formComplete ? "#00ff88" : "#ff6b6b", fontSize: fs(1.5), fontWeight: 700, marginBottom: "16px" }}>
              {formComplete ? "All mandatory fields filled: ready to register." : "Register stays off until name, squad number, wage, value and role are all filled. You can still save."}
            </div>
          </>
        )}

        {/* ───────── REGISTER: SIGNING SLIDE ───────── */}
        {!confirmingDelete && !confirmingRelease && view === "notice" && (
          <div style={{ marginBottom: "20px" }}>
            <div style={{ background: "rgba(255,20,147,0.08)", border: "1px solid rgba(255,20,147,0.35)", borderRadius: "16px", padding: "28px", color: "#fff", fontSize: fs(2), lineHeight: 1.5, marginBottom: "16px", overflowWrap: "anywhere" }}>
              Signing {parsed.name} on a {SIGNING_MONTHS} months contract, signing fee is {moneyShort(FIRST_SIGNING_FEE)}
              {wageFit && (
                <div style={{ color: "rgba(255,255,255,0.65)", fontSize: fs(1.5), marginTop: "12px" }}>
                  Remaining wage budget: {wageFit.remaining < 0 ? "-" : ""}{money(Math.abs(Math.floor(wageFit.remaining)))}
                  {!wageFit.ok && parsed.wagePerSeason > 0 && (
                    <div style={{ color: "#ff6b6b", marginTop: "6px" }}>Outstanding wage budget: {money(Math.ceil(parsed.wagePerSeason - wageFit.remaining))}</div>
                  )}
                  {balance !== null && balance < FIRST_SIGNING_FEE && (
                    <div style={{ color: "#ff6b6b", marginTop: "6px" }}>Outstanding for the signing fee: {money(Math.ceil(FIRST_SIGNING_FEE - balance))}</div>
                  )}
                </div>
              )}
            </div>
            <div style={{ background: "rgba(255,204,51,0.08)", border: "1px solid rgba(255,204,51,0.35)", borderRadius: "16px", padding: "24px 28px", color: "#ffcc33", fontSize: fs(1.7), lineHeight: 1.5 }}>
              The wage and value you entered must be fair compared with real-life estimates. If they are not, {playerLabel} may ask to leave the club.
            </div>
          </div>
        )}

        {/* ───────── REVIEW (read-only) ───────── */}
        {!confirmingDelete && !confirmingRelease && view === "review" && (
          <div style={{ marginBottom: "20px" }}>
            <Row label="Name" value={(current.name || "").trim() || "—"} />
            <Row label="Squad number" value={Number(current.squadNumber) > 0 ? current.squadNumber : "—"} />
            <Row label="Position" value={current.position || "—"} />
            <Row label="Squad role" value={squadRoleLabel(current.squadRole || "rotation")} />
            <Row label="Wage per season" value={Number(current.wagePerSeason) > 0 ? money(current.wagePerSeason) : "—"} />
            <Row label="Player value" value={Number(current.value) > 0 ? money(current.value) : "—"} />
            <Row label="Release clause" value={Number(current.releaseClause) > 0 ? money(current.releaseClause) : "None"} />
            <Row label="Status" value={STATUS_LABELS[status]} />
            {current.contract?.signedAt ? (
              <>
                <Row label="Signed on" value={`${fmtDate(current.contract.signedAt)} (${current.contract.signedBy === "admin" ? "admin" : "manager"})`} />
                <Row label="Expires on" value={`${fmtDate(current.contract.expiresAt)}${active ? ` · ${daysLeft(existing, now)} days left` : ""}`} />
                <Row label="Renewals" value={Number(current.contract.renewals) || 0} />
              </>
            ) : (
              <Row label="Contract" value={`Not signed yet · ${SIGNING_MONTHS} months once signed · signing fee ${moneyShort(FIRST_SIGNING_FEE)}`} />
            )}
          </div>
        )}

        {/* ───────── RENEWAL SHEET ───────── */}
        {!confirmingDelete && !confirmingRelease && view === "renew" && existing && (
          <div style={{ marginBottom: "20px" }}>
            <div style={{ marginBottom: "16px" }}>
              <label style={labelStyle}>Player name</label>
              <input value={renewName} onChange={(e) => { setRenewName(e.target.value); setError(""); }} style={inputStyle} />
            </div>
            <Row label="Squad number" value={existing.squadNumber} />
            <div style={{ marginBottom: "16px" }}>
              <label style={labelStyle}>Wage per season (€)</label>
              <input
                inputMode="numeric"
                value={renewWage}
                onChange={(e) => { setRenewWage(digits(e.target.value, 12)); setError(""); }}
                placeholder={String(existing.wagePerSeason || "")}
                style={inputStyle}
              />
            </div>
            <div style={{ marginBottom: "16px" }}>
              <label style={labelStyle}>Release clause (€, optional)</label>
              <input inputMode="numeric" value={renewClause} onChange={(e) => setRenewClause(digits(e.target.value, 12))} placeholder="None" style={inputStyle} />
            </div>
            <Row label="Player value" value={money(existing.value)} />
            <Row label="Squad role" value={squadRoleLabel(existing.squadRole || "rotation")} />
            <Row label="New contract length" value={`${CONTRACT_DAYS} days from today`} />
            <Row label="Renewal fee" value="None" />
            {renewBudgetLeft !== null && renewWageNum > 0 && (
              <Row label="Wage budget left after renewal" value={`${renewBudgetLeft < 0 ? "-" : ""}${money(Math.abs(Math.floor(renewBudgetLeft)))}`} />
            )}
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: fs(1.4), marginTop: "12px" }}>
              Renewing is free. Signing below changes this player's wage payments and your wage budget to the new wage. Cancelling changes nothing.
            </div>
          </div>
        )}

        {/* ───────── EXPIRED ───────── */}
        {!confirmingDelete && !confirmingRelease && view === "expired" && (
          <div style={{ background: "rgba(255,153,51,0.1)", border: "1px solid rgba(255,153,51,0.45)", borderRadius: "16px", padding: "28px", color: "#ffb366", fontSize: fs(2), lineHeight: 1.6, marginBottom: "20px" }}>
            {EXPIRED_MESSAGE}
            {existing?.name ? <div style={{ color: "rgba(255,255,255,0.6)", fontSize: fs(1.6), marginTop: "10px" }}>{existing.name}</div> : null}
          </div>
        )}

        {error && <div style={{ color: "#ff6b6b", fontSize: fs(1.7), marginBottom: "16px", padding: "12px 16px", background: "rgba(255,0,0,0.1)", borderRadius: "10px", whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{error}</div>}

        {/* ───────── BUTTONS ───────── */}
        {showGrid && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <button onClick={handleRegister} disabled={busy || !canRegister} style={gridBtn("#FF1493", "#FF1493", "#fff", canRegister)}>📝 Register</button>
            <button onClick={() => { setRenewName(existing.name || ""); setRenewWage(Number(existing.wagePerSeason) > 0 ? String(existing.wagePerSeason) : ""); setView("renew"); setError(""); }} disabled={busy || !canRenew} style={gridBtn("#FF1493", "#FF1493", "#fff", canRenew)}>🔄 Renew</button>
            <button onClick={() => { setConfirmingRelease(true); setError(""); }} disabled={busy || !canRelease} style={gridBtn("rgba(255,170,0,0.15)", "rgba(255,170,0,0.45)", "#ffb84d", canRelease)}>{isLoanedIn ? "🔁 Return" : "🚪 Release"}</button>
            <button onClick={() => { setConfirmingDelete(true); setError(""); }} disabled={busy || !canDelete} style={gridBtn("rgba(255,50,50,0.15)", "rgba(255,50,50,0.4)", "#ff6b6b", canDelete)}>🗑️ Delete</button>
            <button onClick={handleSave} disabled={busy || !canSave} style={gridBtn(greyBg[0], greyBg[1], "#fff", canSave)}>{busy ? "Working..." : "💾 Save"}</button>
            <button onClick={onClose} disabled={busy} style={gridBtn("rgba(255,255,255,0.06)", "rgba(255,255,255,0.1)", "#fff", true)}>Cancel</button>
          </div>
        )}
        {showGrid && (releaseBlockedReason || deleteBlockedReason) && (
          <div style={{ color: "rgba(255,255,255,0.55)", fontSize: fs(1.4), lineHeight: 1.5, marginTop: "14px", overflowWrap: "anywhere" }}>
            {releaseBlockedReason && <div>{releaseBlockedReason}</div>}
            {deleteBlockedReason && <div>{deleteBlockedReason}</div>}
          </div>
        )}

        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
          {confirmingDelete && (
            <>
              <button onClick={handleDelete} disabled={busy} style={{ ...btn("rgba(255,50,50,0.2)", "rgba(255,50,50,0.55)", "#ff6b6b"), opacity: busy ? 0.6 : 1 }}>{busy ? "Deleting..." : "🗑️ Yes, Delete"}</button>
              <button onClick={() => setConfirmingDelete(false)} disabled={busy} style={btn("rgba(255,255,255,0.1)", "rgba(255,255,255,0.2)")}>Cancel</button>
            </>
          )}

          {confirmingRelease && (
            <>
              <button onClick={handleRelease} disabled={busy} style={{ ...btn("rgba(255,170,0,0.2)", "rgba(255,170,0,0.55)", "#ffb84d"), opacity: busy ? 0.6 : 1 }}>{busy ? "Working..." : isLoanedIn ? "🔁 Yes, Return" : "🚪 Yes, Release"}</button>
              <button onClick={() => setConfirmingRelease(false)} disabled={busy} style={btn("rgba(255,255,255,0.1)", "rgba(255,255,255,0.2)")}>Cancel</button>
            </>
          )}

          {!confirmingDelete && !confirmingRelease && view === "notice" && (
            <>
              <button onClick={handleSign} disabled={busy} style={{ ...btn("#FF1493", "#FF1493"), opacity: busy ? 0.6 : 1 }}>{busy ? "Signing..." : "Sign Contract"}</button>
              <button onClick={handleReviewContract} disabled={busy} style={btn("rgba(255,255,255,0.1)", "rgba(255,255,255,0.2)")}>Review Contract</button>
            </>
          )}

          {!confirmingDelete && !confirmingRelease && view === "renew" && (
            <>
              <button onClick={handleRenew} disabled={busy || !canSignRenewal} style={{ ...btn("#FF1493", "#FF1493"), opacity: busy || !canSignRenewal ? 0.5 : 1 }}>{busy ? "Signing..." : "Sign Renewal"}</button>
              <button onClick={() => { setView("review"); setError(""); }} disabled={busy} style={btn("rgba(255,255,255,0.06)", "rgba(255,255,255,0.1)")}>Cancel</button>
            </>
          )}

          {!confirmingDelete && !confirmingRelease && view === "expired" && (
            <>
              {isAdmin && canDelete && <button onClick={() => { setConfirmingDelete(true); setError(""); }} disabled={busy} style={btn("rgba(255,50,50,0.15)", "rgba(255,50,50,0.4)", "#ff6b6b")}>🗑️ Delete (admin)</button>}
              <button onClick={onClose} style={btn("rgba(255,255,255,0.06)", "rgba(255,255,255,0.1)")}>Close</button>
            </>
          )}
        </div>
      </div>
      <style>{`select option { background: #000033; color: #fff; } input::placeholder { color: rgba(255,255,255,0.3); }`}</style>
    </div>,
    document.body
  );
}
