import { useState, useMemo, useEffect } from "react";
import { db, ref, update, get } from "../firebase";
import { query, limitToFirst } from "firebase/database";
import { parseSponsorText, buildSponsorRecord, formatEuro, SPONSOR_SLOTS } from "../utils/sponsorParser";

// Opened from the Sponsors admin page (pages/SponsorsAdminPage.jsx).
// Props: { tournament, season, seasonLabel, teams: string[], onClose }
//
// Step 1 (edit):   paste 4 deals per team, one per line:  Team : Main sponsor - Emirates - €60,000,000
// Step 2 (review): "Saving deals for X teams", flagged lines, Confirm (never blocked by flagged lines).
// Confirm saves every team's deals in ONE atomic write (all or nothing) under career_team_management/<team>/sponsors.
// It replaces any deals the team already had. It adds no money to the club and creates no Finance entries.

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

// True when the club has a record under Team Management (so saving can't create a ghost club)
async function clubExists(team) {
  try {
    const snap = await get(query(ref(db, `career_team_management/${team}`), limitToFirst(1)));
    return snap.exists();
  } catch {
    return false; // names Firebase can't use as a key (e.g. with a ".") can't have a record
  }
}

// True when the club already has saved sponsor deals (they will be replaced)
async function hasDeals(team) {
  try {
    const snap = await get(ref(db, `career_team_management/${team}/sponsors`));
    return snap.exists();
  } catch {
    return false;
  }
}

export default function SponsorPasteModal({ tournament, seasonLabel, teams = [], onClose }) {
  const [text, setText] = useState("");
  const [step, setStep] = useState("edit"); // "edit" | "review"
  const [checks, setChecks] = useState(null); // null = still checking, else { missingClubs: string[], replacing: string[] }
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null);   // { count, deals, total }
  const [error, setError] = useState("");

  const parsed = useMemo(() => parseSponsorText(text, { knownTeams: teams }), [text, teams]);

  // On the review step, find out which clubs have no record yet and which already have deals (they get replaced)
  useEffect(() => {
    if (step !== "review") return;
    let cancelled = false;
    setChecks(null);
    (async () => {
      const results = await Promise.all(
        parsed.teams.map(async ({ team }) => [team, await clubExists(team), await hasDeals(team)])
      );
      if (!cancelled) {
        setChecks({
          missingClubs: results.filter(([, exists]) => !exists).map(([t]) => t),
          replacing: results.filter(([, , has]) => has).map(([t]) => t),
        });
      }
    })();
    return () => { cancelled = true; };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps -- parsed is frozen while reviewing

  // Problems are only warnings: the admin can always confirm. Lines the parser could not read are skipped
  // (there is nothing valid to save); every readable team is saved, including clubs without a record.
  const missingClubs = checks ? checks.missingClubs : [];
  const replacing = checks ? checks.replacing : [];
  const problemCount = parsed.errors.length + missingClubs.length;
  const canReview = parsed.count > 0 || parsed.errors.length > 0;
  const canConfirm = step === "review" && !saving && parsed.count > 0 && checks !== null;

  async function handleConfirm() {
    if (!canConfirm) return;
    setSaving(true);
    setError("");
    try {
      const updates = {};
      for (const t of parsed.teams) {
        // Setting the whole node replaces whatever deals the team had before
        updates[`career_team_management/${t.team}/sponsors`] = buildSponsorRecord(t.deals);
      }
      await update(ref(db), updates); // one atomic write: every team is saved, or none
      setDone({ count: parsed.count, deals: parsed.dealCount, total: parsed.total });
      setTimeout(onClose, 2200);
    } catch (err) {
      setError("Nothing was saved. " + (err?.message || "Something went wrong."));
      setSaving(false);
    }
  }

  // ── Success ──
  if (done) {
    return (
      <div style={{ textAlign: "center", padding: "30px 0" }}>
        <div style={{ fontSize: "4rem", marginBottom: "10px" }}>✅</div>
        <div style={{ color: "#fff", fontSize: "2rem", fontWeight: 800 }}>
          Sponsors saved for {done.count} {done.count === 1 ? "team" : "teams"}
        </div>
        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.4rem", marginTop: "8px" }}>
          {done.deals} {done.deals === 1 ? "deal" : "deals"} · {formatEuro(done.total)} per season in total
        </div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ color: "#ff1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "2px", marginBottom: "6px" }}>
        PASTE SPONSORS
      </div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", marginBottom: "20px" }}>
        {tournament?.name} · {seasonLabel} (active season)
      </div>

      {step === "edit" ? (
        <>
          <div style={{ ...labelStyle, marginBottom: "8px" }}>Paste the deals, 4 per team, one per line</div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Real Madrid : Main sponsor - Emirates - €70,000,000\nReal Madrid : Kit manufacturer - Adidas - €60,000,000\nReal Madrid : Sleeve sponsor - Qatar Airways - €20,000,000\nReal Madrid : Training sponsor - Puma - €8,000,000"}
            style={{
              width: "100%", height: "42vh", boxSizing: "border-box", background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,20,147,0.35)", borderRadius: "14px", color: "#fff", outline: "none",
              fontFamily: "inherit", fontSize: "1.3rem", lineHeight: 1.5, padding: "16px 18px", resize: "vertical",
            }}
          />
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "1.1rem", margin: "10px 0 16px" }}>
            Format: Team : Sponsor type - Sponsor name - €amount per season. Sponsor types: main, kit, sleeve, training.
            Team names must be teams of this tournament&apos;s active season. A team you paste here gets its deals replaced.
          </div>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button disabled={!canReview} onClick={() => setStep("review")} style={primaryBtn(canReview)}>Review</button>
            <button onClick={onClose} style={secondaryBtn}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <div style={{ color: "#fff", fontSize: "2.2rem", fontWeight: 800, marginBottom: "4px" }}>
            Saving deals for {parsed.count} {parsed.count === 1 ? "team" : "teams"}
          </div>
          <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.4rem", marginBottom: "18px" }}>
            {parsed.dealCount} {parsed.dealCount === 1 ? "deal" : "deals"} · {formatEuro(parsed.total)} per season in total. No money is added to any club.
          </div>

          {(parsed.errors.length > 0 || missingClubs.length > 0) && (
            <div style={{ background: "rgba(255,77,77,0.1)", border: "1px solid rgba(255,77,77,0.5)", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px" }}>
              <div style={{ color: "#ff6b6b", fontWeight: 800, fontSize: "1.3rem", marginBottom: "6px" }}>
                {problemCount} {problemCount === 1 ? "problem" : "problems"} found. You can still confirm.
              </div>
              {parsed.errors.length > 0 && (
                <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.1rem", marginTop: "2px" }}>
                  {parsed.errors.length === 1 ? "The line below can't be read and will be skipped (not saved)." : "The lines below can't be read and will be skipped (not saved)."}
                </div>
              )}
              {parsed.errors.map((e, i) => (
                <div key={`e${i}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Line {e.lineNo}: {e.reason}<br /><span style={{ color: "rgba(255,255,255,0.45)" }}>{e.line}</span>
                </div>
              ))}
              {missingClubs.map((t) => (
                <div key={`m${t}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px" }}>
                  {t} has no club record under Team Management yet. Its deals will still be saved if you confirm.
                </div>
              ))}
            </div>
          )}

          {(parsed.warnings.length > 0 || replacing.length > 0) && (
            <div style={{ background: "rgba(255,170,68,0.1)", border: "1px solid rgba(255,170,68,0.5)", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px" }}>
              <div style={{ color: "#ffaa44", fontWeight: 800, fontSize: "1.3rem", marginBottom: "6px" }}>Check these (they will still be saved)</div>
              {replacing.length > 0 && (
                <div style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Already has deals, which will be replaced: {replacing.join(", ")}
                </div>
              )}
              {parsed.warnings.map((w, i) => (
                <div key={`w${i}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  {w.lineNo != null ? `Line ${w.lineNo}: ` : ""}{w.reason}
                  {w.line ? (<><br /><span style={{ color: "rgba(255,255,255,0.45)" }}>{w.line}</span></>) : null}
                </div>
              ))}
            </div>
          )}

          {checks === null && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.2rem", marginBottom: "10px" }}>Checking clubs...</div>}

          <div style={{ maxHeight: "34vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px", marginBottom: "16px" }}>
            {parsed.teams.map((t) => (
              <div key={t.team} style={{ background: "rgba(255,20,147,0.05)", border: "1px solid rgba(255,20,147,0.15)", borderRadius: "12px", padding: "10px 16px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "14px", marginBottom: "6px" }}>
                  <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.3rem" }}>{t.team}</div>
                  <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.1rem", whiteSpace: "nowrap" }}>{formatEuro(t.total)} / season</div>
                </div>
                {SPONSOR_SLOTS.map((s) => {
                  const d = t.deals[s.key];
                  return (
                    <div key={s.key} style={{ display: "flex", justifyContent: "space-between", gap: "14px", fontSize: "1.1rem", marginTop: "3px" }}>
                      <div style={{ color: "rgba(255,255,255,0.5)", minWidth: 0, overflowWrap: "anywhere" }}>
                        {s.label}: <span style={{ color: d ? "#fff" : "rgba(255,255,255,0.35)" }}>{d ? d.name : "empty"}</span>
                      </div>
                      {d && <div style={{ color: "#4ade80", fontWeight: 700, whiteSpace: "nowrap" }}>{formatEuro(d.amount)}</div>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {parsed.untouchedTeams.length > 0 && (
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.1rem", marginBottom: "14px" }}>
              {parsed.untouchedTeams.length} {parsed.untouchedTeams.length === 1 ? "team" : "teams"} of this season {parsed.untouchedTeams.length === 1 ? "is" : "are"} not in the paste and keep their current deals.
            </div>
          )}

          {error && <div style={{ color: "#ff6b6b", fontSize: "1.2rem", marginBottom: "12px" }}>{error}</div>}

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button disabled={!canConfirm} onClick={handleConfirm} style={primaryBtn(canConfirm)}>
              {saving ? "Saving..." : `${problemCount > 0 ? "Confirm anyway: " : "Confirm "}save ${parsed.count} ${parsed.count === 1 ? "team" : "teams"}`}
            </button>
            <button disabled={saving} onClick={() => setStep("edit")} style={secondaryBtn}>Back</button>
          </div>
        </>
      )}
    </div>
  );
}
