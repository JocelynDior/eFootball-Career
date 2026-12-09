import { useState, useMemo, useEffect } from "react";
import { db, ref, update, push } from "../firebase";
import { query, limitToFirst, get } from "firebase/database";
import { parseBroadcastText, formatEuro } from "../utils/broadcastParser";

// Opened from the admin page (pages/TeamAdminPage.jsx).
// Props: { tournament, season, seasonLabel, teams: string[], onClose }
//
// Step 1 (edit):   paste one payment per line:  Team : €50,000,000 - Champions League Season 1
// Step 2 (review): "Approving X transactions", flagged lines, Confirm (never blocked by flagged lines).
// Confirm credits every club in ONE atomic write (all or nothing) as Broadcasting income.

const ALL_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

const labelStyle = { color: "rgba(255,255,255,0.65)", fontSize: "1.1rem", textTransform: "uppercase", letterSpacing: "0.8px", fontWeight: 700 };
const primaryBtn = (enabled) => ({
  flex: 1, minWidth: "220px", padding: "18px 24px", borderRadius: "14px", border: "none",
  background: enabled ? "linear-gradient(90deg, #FF1493, #FF69B4)" : "rgba(255,255,255,0.08)",
  color: enabled ? "#fff" : "rgba(255,255,255,0.3)", fontWeight: 800, fontSize: "1.4rem",
  cursor: enabled ? "pointer" : "not-allowed",
});
const secondaryBtn = {
  padding: "18px 28px", borderRadius: "14px", background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.2)", color: "#fff", fontWeight: 700, fontSize: "1.4rem", cursor: "pointer",
};

// True when the club has a record under Team Management (so paying it can't create a ghost club)
async function clubExists(team) {
  try {
    const snap = await get(query(ref(db, `career_team_management/${team}`), limitToFirst(1)));
    return snap.exists();
  } catch {
    return false; // names Firebase can't use as a key (e.g. with a ".") can't have a record
  }
}

export default function BroadcastRevenueModal({ tournament, seasonLabel, teams = [], onClose }) {
  const [text, setText] = useState("");
  const [step, setStep] = useState("edit"); // "edit" | "review"
  const [missingClubs, setMissingClubs] = useState(null); // null = still checking
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null);   // { count, total }
  const [error, setError] = useState("");

  const parsed = useMemo(() => parseBroadcastText(text, { knownTeams: teams }), [text, teams]);

  // On the review step, make sure every club to be paid really exists
  useEffect(() => {
    if (step !== "review") return;
    let cancelled = false;
    setMissingClubs(null);
    (async () => {
      const unique = [...new Set(parsed.entries.map((e) => e.team))];
      const results = await Promise.all(unique.map(async (t) => [t, await clubExists(t)]));
      if (!cancelled) setMissingClubs(results.filter(([, ok]) => !ok).map(([t]) => t));
    })();
    return () => { cancelled = true; };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps -- parsed is frozen while reviewing

  // Problems are only warnings now: the admin can always confirm. Lines the parser could not read are skipped
  // (there is nothing valid to pay); every readable line is paid, including clubs without a record.
  const problemCount = parsed.errors.length + (missingClubs ? missingClubs.length : 0);
  const canReview = parsed.count > 0 || parsed.errors.length > 0;
  const canConfirm = step === "review" && !saving && parsed.count > 0;

  async function handleConfirm() {
    if (!canConfirm) return;
    setSaving(true);
    setError("");
    try {
      const now = new Date();
      const batchId = `broadcast_${now.getTime()}`;
      const updates = {};
      for (const e of parsed.entries) {
        const base = `career_team_management/${e.team}/finance/transactions`;
        const key = push(ref(db, base)).key; // only makes an id, writes nothing yet
        updates[`${base}/${key}`] = {
          type: "income",
          category: "Broadcasting",
          source: e.source,
          amount: e.amount,
          month: ALL_MONTHS[now.getMonth()],
          monthIndex: now.getMonth(),
          year: now.getFullYear(),
          createdAt: Date.now(),
          addedByAdmin: true,
          sentBy: "Admin",
          receivedBy: e.team,
          broadcastBatchId: batchId,
        };
      }
      await update(ref(db), updates); // one atomic write: every club is paid, or none
      setDone({ count: parsed.count, total: parsed.total });
      setTimeout(onClose, 2200);
    } catch (err) {
      setError("Nothing was paid. " + (err?.message || "Something went wrong."));
      setSaving(false);
    }
  }

  // ── Success ──
  if (done) {
    return (
      <div style={{ textAlign: "center", padding: "30px 0" }}>
        <div style={{ fontSize: "4rem", marginBottom: "10px" }}>✅</div>
        <div style={{ color: "#fff", fontSize: "2rem", fontWeight: 800 }}>
          {done.count} {done.count === 1 ? "transaction" : "transactions"} paid
        </div>
        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.4rem", marginTop: "8px" }}>{formatEuro(done.total)} in total</div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ color: "#ff1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "2px", marginBottom: "6px" }}>
        BROADCASTING REVENUE
      </div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", marginBottom: "20px" }}>
        {tournament.name} · {seasonLabel} (active season)
      </div>

      {step === "edit" ? (
        <>
          <div style={{ ...labelStyle, marginBottom: "8px" }}>Paste the payments, one per line</div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Bayern Munich : €50,000,000 - Champions League Season 1\nReal Madrid : €60,000,000 - Champions League Semi Final"}
            style={{
              width: "100%", height: "42vh", boxSizing: "border-box", background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,20,147,0.35)", borderRadius: "14px", color: "#fff", outline: "none",
              fontFamily: "inherit", fontSize: "1.3rem", lineHeight: 1.5, padding: "16px 18px", resize: "vertical",
            }}
          />
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "1.1rem", margin: "10px 0 16px" }}>
            Format: Team : €amount - Source. Team names must be teams of this tournament&apos;s active season.
          </div>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button disabled={!canReview} onClick={() => setStep("review")} style={primaryBtn(canReview)}>Review</button>
            <button onClick={onClose} style={secondaryBtn}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <div style={{ color: "#fff", fontSize: "2.2rem", fontWeight: 800, marginBottom: "4px" }}>
            Approving {parsed.count} {parsed.count === 1 ? "transaction" : "transactions"}
          </div>
          <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.4rem", marginBottom: "18px" }}>{formatEuro(parsed.total)} in total</div>

          {(parsed.errors.length > 0 || (missingClubs && missingClubs.length > 0)) && (
            <div style={{ background: "rgba(255,77,77,0.1)", border: "1px solid rgba(255,77,77,0.5)", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px" }}>
              <div style={{ color: "#ff6b6b", fontWeight: 800, fontSize: "1.3rem", marginBottom: "6px" }}>
                {problemCount} {problemCount === 1 ? "problem" : "problems"} found. You can still confirm.
              </div>
              {parsed.errors.length > 0 && (
                <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.1rem", marginTop: "2px" }}>
                  {parsed.errors.length === 1 ? "The line below can't be read and will be skipped (not paid)." : "The lines below can't be read and will be skipped (not paid)."}
                </div>
              )}
              {parsed.errors.map((e, i) => (
                <div key={`e${i}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Line {e.lineNo}: {e.reason}<br /><span style={{ color: "rgba(255,255,255,0.45)" }}>{e.line}</span>
                </div>
              ))}
              {(missingClubs || []).map((t) => (
                <div key={`m${t}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px" }}>
                  {t} has no club record under Team Management yet. It will still be paid if you confirm.
                </div>
              ))}
            </div>
          )}

          {parsed.warnings.length > 0 && (
            <div style={{ background: "rgba(255,170,68,0.1)", border: "1px solid rgba(255,170,68,0.5)", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px" }}>
              <div style={{ color: "#ffaa44", fontWeight: 800, fontSize: "1.3rem", marginBottom: "6px" }}>Check these (they will still be paid)</div>
              {parsed.warnings.map((w, i) => (
                <div key={`w${i}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Line {w.lineNo}: {w.reason}<br /><span style={{ color: "rgba(255,255,255,0.45)" }}>{w.line}</span>
                </div>
              ))}
            </div>
          )}

          {missingClubs === null && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.2rem", marginBottom: "10px" }}>Checking clubs...</div>}

          <div style={{ maxHeight: "34vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px", marginBottom: "16px" }}>
            {parsed.entries.map((e, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: "14px", background: "rgba(255,20,147,0.05)", border: "1px solid rgba(255,20,147,0.15)", borderRadius: "12px", padding: "10px 16px" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.3rem" }}>{e.team}</div>
                  <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.05rem", overflowWrap: "anywhere" }}>{e.source}</div>
                </div>
                <div style={{ color: "#4ade80", fontWeight: 800, fontSize: "1.3rem", whiteSpace: "nowrap" }}>+{formatEuro(e.amount)}</div>
              </div>
            ))}
          </div>

          {error && <div style={{ color: "#ff6b6b", fontSize: "1.2rem", marginBottom: "12px" }}>{error}</div>}

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button disabled={!canConfirm} onClick={handleConfirm} style={primaryBtn(canConfirm)}>
              {saving ? "Paying..." : `${problemCount > 0 ? "Confirm anyway: " : "Confirm "}${parsed.count} ${parsed.count === 1 ? "payment" : "payments"}`}
            </button>
            <button disabled={saving} onClick={() => setStep("edit")} style={secondaryBtn}>Back</button>
          </div>
        </>
      )}
    </div>
  );
}
