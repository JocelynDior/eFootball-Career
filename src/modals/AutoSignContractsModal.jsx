import { useState, useMemo, useEffect } from "react";
import ReactDOM from "react-dom";
import { FIRST_SIGNING_FEE, signContractsBulk } from "../utils/squadContracts";
import { remainingWageBudget } from "../utils/budgets";
import {
  buildPrompt, parsePaste, matchRows, refreshRow, assignSquadNumbers,
  buildSigningEntries, previewTotals, parseAmount,
} from "../utils/contractImport";

// Auto Sign Contracts: get wage and value for every unsigned player from ChatGPT, check them
// in a preview, then sign them all at once (all or nothing).
//
// Props
//   team            club name
//   allPlayers      every player in the squad (for squad numbers and the wage budget)
//   unsignedPlayers players without a contract, in squad order (these go in the prompt)
//   balance         live club balance (for the figures shown under the table)
//   isAdmin         who is signing ("admin" or "manager")
//   onClose         () => void

// Confirm stays locked until EVERY unsigned player has a readable row.
// Set to false to let Confirm sign only the rows that are ready.
const REQUIRE_ALL_PLAYERS = true;

const GLASS = { background: "#0a0015", border: "1px solid rgba(255,255,255,0.1)" };
const money = (n) => `€${Number(n || 0).toLocaleString("en-US")}`;
const fmt = (n) => (n === null || n === undefined || n === "" ? "" : Number(n).toLocaleString("en-US"));

const STATUS = {
  ready: { label: "Ready", color: "#00ff88" },
  missing: { label: "Not in paste", color: "#ffcc33" },
  unreadable: { label: "Check numbers", color: "#ff6b6b" },
  not_found: { label: "Not found · skipped", color: "#ff6b6b" },
  duplicate: { label: "Duplicate · skipped", color: "#ffcc33" },
};

const btn = (bg, border, color = "#fff") => ({
  flex: 1, minWidth: "180px", padding: "20px", background: bg, border: `1px solid ${border}`,
  borderRadius: "12px", color, fontWeight: 700, fontSize: "1.8rem", cursor: "pointer", fontFamily: "inherit",
});
const cellInput = {
  width: "100%", minWidth: "150px", padding: "12px 14px", background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.18)", borderRadius: "10px", color: "#fff",
  fontFamily: "inherit", fontSize: "1.6rem", outline: "none", boxSizing: "border-box",
};

export default function AutoSignContractsModal({ team, allPlayers = [], unsignedPlayers = [], balance = 0, isAdmin = false, onClose }) {
  const [text, setText] = useState("");
  const [showPrompt, setShowPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const [edits, setEdits] = useState({}); // row key -> { wage?: string, value?: string }
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const prompt = useMemo(() => buildPrompt(unsignedPlayers), [unsignedPlayers]);

  // Escape closes (unless a signing is running); the page behind does not scroll.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose?.(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose, busy]);

  // The preview is calculated from the pasted text and the edited cells, never stored.
  const preview = useMemo(() => {
    if (!text.trim()) return [];
    const rows = matchRows(unsignedPlayers, parsePaste(text));
    const edited = rows.map((r) => {
      const e = edits[r.key];
      if (!e || !r.playerId) return r;
      return refreshRow(r, {
        wage: e.wage !== undefined ? parseAmount(e.wage) : r.wage,
        value: e.value !== undefined ? parseAmount(e.value) : r.value,
      });
    });
    return assignSquadNumbers(allPlayers, edited);
  }, [text, edits, unsignedPlayers, allPlayers]);

  const totals = previewTotals(preview);
  const fees = totals.count * FIRST_SIGNING_FEE;
  const remaining = remainingWageBudget(balance - fees, allPlayers);
  // "Outstanding" = how much money is missing for the signing to go through (0 when it fits).
  const feesOutstanding = Math.max(0, Math.ceil(fees - balance));
  const wagesOutstanding = Math.max(0, Math.ceil(totals.wages - remaining));
  const playerRows = preview.filter((r) => r.playerId);
  const notReady = playerRows.filter((r) => r.status !== "ready");
  const canConfirm = !busy && !result?.ok && totals.count > 0 && (!REQUIRE_ALL_PLAYERS || notReady.length === 0);

  function changeText(v) { setText(v); setEdits({}); setResult(null); }
  function editCell(key, field, v) { setEdits((e) => ({ ...e, [key]: { ...e[key], [field]: v } })); setResult(null); }
  const cellValue = (r, field) => edits[r.key]?.[field] ?? fmt(r[field]);

  async function copyPrompt() {
    try { await navigator.clipboard.writeText(prompt); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = prompt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* nothing more to try */ }
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function confirm() {
    if (!canConfirm) return;
    setBusy(true); setResult(null);
    const res = await signContractsBulk(team, buildSigningEntries(preview), isAdmin ? "admin" : "manager");
    setBusy(false);
    setResult(res);
  }

  const noneToSign = unsignedPlayers.length === 0;

  return ReactDOM.createPortal(
    <div role="dialog" aria-modal="true" aria-label="Auto sign contracts" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", fontFamily: "'Inter', sans-serif" }}>
      <div style={{ ...GLASS, borderRadius: "24px", padding: "clamp(24px, 4vw, 48px)", maxWidth: "1100px", width: "100%", position: "relative", maxHeight: "92vh", overflowY: "auto", boxSizing: "border-box" }}>
        <button onClick={onClose} disabled={busy} aria-label="Close" style={{ position: "absolute", top: "14px", right: "14px", background: "rgba(255,255,255,0.1)", border: "none", color: "#fff", borderRadius: "50%", width: "64px", height: "64px", cursor: "pointer", fontSize: "2rem" }}>✕</button>

        <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "clamp(2.4rem, 8vw, 3.6rem)", letterSpacing: "3px", color: "#fff", marginBottom: "8px", paddingRight: "70px", overflowWrap: "anywhere" }}>AUTO SIGN CONTRACTS</div>
        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.6rem", marginBottom: "24px" }}>
          {noneToSign
            ? "Every player in your squad already has a contract."
            : `${unsignedPlayers.length} player${unsignedPlayers.length === 1 ? "" : "s"} without a contract · signing fee ${money(FIRST_SIGNING_FEE)} each`}
        </div>

        {!noneToSign && (
          <>
            {/* ───────── Prompt ───────── */}
            <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
              <button onClick={() => setShowPrompt((s) => !s)} style={btn("rgba(255,255,255,0.1)", "rgba(255,255,255,0.2)")}>{showPrompt ? "Hide Prompt" : "View Prompt"}</button>
              <button onClick={copyPrompt} style={btn("#FF1493", "#FF1493")}>{copied ? "✅ Copied" : "Copy Prompt"}</button>
            </div>
            {showPrompt && (
              <pre style={{ margin: "0 0 18px", padding: "18px 20px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "12px", color: "rgba(255,255,255,0.85)", fontSize: "1.5rem", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "inherit", maxHeight: "260px", overflowY: "auto" }}>{prompt}</pre>
            )}

            {/* ───────── Paste box ───────── */}
            <label style={{ display: "block", color: "rgba(255,255,255,0.65)", fontSize: "1.5rem", textTransform: "uppercase", letterSpacing: "0.8px", fontWeight: 700, marginBottom: "8px" }}>Paste Squad financial information here</label>
            <textarea
              value={text}
              onChange={(e) => changeText(e.target.value)}
              placeholder={"Player Name | Wage Per Season | Transfer Value"}
              style={{ ...cellInput, minHeight: "170px", fontSize: "1.6rem", padding: "18px", resize: "vertical", marginBottom: "24px" }}
            />

            {/* ───────── Preview ───────── */}
            {preview.length === 0 && text.trim() && (
              <div style={{ color: "#ff6b6b", fontSize: "1.6rem", marginBottom: "20px" }}>Nothing readable in the pasted text. Paste ChatGPT's reply as it came.</div>
            )}
            {preview.length > 0 && (
              <>
                <div style={{ overflowX: "auto", marginBottom: "20px", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "14px" }}>
                  <table style={{ width: "100%", minWidth: "760px", borderCollapse: "collapse", color: "#fff", fontSize: "1.6rem" }}>
                    <thead>
                      <tr style={{ color: "rgba(255,255,255,0.5)", textTransform: "uppercase", fontSize: "1.3rem", letterSpacing: "0.8px", textAlign: "left" }}>
                        <th style={{ padding: "14px" }}>Player</th>
                        <th style={{ padding: "14px" }}>Wage / season</th>
                        <th style={{ padding: "14px" }}>Value</th>
                        <th style={{ padding: "14px" }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((r) => {
                        const st = STATUS[r.status] || STATUS.unreadable;
                        const skipped = !r.playerId;
                        return (
                          <tr key={r.key} style={{ borderTop: "1px solid rgba(255,255,255,0.08)", opacity: skipped ? 0.6 : 1, verticalAlign: "top" }}>
                            <td style={{ padding: "14px", overflowWrap: "anywhere", fontWeight: 700 }}>
                              {r.name}
                              {r.status === "ready" && <div style={{ color: "rgba(255,255,255,0.45)", fontWeight: 400, fontSize: "1.3rem" }}>#{r.squadNumber} · {r.squadRole === "rotation" ? "Rotation" : r.squadRole}</div>}
                              {r.releaseClause > 0 && <div style={{ color: "#ffd166", fontWeight: 400, fontSize: "1.3rem" }}>Release clause {money(r.releaseClause)}</div>}
                              {r.playerId && r.pastedName && r.pastedName !== r.name && <div style={{ color: "rgba(255,255,255,0.45)", fontWeight: 400, fontSize: "1.3rem" }}>pasted as “{r.pastedName}”</div>}
                            </td>
                            <td style={{ padding: "10px 14px" }}>
                              {skipped ? <span>{r.wage ? money(r.wage) : "—"}</span> : <input aria-label={`Wage for ${r.name}`} inputMode="decimal" value={cellValue(r, "wage")} onChange={(e) => editCell(r.key, "wage", e.target.value)} style={cellInput} />}
                            </td>
                            <td style={{ padding: "10px 14px" }}>
                              {skipped ? <span>{r.value ? money(r.value) : "—"}</span> : <input aria-label={`Value for ${r.name}`} inputMode="decimal" value={cellValue(r, "value")} onChange={(e) => editCell(r.key, "value", e.target.value)} style={cellInput} />}
                            </td>
                            <td style={{ padding: "14px" }}>
                              <div style={{ color: st.color, fontWeight: 700 }}>{st.label}</div>
                              {r.message && <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", marginTop: "4px" }}>{r.message}</div>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* ───────── Running totals ───────── */}
                <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "14px", padding: "6px 22px", marginBottom: "20px", fontSize: "1.6rem" }}>
                  {[
                    { label: `Ready to sign`, value: `${totals.count} of ${unsignedPlayers.length}` },
                    { label: "Total wages per season", value: money(totals.wages) },
                    { label: `Signing fees (${totals.count} × ${money(FIRST_SIGNING_FEE)})`, value: money(fees), color: balance < fees ? "#ff6b6b" : undefined },
                    { label: "Remaining wage budget after fees", value: `${remaining < 0 ? "-" : ""}${money(Math.abs(Math.floor(remaining)))}`, color: totals.wages > remaining ? "#ff6b6b" : undefined },
                    ...(feesOutstanding > 0 ? [{ label: "Outstanding for the signing fees", value: money(feesOutstanding), color: "#ff6b6b" }] : []),
                    ...(wagesOutstanding > 0 ? [{ label: "Outstanding wage budget", value: money(wagesOutstanding), color: "#ff6b6b" }] : []),
                  ].map((x) => (
                    <div key={x.label} style={{ display: "flex", justifyContent: "space-between", gap: "16px", padding: "14px 0", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
                      <span style={{ color: "rgba(255,255,255,0.55)" }}>{x.label}</span>
                      <span style={{ color: x.color || "#fff", fontWeight: 700, textAlign: "right", overflowWrap: "anywhere" }}>{x.value}</span>
                    </div>
                  ))}
                </div>

                {REQUIRE_ALL_PLAYERS && notReady.length > 0 && (
                  <div style={{ color: "#ffcc33", fontSize: "1.5rem", marginBottom: "16px" }}>
                    Confirm unlocks when every player is Ready. Fix {notReady.length} row{notReady.length === 1 ? "" : "s"}: edit the numbers above or paste again.
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* ───────── Result ───────── */}
        {result && !result.ok && (
          <div style={{ color: "#ff6b6b", fontSize: "1.7rem", marginBottom: "16px", padding: "14px 18px", background: "rgba(255,0,0,0.1)", borderRadius: "10px" }}>
            <div style={{ fontWeight: 700 }}>{result.message}</div>
            {result.check === "fees" && <div style={{ fontSize: "1.4rem", marginTop: "6px" }}>Fees {money(result.fees)} · Balance {money(result.balance)} · Outstanding {money(result.outstanding ?? Math.max(0, Math.ceil(result.fees - result.balance)))}. Nothing was signed.</div>}
            {result.check === "wages" && <div style={{ fontSize: "1.4rem", marginTop: "6px" }}>Wages {money(result.needed)} · Remaining wage budget after fees {money(Math.max(0, Math.floor(result.remaining)))} · Outstanding {money(result.outstanding ?? Math.max(0, Math.ceil(result.needed - result.remaining)))}. Nothing was signed.</div>}
            {result.check === "rows" && (result.problems || []).map((p, i) => <div key={i} style={{ fontSize: "1.4rem", marginTop: "6px" }}>{p.name}: {p.reason}</div>)}
          </div>
        )}
        {result?.ok && (
          <div style={{ color: "#00ff88", fontSize: "1.8rem", fontWeight: 700, marginBottom: "16px", padding: "14px 18px", background: "rgba(0,255,136,0.08)", borderRadius: "10px" }}>
            ✅ {result.message} Fees charged: {money(result.fees)}.
          </div>
        )}

        {/* ───────── Buttons ───────── */}
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
          {result?.ok ? (
            <button onClick={onClose} style={btn("#FF1493", "#FF1493")}>Done</button>
          ) : (
            <>
              {!noneToSign && (
                <button onClick={confirm} disabled={!canConfirm} style={{ ...btn("#FF1493", "#FF1493"), opacity: canConfirm ? 1 : 0.4, cursor: canConfirm ? "pointer" : "not-allowed" }}>
                  {busy ? "Signing..." : `Confirm${totals.count ? ` · Sign ${totals.count}` : ""}`}
                </button>
              )}
              <button onClick={onClose} disabled={busy} style={btn("rgba(255,255,255,0.06)", "rgba(255,255,255,0.1)")}>Cancel</button>
            </>
          )}
        </div>
      </div>
      <style>{`input::placeholder, textarea::placeholder { color: rgba(255,255,255,0.3); }`}</style>
    </div>,
    document.body
  );
}
