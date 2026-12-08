import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { db, PATHS } from "../firebase";
import { ref, onValue } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import Navbar from "../components/Navbar";
import BackgroundVideo from "../components/BackgroundVideo";
import Modal from "../components/Modal";
import useSeasonState from "../utils/useSeasonState";
import { normName } from "../utils/uefaLinks";
import { ADMIN_SLOTS, ADMIN_MODE_LABELS, contentForMode, hasPrizeMoney } from "../utils/tournamentPrizes";

// The two popups are built in the next batch (src/modals/TournamentSummaryModal.jsx and
// src/modals/BroadcastRevenueModal.jsx). import.meta.glob finds them when they exist, so this
// page builds and works now, and the two buttons switch on by themselves once the files are added.
// Each popup receives: { tournament, season, seasonLabel, teams: string[], onClose }.
const POPUPS = import.meta.glob("../modals/{TournamentSummaryModal,BroadcastRevenueModal}.jsx", { eager: true });
const SummaryModal = POPUPS["../modals/TournamentSummaryModal.jsx"]?.default;
const RevenueModal = POPUPS["../modals/BroadcastRevenueModal.jsx"]?.default;

// ── Orbit layout (same idea as components/LeagueGrid.jsx, sized to fit the page) ──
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
    const size = Math.round(Math.min(vw - 24, 1000, Math.max(360, vh - 200)));
    const circleSize = Math.max(70, Math.round(size * 0.2));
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
  position: "absolute", inset: 0,
  backfaceVisibility: "hidden", WebkitBackfaceVisibility: "hidden",
  borderRadius: "50%", overflow: "hidden",
  border: isHovered ? "6px solid #FF1493" : "5px solid rgba(255,20,147,0.5)",
  background: "rgba(0,0,40,0.85)", backdropFilter: "blur(8px)",
  boxShadow: isHovered
    ? "0 0 60px rgba(255,20,147,0.8), inset 0 0 30px rgba(255,20,147,0.1)"
    : "0 0 28px rgba(255,20,147,0.3)",
  transition: "border 0.25s, box-shadow 0.25s",
  display: "flex", alignItems: "center", justifyContent: "center",
});

const nameTagStyle = {
  position: "absolute", bottom: 10, left: "50%", transform: "translateX(-50%)",
  background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)",
  color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif",
  fontSize: "1.1rem", letterSpacing: 1,
  padding: "4px 12px", borderRadius: 20,
  whiteSpace: "nowrap", pointerEvents: "none",
};

const flipBadgeStyle = {
  position: "absolute", top: 10, right: 10,
  background: "rgba(255,20,147,0.85)", borderRadius: "50%",
  width: 18, height: 18,
  display: "flex", alignItems: "center", justifyContent: "center",
  fontSize: "0.6rem", color: "#fff", fontWeight: 900, pointerEvents: "none",
};

// Same flip behaviour as the league grid: mode 1 physically flips slots that have a cup,
// mode 2 swaps to the super cup without a flip.
function FlipCard({ slot, mode, isHovered, onHoverEnter, onHoverLeave, onClick, circleSize }) {
  const physicallyFlipped = mode === 1 && !!slot.back;
  const frontContent = mode === 2 && slot.superCup ? slot.superCup : slot.front;
  const showFlippable = !!slot.back && mode !== 2;

  return (
    <div
      onClick={onClick}
      onMouseEnter={onHoverEnter}
      onMouseLeave={onHoverLeave}
      style={{ width: circleSize, height: circleSize, perspective: "800px", cursor: "pointer", position: "relative" }}
    >
      <div style={{
        width: "100%", height: "100%", position: "relative", transformStyle: "preserve-3d",
        transition: "transform 0.6s cubic-bezier(0.4, 0, 0.2, 1)",
        transform: physicallyFlipped ? "rotateY(180deg)" : "rotateY(0deg)",
      }}>
        {/* FRONT */}
        <div style={{ ...faceStyle(isHovered), transform: "rotateY(0deg)" }}>
          <img src={frontContent.img} alt={frontContent.name} onError={onImgError} key={frontContent.id}
            style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "50%" }} />
          {isHovered && !physicallyFlipped && <div style={nameTagStyle}>{frontContent.name}</div>}
          {showFlippable && <div style={flipBadgeStyle}>⇄</div>}
        </div>

        {/* BACK (cup) */}
        {slot.back && (
          <div style={{ ...faceStyle(isHovered), transform: "rotateY(180deg)" }}>
            <img src={slot.back.img} alt={slot.back.name} onError={onImgError}
              style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "50%" }} />
            {isHovered && physicallyFlipped && <div style={nameTagStyle}>{slot.back.name}</div>}
            <div style={flipBadgeStyle}>⇄</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Landing: league circles around the SWITCH button ─────────────────────────
function LeagueOrbit({ mode, setMode, onPick }) {
  const { size, circleSize, radius } = useOrbitSize();
  const center = size / 2;
  const [hoveredId, setHoveredId] = useState(null);
  const [switching, setSwitching] = useState(false);

  function handleSwitch() {
    setSwitching(true);
    setMode((m) => (m + 1) % 3);
    setTimeout(() => setSwitching(false), 600);
  }

  return (
    <div style={{ position: "relative", width: size, height: size, margin: "0 auto" }}>
      {/* SWITCH button in the centre */}
      <div
        onClick={handleSwitch}
        style={{
          position: "absolute", left: center - circleSize / 2, top: center - circleSize / 2,
          width: circleSize, height: circleSize, borderRadius: "50%",
          background: "#FF1493", border: "5px solid #001133",
          boxShadow: switching
            ? "0 0 80px rgba(255,20,147,1), 0 0 40px rgba(255,20,147,0.8)"
            : "0 0 40px rgba(255,20,147,0.6), inset 0 0 20px rgba(0,0,60,0.4)",
          display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
          cursor: "pointer", zIndex: 10, transition: "box-shadow 0.3s",
          transform: switching ? "scale(0.93)" : "scale(1)", userSelect: "none",
        }}
      >
        <span style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: `${Math.max(1.2, circleSize / 100)}rem`, color: "#001133", letterSpacing: 3, lineHeight: 1 }}>SWITCH</span>
        <span style={{ fontSize: `${Math.max(1, circleSize / 160)}rem`, color: "#001133", marginTop: 4, opacity: 0.75, transition: "transform 0.6s", transform: `rotate(${mode * 120}deg)`, display: "inline-block" }}>⇄</span>
        <span style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: `${Math.max(0.7, circleSize / 300)}rem`, color: "#001133", letterSpacing: 2, opacity: 0.6, marginTop: 2 }}>{ADMIN_MODE_LABELS[mode]}</span>
      </div>

      {ADMIN_SLOTS.map((slot, i) => {
        const { x, y } = getCirclePosition(i, ADMIN_SLOTS.length, radius);
        const activeId = contentForMode(slot, mode).id;
        const isHovered = hoveredId === activeId;
        return (
          <div
            key={slot.front.id}
            style={{
              position: "absolute", left: center + x - circleSize / 2, top: center + y - circleSize / 2,
              width: circleSize, height: circleSize,
              transform: isHovered ? "scale(1.18)" : "scale(1)",
              transition: "transform 0.25s cubic-bezier(.4,0,.2,1)",
              zIndex: isHovered ? 5 : 1,
            }}
          >
            <FlipCard
              slot={slot} mode={mode} isHovered={isHovered} circleSize={circleSize}
              onHoverEnter={() => setHoveredId(activeId)}
              onHoverLeave={() => setHoveredId(null)}
              onClick={() => onPick(contentForMode(slot, mode))}
            />
          </div>
        );
      })}
    </div>
  );
}

// ── Detail view: finance tools on top, active-season teams below ─────────────
const toolButtonStyle = (enabled) => ({
  width: "100%", padding: "22px 28px", borderRadius: "18px",
  background: enabled ? "linear-gradient(90deg, #FF1493, #FF69B4)" : "rgba(255,255,255,0.06)",
  border: enabled ? "none" : "1px solid rgba(255,255,255,0.15)",
  color: enabled ? "#fff" : "rgba(255,255,255,0.35)",
  fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.2rem", letterSpacing: "3px",
  cursor: enabled ? "pointer" : "not-allowed",
  boxShadow: enabled ? "0 0 24px rgba(255,20,147,0.35)" : "none",
});

function TournamentDetail({ tournament, onBack }) {
  const { teamIconsCache } = useAdmin();
  const hasMoney = hasPrizeMoney(tournament.kind);
  const { activeSeason, seasonReady } = useSeasonState(tournament.leagueKey);
  const [tableTeams, setTableTeams] = useState(null); // null = still loading
  const [groupTeams, setGroupTeams] = useState([]);
  const [tool, setTool] = useState(null);             // "summary" | "revenue" | null

  // Teams of the ACTIVE season: the flat table plus every team inside a group
  useEffect(() => {
    if (!hasMoney || !seasonReady || activeSeason == null) return;
    setTableTeams(null);
    const base = `career_${tournament.leagueKey}/seasons/season_${activeSeason}`;
    const u1 = onValue(ref(db, PATHS.table(tournament.leagueKey, activeSeason)),
      (snap) => setTableTeams(Object.values(snap.val() || {}).map((t) => ({ name: t?.name })).filter((t) => t.name)),
      () => setTableTeams([]));
    const u2 = onValue(ref(db, `${base}/groups`), (snap) => {
      const list = [];
      for (const [gKey, g] of Object.entries(snap.val() || {})) {
        for (const t of Object.values(g?.teams || {})) {
          if (t?.name) list.push({ name: t.name, group: g.name || gKey });
        }
      }
      setGroupTeams(list);
    }, () => setGroupTeams([]));
    return () => { u1(); u2(); };
  }, [hasMoney, seasonReady, activeSeason, tournament.leagueKey]);

  const teams = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const t of [...(tableTeams || []), ...groupTeams]) {
      const k = normName(t.name);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [tableTeams, groupTeams]);

  const loading = hasMoney && (!seasonReady || tableTeams === null);
  const seasonLabel = `Season ${activeSeason}`;
  const toolProps = {
    tournament, season: activeSeason, seasonLabel,
    teams: teams.map((t) => t.name),
    onClose: () => setTool(null),
  };
  const summaryEnabled = !loading && !!SummaryModal;
  const revenueEnabled = !loading && !!RevenueModal && teams.length > 0;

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
        {hasMoney && !loading && (
          <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.3rem", fontWeight: 600, letterSpacing: "1px" }}>
            {seasonLabel} (active) · {teams.length} {teams.length === 1 ? "team" : "teams"}
          </div>
        )}
      </div>

      {!hasMoney ? (
        <div style={{ textAlign: "center", color: "rgba(255,255,255,0.6)", fontSize: "1.5rem", padding: "40px 16px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,20,147,0.2)", borderRadius: "20px" }}>
          Super cups pay no money, so there are no finance tools or teams to show here.
        </div>
      ) : (
        <>
          {/* Finance tools */}
          <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "36px" }}>
            <button disabled={!summaryEnabled} onClick={() => setTool("summary")} style={toolButtonStyle(summaryEnabled)}>View Tournament Summary</button>
            <button disabled={!revenueEnabled} onClick={() => setTool("revenue")} style={toolButtonStyle(revenueEnabled)}>Broadcasting Revenue</button>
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
                    <div style={{ minWidth: 0 }}>
                      <div style={{ color: "#fff", fontSize: "1.5rem", fontWeight: 700, overflowWrap: "anywhere" }}>{t.name}</div>
                      {t.group && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "1.1rem" }}>{t.group}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {SummaryModal && (
        <Modal active={tool === "summary"} onClose={() => setTool(null)}>
          <SummaryModal {...toolProps} />
        </Modal>
      )}
      {RevenueModal && (
        <Modal active={tool === "revenue"} onClose={() => setTool(null)}>
          <RevenueModal {...toolProps} />
        </Modal>
      )}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function TeamAdminPage() {
  const navigate = useNavigate();
  const { isAdmin } = useAdmin();
  const [mode, setMode] = useState(0); // 0 = leagues, 1 = cups, 2 = super cups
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
          <TournamentDetail key={selected.id} tournament={selected} onBack={() => setSelected(null)} />
        ) : (
          <>
            <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.6rem", letterSpacing: "5px", color: "#fff", textAlign: "center", margin: "0 0 4px" }}>BROADCASTING REVENUE</h1>
            <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.3rem", textAlign: "center", marginBottom: "20px" }}>Pick a tournament</div>
            <LeagueOrbit mode={mode} setMode={setMode} onPick={setSelected} />
          </>
        )}
      </div>
    </div>
  );
}
