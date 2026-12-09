import { useState, useMemo, useEffect } from "react";
import { db, ref, update, get } from "../firebase";
import { query, limitToFirst } from "firebase/database";
import { parseSponsorText, buildSponsorRecord, formatEuro, SPONSOR_SLOTS } from "../utils/sponsorParser";

// Opened from the Sponsors admin page (pages/SponsorsAdminPage.jsx).
// Props: { tournament, season, seasonLabel, teams: string[], onClose }
//
// Step 1 (edit):   paste the deals, one per line:  Team : Main sponsor - Emirates - €60,000,000
// Step 2 (review): preview per team, flagged lines, Confirm (never blocked by flagged lines).
// Confirm saves every team's deals in ONE atomic write under career_team_management/<team>/sponsors.
// A team that already has deals is REPLACED. Nothing is added to any club's money and no Finance entries are created.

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

// What the club has today: does it have a record at all, and does it already have saved deals?
async function checkClub(team) {
  try {
    const [clubSnap, sponsorSnap] = await Promise.all([
      get(query(ref(db, `career_team_management/${team}`), limitToFirst(1))),
      get(ref(db, `career_team_management/${team}/sponsors`)),
    ]);
    return { team, exists: clubSnap.exists(), hasDeals: sponsorSnap.exists() };
  } catch {
    return { team, exists: false, hasDeals: false }; // names Firebase can't use as a key
  }
}

export default function SponsorPasteModal({ tournament, seasonLabel, teams = [], onClose }) {
  const [text, setText] = useState("");
  const [step, setStep] = useState("edit"); // "edit" | "review"
  const [clubInfo, setClubInfo] = useState(null); // null = still checking
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null); // { count, deals }
  const [error, setError] = useState("");

  const parsed = useMemo(() => parseSponsorText(text, { knownTeams: teams }), [text, teams]);

  // On the review step, look up which clubs exist and which already have deals
  useEffect(() => {
    if (step !== "review") return;
    let cancelled = false;
    setClubInfo(null);
    (async () => {
      const results = await Promise.all(parsed.teams.map((t) => checkClub(t.team)));
      if (!cancelled) setClubInfo(Object.fromEntries(results.map((r) => [r.team, r])));
    })();
    return () => { cancelled = true; };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps -- parsed is frozen while reviewing

  const missingClubs = clubInfo ? parsed.teams.filter((t) => !clubInfo[t.team]?.exists).map((t) => t.team) : [];
  const replacing = clubInfo ? parsed.teams.filter((t) => clubInfo[t.team]?.hasDeals).map((t) => t.team) : [];
  const problemCount = parsed.errors.length;
  const canReview = parsed.count > 0 || parsed.errors.length > 0;
  const canConfirm = step === "review" && !saving && parsed.count > 0;

  async function handleConfirm() {
    if (!canConfirm) return;
    setSaving(true);
    setError("");
    try {
      const updates = {};
      for (const t of parsed.teams) {
        updates[`career_team_management/${t.team}/sponsors`] = buildSponsorRecord(t.deals); // replaces the old node
      }
      await update(ref(db), updates); // one atomic write: every team is saved, or none
      setDone({ count: parsed.count, deals: parsed.dealCount });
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
          Sponsor deals saved for {done.count} {done.count === 1 ? "team" : "teams"}
        </div>
        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.4rem", marginTop: "8px" }}>{done.deals} deals in total</div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ color: "#ff1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "2px", marginBottom: "6px" }}>
        SPONSORS
      </div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", marginBottom: "20px" }}>
        {tournament.name} · {seasonLabel} (active season)
      </div>

      {step === "edit" ? (
        <>
          <div style={{ ...labelStyle, marginBottom: "8px" }}>Paste the sponsor deals, one per line</div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Manchester United : Main sponsor - Snapdragon - €60,000,000\nManchester United : Kit manufacturer - Adidas - €50,000,000\nManchester United : Sleeve sponsor - Qatar Airways - €25M\nManchester United : Training sponsor - Puma - €10M"}
            style={{
              width: "100%", height: "42vh", boxSizing: "border-box", background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,20,147,0.35)", borderRadius: "14px", color: "#fff", outline: "none",
              fontFamily: "inherit", fontSize: "1.3rem", lineHeight: 1.5, padding: "16px 18px", resize: "vertical",
            }}
          />
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "1.1rem", margin: "10px 0 16px" }}>
            Format: Team : Sponsor type - Sponsor name - €amount per season. Team names must be teams of this league&apos;s active season.
            A team that already has deals gets them replaced. This adds no money to any club.
          </div>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button disabled={!canReview} onClick={() => setStep("review")} style={primaryBtn(canReview)}>Review</button>
            <button onClick={onClose} style={secondaryBtn}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <div style={{ color: "#fff", fontSize: "2.2rem", fontWeight: 800, marginBottom: "4px" }}>
            Saving {parsed.dealCount} {parsed.dealCount === 1 ? "deal" : "deals"} for {parsed.count} {parsed.count === 1 ? "team" : "teams"}
          </div>
          <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.4rem", marginBottom: "18px" }}>
            {formatEuro(parsed.total)} per season in total. No money is added to any club.
          </div>

          {parsed.errors.length > 0 && (
            <div style={{ background: "rgba(255,77,77,0.1)", border: "1px solid rgba(255,77,77,0.5)", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px" }}>
              <div style={{ color: "#ff6b6b", fontWeight: 800, fontSize: "1.3rem", marginBottom: "6px" }}>
                {problemCount} {problemCount === 1 ? "problem" : "problems"} found. You can still confirm.
              </div>
              <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.1rem", marginTop: "2px" }}>
                {parsed.errors.length === 1 ? "The line below can't be read and will be skipped (not saved)." : "The lines below can't be read and will be skipped (not saved)."}
              </div>
              {parsed.errors.map((e, i) => (
                <div key={`e${i}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Line {e.lineNo}: {e.reason}<br /><span style={{ color: "rgba(255,255,255,0.45)" }}>{e.line}</span>
                </div>
              ))}
            </div>
          )}

          {(parsed.warnings.length > 0 || missingClubs.length > 0 || replacing.length > 0) && (
            <div style={{ background: "rgba(255,170,68,0.1)", border: "1px solid rgba(255,170,68,0.5)", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px" }}>
              <div style={{ color: "#ffaa44", fontWeight: 800, fontSize: "1.3rem", marginBottom: "6px" }}>Check these (they will still be saved)</div>
              {replacing.length > 0 && (
                <div style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Existing deals will be replaced for: {replacing.join(", ")}.
                </div>
              )}
              {missingClubs.map((t) => (
                <div key={`m${t}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px" }}>
                  {t} has no club record under Team Management yet. Its deals will still be saved.
                </div>
              ))}
              {parsed.warnings.map((w, i) => (
                <div key={`w${i}`} style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", marginTop: "6px", overflowWrap: "anywhere" }}>
                  Line {w.lineNo}: {w.reason}{w.line ? <><br /><span style={{ color: "rgba(255,255,255,0.45)" }}>{w.line}</span></> : null}
                </div>
              ))}
            </div>
          )}

          {clubInfo === null && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.2rem", marginBottom: "10px" }}>Checking clubs...</div>}

          {parsed.untouchedTeams.length > 0 && (
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "1.1rem", marginBottom: "12px", overflowWrap: "anywhere" }}>
              Not in the paste, so unchanged: {parsed.untouchedTeams.join(", ")}.
            </div>
          )}

          <div style={{ maxHeight: "34vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px", marginBottom: "16px" }}>
            {parsed.teams.map((t) => (
              <div key={t.team} style={{ background: "rgba(255,20,147,0.05)", border: "1px solid rgba(255,20,147,0.15)", borderRadius: "12px", padding: "10px 16px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "14px", marginBottom: "6px" }}>
                  <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.3rem" }}>{t.team}</div>
                  <div style={{ color: "#4ade80", fontWeight: 800, fontSize: "1.3rem", whiteSpace: "nowrap" }}>{formatEuro(t.total)}</div>
                </div>
                {SPONSOR_SLOTS.map((s) => (
                  <div key={s.key} style={{ display: "flex", justifyContent: "space-between", gap: "14px", fontSize: "1.1rem", color: t.deals[s.key] ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.3)" }}>
                    <span style={{ overflowWrap: "anywhere" }}>{s.label}: {t.deals[s.key] ? t.deals[s.key].name : "empty"}</span>
                    <span style={{ whiteSpace: "nowrap" }}>{t.deals[s.key] ? formatEuro(t.deals[s.key].amount) : "—"}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>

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
