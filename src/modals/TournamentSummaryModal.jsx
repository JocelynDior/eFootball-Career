import { useState, useEffect, useMemo } from "react";
import { db, PATHS } from "../firebase";
import { ref, onValue } from "firebase/database";
import { buildTournamentPrompt, UEFA_KINDS, analyzeKnockout, paidStages } from "../utils/tournamentPrizes";

// Opened from the admin page (pages/TeamAdminPage.jsx).
// Props: { tournament, season, seasonLabel, teams: string[], onClose }
// Shows the raw results of the ACTIVE season as plain text, stage in brackets, with the
// ChatGPT prompt at the end, ready to copy.

// Same sort as the league table: points, goal difference, goals scored
function sortTable(rows) {
  return [...rows].sort((a, b) => {
    const pa = a.pts ?? a.points ?? 0, pb = b.pts ?? b.points ?? 0;
    if (pb !== pa) return pb - pa;
    if ((b.gd ?? 0) !== (a.gd ?? 0)) return (b.gd ?? 0) - (a.gd ?? 0);
    if ((b.gs ?? 0) !== (a.gs ?? 0)) return (b.gs ?? 0) - (a.gs ?? 0);
    return String(a.name).localeCompare(String(b.name));
  });
}

function stageLabel(r, kind) {
  let label = "";
  if (typeof r.stage === "string" && r.stage.trim()) label = r.stage.trim();
  else if (UEFA_KINDS.has(kind)) label = "League Phase";
  else if (r.md != null && r.md !== "") label = `Matchday ${r.md}`;

  const ft = r.forfeitType || "none";
  const extra = ft === "forfeit_win" ? "forfeit" : ft === "no_contest" ? "no contest" : "";
  return [label, extra].filter(Boolean).join(", ");
}

export function buildSummaryText({ tournament, seasonLabel, teams, results, table }) {
  const title = `${tournament.name} ${seasonLabel}`;
  const lines = [`${title.toUpperCase()} - TOURNAMENT SUMMARY`, ""];

  if (teams.length) lines.push(`Teams (${teams.length}): ${teams.join(", ")}`, "");

  lines.push(`RESULTS (${results.length} ${results.length === 1 ? "match" : "matches"})`);
  if (!results.length) lines.push("No results yet.");
  for (const r of results) {
    const stage = stageLabel(r, tournament.kind);
    lines.push(`${r.homeTeam} ${r.homeScore}-${r.awayScore} ${r.awayTeam}${stage ? ` (${stage})` : ""}`);
  }

  const isUefa = UEFA_KINDS.has(tournament.kind);
  if (isUefa) {
    // The winner is whoever won the match whose stage is "Final". Calculated here, not left to guesswork.
    const ko = analyzeKnockout(results);
    const paid = new Set(paidStages(tournament.kind, ko));
    lines.push("", "KNOCKOUT STAGES REACHED (a team counts once per stage, 1st and 2nd leg are the same stage)");
    if (!ko.stages.length) lines.push("No knockout matches yet.");
    for (const { stage, teams: stageTeams } of ko.stages) {
      lines.push(`${stage}${paid.has(stage) ? "" : " (pays no Qualification money)"}: ${stageTeams.join(", ")}`);
    }
    if (ko.unknown.length) lines.push(`Unrecognised stage labels (not counted): ${ko.unknown.join(", ")}`);
    const f = ko.final;
    lines.push("", f.winner
      ? `CHAMPION: ${f.winner} (won the Final: ${f.home} ${f.homeScore}-${f.awayScore} ${f.away})`
      : `CHAMPION: none. ${f.reason}`);
  }

  const rows = sortTable(table).filter((t) => (t.p ?? 0) > 0);
  if (rows.length) {
    lines.push("", isUefa ? "LEAGUE PHASE TABLE (ranking only, it does NOT decide the winner)" : "TABLE");
    rows.forEach((t, i) => {
      const gd = t.gd ?? 0;
      lines.push(`${i + 1}. ${t.name} - P${t.p ?? 0} W${t.w ?? 0} D${t.d ?? 0} L${t.l ?? 0} GD${gd > 0 ? "+" : ""}${gd} Pts${t.pts ?? t.points ?? 0}`);
    });
  }

  lines.push("", buildTournamentPrompt({ tournamentName: tournament.name, seasonLabel, kind: tournament.kind }));
  return lines.join("\n");
}

export default function TournamentSummaryModal({ tournament, season, seasonLabel, teams = [], onClose }) {
  const [results, setResults] = useState(null); // null = loading
  const [table, setTable] = useState([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setResults(null);
    const league = tournament.leagueKey;
    const u1 = onValue(ref(db, PATHS.results(league, season)), (snap) => {
      const list = Object.values(snap.val() || {})
        .filter((r) => r?.homeTeam && r?.awayTeam && (!r.status || r.status === "approved"));
      setResults(list); // push keys are chronological, so Object.values keeps the order played
    }, () => setResults([]));
    const u2 = onValue(ref(db, PATHS.table(league, season)),
      (snap) => setTable(Object.values(snap.val() || {}).filter((t) => t?.name)),
      () => setTable([]));
    return () => { u1(); u2(); };
  }, [tournament.leagueKey, season]);

  const text = useMemo(
    () => (results === null ? "" : buildSummaryText({ tournament, seasonLabel, teams, results, table })),
    [results, table, tournament, seasonLabel, teams]
  );

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for browsers that block the clipboard API
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* nothing else to try */ }
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div>
      <div style={{ color: "#ff1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "2px", marginBottom: "6px" }}>
        TOURNAMENT SUMMARY
      </div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", marginBottom: "20px" }}>
        {tournament.name} · {seasonLabel} (active season)
      </div>

      {results === null ? (
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.4rem", padding: "30px 0" }}>Loading results...</div>
      ) : (
        <>
          <textarea
            readOnly
            value={text}
            onFocus={(e) => e.target.select()}
            style={{
              width: "100%", height: "52vh", boxSizing: "border-box",
              background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,20,147,0.35)",
              borderRadius: "14px", color: "#fff", fontFamily: "ui-monospace, Menlo, Consolas, monospace",
              lineHeight: 1.5, outline: "none", resize: "vertical", whiteSpace: "pre-wrap",
              fontSize: "1.2rem", padding: "16px 18px",
            }}
          />
          <div style={{ display: "flex", gap: "12px", marginTop: "16px", flexWrap: "wrap" }}>
            <button
              onClick={handleCopy}
              style={{
                flex: 1, minWidth: "220px", padding: "18px 24px", borderRadius: "14px", border: "none",
                background: copied ? "#1f9d55" : "linear-gradient(90deg, #FF1493, #FF69B4)",
                color: "#fff", fontWeight: 800, fontSize: "1.4rem", cursor: "pointer", transition: "background 0.2s",
              }}
            >
              {copied ? "Copied!" : "Copy summary + prompt"}
            </button>
            <button
              onClick={onClose}
              style={{
                padding: "18px 28px", borderRadius: "14px", background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.2)", color: "#fff", fontWeight: 700, fontSize: "1.4rem", cursor: "pointer",
              }}
            >
              Close
            </button>
          </div>
        </>
      )}
    </div>
  );
}
