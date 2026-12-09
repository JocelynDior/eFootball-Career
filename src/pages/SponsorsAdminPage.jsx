import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { db, PATHS } from "../firebase";
import { ref, onValue } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import Navbar from "../components/Navbar";
import BackgroundVideo from "../components/BackgroundVideo";
import Modal from "../components/Modal";
import SponsorPasteModal from "../modals/SponsorPasteModal";
import useSeasonState from "../utils/useSeasonState";
import { normName } from "../utils/uefaLinks";
import { ADMIN_SLOTS } from "../utils/tournamentPrizes";

// Only the five domestic leagues: no cups, no UEFA, no FIFA.
const LEAGUES = ADMIN_SLOTS.map((s) => s.front).filter((t) => t.kind === "domesticLeague");

// ── The ChatGPT prompt: the league's active-season teams, 4 deals each ───────
// The line format is exactly what utils/sponsorParser.js reads.
function buildPrompt({ tournament, seasonLabel, teams }) {
  return [
    `I run a football career game. Below are the ${teams.length} teams of the ${tournament.name} (${seasonLabel}).`,
    ``,
    `For EACH team, give its 4 real-life sponsor deals with an estimated amount per season in euros:`,
    `1. Main sponsor (front of shirt)`,
    `2. Kit manufacturer`,
    `3. Sleeve sponsor`,
    `4. Training sponsor`,
    ``,
    `Use each club's real current sponsors where you know them, and a realistic sponsor and amount where you do not. Never leave a slot empty.`,
    ``,
    `Reply with ONLY the lines, one deal per line, in exactly this format and nothing else (no headings, no explanations):`,
    `Team : Main sponsor - Sponsor name - €60,000,000`,
    `Team : Kit manufacturer - Sponsor name - €50,000,000`,
    `Team : Sleeve sponsor - Sponsor name - €20,000,000`,
    `Team : Training sponsor - Sponsor name - €8,000,000`,
    ``,
    `Use the team names exactly as written in the list. That is ${teams.length * 4} lines in total.`,
    ``,
    `Teams:`,
    ...teams.map((t) => `- ${t}`),
  ].join("\n");
}

// ── Orbit layout (same idea as TeamAdminPage / components/LeagueGrid.jsx) ────
function getCirclePosition(index, total, radiusPx) {
  const angle = (index / total) * 2 * Math.PI - Math.PI / 2;
  return { x: Math.cos(angle) * radiusPx, y: Math.sin(angle) * radiusPx };
}

function onImgError(e) {
  // Retry once with a cache-busting query, then give up quietly (alt text stays visible)
  const img = e.currentTarget;
  if (!img.dataset.retried) {
    img.dataset.retried = "1";
    img.src = img.src.split("?")[0] + "?v=" + Date.now();
  }
}

function useOrbitSize() {
  const compute = () => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const size = Math.round(Math.min(vw - 24, 900, Math.max(360, vh - 200)));
    const circleSize = Math.max(80, Math.round(size * 0.26));
    const radius = Math.round((size - circleSize) / 2);
    return { size, circleSize, radius };
  };
  const [dims, setDims] = useState(compute);
  useEffect(() => {
    const onResize = () => setDims(compute());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return dims;
}

const faceStyle = (isHovered) => ({
  width: "100%", height: "100%", borderRadius: "50%", overflow: "hidden",
  border: isHovered ? "6px solid #FF1493" : "5px solid rgba(255,20,147,0.5)",
  background: "rgba(0,0,40,0.85)", backdropFilter: "blur(8px)",
  boxShadow: isHovered
    ? "0 0 60px rgba(255,20,147,0.8), inset 0 0 30px rgba(255,20,147,0.1)"
    : "0 0 28px rgba(255,20,147,0.3)",
  transition: "border 0.25s, box-shadow 0.25s",
  position: "relative", boxSizing: "border-box",
});

const nameTagStyle = {
  position: "absolute", bottom: 10, left: "50%", transform: "translateX(-50%)",
  background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)",
  color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif",
  fontSize: "1.1rem", letterSpacing: 1,
  padding: "4px 12px", borderRadius: 20,
  whiteSpace: "nowrap", pointerEvents: "none",
};

// ── Landing: the five league circles ─────────────────────────────────────────
function LeagueOrbit({ onPick }) {
  const { size, circleSize, radius } = useOrbitSize();
  const center = size / 2;
  const [hoveredId, setHoveredId] = useState(null);

  return (
    <div style={{ position: "relative", width: size, height: size, margin: "0 auto" }}>
      {/* Centre label (not a button: there is nothing to switch, only leagues are shown) */}
      <div style={{
        position: "absolute", left: center - circleSize / 2, top: center - circleSize / 2,
        width: circleSize, height: circleSize, borderRadius: "50%",
        background: "#FF1493", border: "5px solid #001133",
        boxShadow: "0 0 40px rgba(255,20,147,0.6), inset 0 0 20px rgba(0,0,60,0.4)",
        display: "flex", alignItems: "center", justifyContent: "center", userSelect: "none",
      }}>
        <span style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: `${Math.max(1.2, circleSize / 100)}rem`, color: "#001133", letterSpacing: 3, lineHeight: 1 }}>SPONSORS</span>
      </div>

      {LEAGUES.map((league, i) => {
        const { x, y } = getCirclePosition(i, LEAGUES.length, radius);
        const isHovered = hoveredId === league.id;
        return (
          <div
            key={league.id}
            onClick={() => onPick(league)}
            onMouseEnter={() => setHoveredId(league.id)}
            onMouseLeave={() => setHoveredId(null)}
            style={{
              position: "absolute", left: center + x - circleSize / 2, top: center + y - circleSize / 2,
              width: circleSize, height: circleSize, cursor: "pointer",
              transform: isHovered ? "scale(1.18)" : "scale(1)",
              transition: "transform 0.25s cubic-bezier(.4,0,.2,1)",
              zIndex: isHovered ? 5 : 1,
            }}
          >
            <div style={faceStyle(isHovered)}>
              <img src={league.img} alt={league.name} onError={onImgError}
                style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "50%" }} />
              {isHovered && <div style={nameTagStyle}>{league.name}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── League page: prompt button, paste button, active-season teams ───────────
const toolButtonStyle = (enabled) => ({
  width: "100%", padding: "22px 28px", borderRadius: "18px",
  background: enabled ? "linear-gradient(90deg, #FF1493, #FF69B4)" : "rgba(255,255,255,0.06)",
  border: enabled ? "none" : "1px solid rgba(255,255,255,0.15)",
  color: enabled ? "#fff" : "rgba(255,255,255,0.35)",
  fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.2rem", letterSpacing: "3px",
  cursor: enabled ? "pointer" : "not-allowed",
  boxShadow: enabled ? "0 0 24px rgba(255,20,147,0.35)" : "none",
});

function LeagueDetail({ tournament, onBack }) {
  const { teamIconsCache } = useAdmin();
  const { activeSeason, seasonReady } = useSeasonState(tournament.leagueKey);
  const [tableTeams, setTableTeams] = useState(null); // null = still loading
  const [pasteOpen, setPasteOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // Teams of the ACTIVE season
  useEffect(() => {
    if (!seasonReady || activeSeason == null) return;
    setTableTeams(null);
    const unsub = onValue(
      ref(db, PATHS.table(tournament.leagueKey, activeSeason)),
      (snap) => setTableTeams(Object.values(snap.val() || {}).map((t) => ({ name: t?.name })).filter((t) => t.name)),
      () => setTableTeams([])
    );
    return () => unsub();
  }, [seasonReady, activeSeason, tournament.leagueKey]);

  const teams = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const t of tableTeams || []) {
      const k = normName(t.name);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [tableTeams]);

  const loading = !seasonReady || tableTeams === null;
  const seasonLabel = `Season ${activeSeason}`;
  const teamNames = useMemo(() => teams.map((t) => t.name), [teams]);
  const enabled = !loading && teams.length > 0;

  async function handleCopyPrompt() {
    if (!enabled) return;
    const text = buildPrompt({ tournament, seasonLabel, teams: teamNames });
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
    <div style={{ maxWidth: "1100px", margin: "0 auto", padding: "0 16px" }}>
      <button onClick={onBack} style={{ padding: "12px 22px", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "12px", color: "#fff", fontWeight: 700, cursor: "pointer", fontSize: "1.2rem" }}>
        ← Leagues
      </button>

      <div style={{ textAlign: "center", margin: "12px 0 28px" }}>
        <div style={{ width: "140px", height: "140px", margin: "0 auto 14px", borderRadius: "50%", overflow: "hidden", border: "5px solid rgba(255,20,147,0.6)", boxShadow: "0 0 28px rgba(255,20,147,0.4)", background: "rgba(0,0,40,0.85)" }}>
          <img src={tournament.img} alt={tournament.name} onError={onImgError} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </div>
        <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.6rem", letterSpacing: "5px", color: "#fff", margin: "0 0 6px" }}>{tournament.name}</h1>
        {!loading && (
          <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", fontWeight: 600, letterSpacing: "1px" }}>
            {seasonLabel} (active) · {teams.length} {teams.length === 1 ? "team" : "teams"}
          </div>
        )}
      </div>

      {/* The two tools */}
      <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "36px" }}>
        <button disabled={!enabled} onClick={handleCopyPrompt} style={toolButtonStyle(enabled)}>
          {copied ? "Copied!" : "Copy ChatGPT Prompt"}
        </button>
        <button disabled={!enabled} onClick={() => setPasteOpen(true)} style={toolButtonStyle(enabled)}>
          Paste Sponsors
        </button>
      </div>

      <div style={{ height: "1px", background: "linear-gradient(to right, transparent, rgba(255,20,147,0.4), transparent)", marginBottom: "24px" }} />

      {/* Teams in the active season */}
      <div style={{ color: "#ff1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.4rem", letterSpacing: "2px", marginBottom: "16px" }}>TEAMS · ACTIVE SEASON</div>
      {loading ? (
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.4rem", padding: "24px 0" }}>Loading teams...</div>
      ) : teams.length === 0 ? (
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.4rem", padding: "24px 0" }}>No teams in {seasonLabel} yet.</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "12px", paddingBottom: "60px" }}>
          {teams.map((t) => {
            const icon = teamIconsCache?.[t.name];
            return (
              <div key={normName(t.name)} style={{ display: "flex", alignItems: "center", gap: "14px", background: "rgba(255,20,147,0.05)", border: "1px solid rgba(255,20,147,0.15)", borderRadius: "16px", padding: "14px 18px" }}>
                <div style={{ width: "52px", height: "52px", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {icon
                    ? <img src={icon} alt={t.name} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                    : <div style={{ width: "100%", height: "100%", borderRadius: "50%", background: "rgba(255,255,255,0.08)" }} />}
                </div>
                <div style={{ color: "#fff", fontSize: "1.5rem", fontWeight: 700, overflowWrap: "anywhere", minWidth: 0 }}>{t.name}</div>
              </div>
            );
          })}
        </div>
      )}

      <Modal active={pasteOpen} onClose={() => setPasteOpen(false)}>
        <SponsorPasteModal
          tournament={tournament}
          season={activeSeason}
          seasonLabel={seasonLabel}
          teams={teamNames}
          onClose={() => setPasteOpen(false)}
        />
      </Modal>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function SponsorsAdminPage() {
  const navigate = useNavigate();
  const { isAdmin } = useAdmin();
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    if (!isAdmin) navigate("/");
  }, [isAdmin, navigate]);

  if (!isAdmin) return null;

  return (
    <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif", position: "relative" }}>
      <BackgroundVideo />
      <Navbar />
      <div style={{ position: "relative", zIndex: 1, padding: "28px 0 60px" }}>
        {selected ? (
          <LeagueDetail key={selected.id} tournament={selected} onBack={() => setSelected(null)} />
        ) : (
          <>
            <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.6rem", letterSpacing: "5px", color: "#fff", textAlign: "center", margin: "0 0 4px" }}>SPONSORS</h1>
            <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.3rem", textAlign: "center", marginBottom: "20px" }}>Pick a league</div>
            <LeagueOrbit onPick={setSelected} />
          </>
        )}
      </div>
    </div>
  );
}
