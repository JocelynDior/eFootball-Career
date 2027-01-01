import { useState, useEffect } from "react";
import { ref } from "firebase/database";
import { db } from "../firebase";
import { getTeamIcon } from "../utils/teamIcons";
import { onCached } from "../utils/cache";

const HEADS = ["P", "W", "D", "L", "GS", "GC", "GD", "Pts"];
// Career mode shrinks a wide canvas to fit the phone, so sizes are scaled by the
// same amount to look the same on screen as the eChampions table.
const screenW = window.screen.width;
const k = screenW < 900 ? Math.min(1200, Math.max(780, screenW * 2)) / screenW : 1;
const px = n => Math.round(n * k * 10) / 10;

const LINE = "rgba(255,20,147,0.28)";
const cols = `${px(16)}px minmax(0,1fr) repeat(8, ${px(19)}px)`;
const row = { display: "grid", gridTemplateColumns: cols, alignItems: "center", columnGap: px(1), padding: `${px(5)}px ${px(1)}px`, borderBottom: `${px(1)}px solid ${LINE}`, textAlign: "center", fontSize: px(10.5), color: "#fff" };
const small = { fontSize: px(13), background: "none", border: "none", cursor: "pointer" };

const stats = t => {
  const gs = t.gs ?? t.goalsFor ?? 0, gc = t.gc ?? t.goalsAgainst ?? 0;
  return [t.p ?? t.played ?? 0, t.w ?? t.won ?? 0, t.d ?? t.drawn ?? 0, t.l ?? t.lost ?? 0, gs, gc, t.gd ?? gs - gc, t.pts ?? t.points ?? 0];
};

export default function LeagueTable({ league, teams = [], onEdit, onDelete }) {
  const [links, setLinks] = useState({});
  const [zones, setZones] = useState([]);
  const [lines, setLines] = useState([]);

  useEffect(() => {
    const a = onCached(ref(db, `career_${league}_settings/teamLinks`), s => setLinks(s.val() || {}));
    const b = onCached(ref(db, `career_${league}_settings/zones`), s => {
      setZones(s.val()?.colorZones || []);
      setLines(s.val()?.dashedLines || []);
    });
    return () => { a(); b(); };
  }, [league]);

  const sorted = [...teams].sort((a, b) => {
    const x = stats(a), y = stats(b);
    return y[7] - x[7] || y[6] - x[6] || y[4] - x[4];
  });

  if (!sorted.length) return <p style={{ textAlign: "center", color: "#fff", fontSize: px(13) }}>No teams yet</p>;

  return (
    <div>
      <div style={{ ...row, fontWeight: 700 }}>
        <span>#</span><span style={{ textAlign: "left" }}>Club</span>
        {HEADS.map(h => <span key={h}>{h}</span>)}
      </div>
      {sorted.map((team, i) => {
        const rank = i + 1;
        const zone = zones.find(z => rank >= z.from && rank <= z.to);
        const icon = getTeamIcon(team.name) || (links[team.name] && getTeamIcon(links[team.name]));
        return (
          <div key={team.key || i}>
            <div style={{ ...row, boxShadow: zone ? `inset ${px(3)}px 0 ${zone.color}` : "none" }}>
              <span>{rank}</span>
              <span style={{ display: "flex", alignItems: "center", gap: px(4), textAlign: "left", minWidth: 0 }}>
                {icon && <img src={icon} alt="" style={{ width: px(44), height: px(44), objectFit: "contain", flex: "none" }} />}
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 700, overflowWrap: "anywhere" }}>{team.name}</span>
                </span>
              </span>
              {stats(team).map((v, n) => <span key={n} style={{ fontWeight: n === 7 ? 800 : 400 }}>{v}</span>)}
            </div>
            {(onEdit || onDelete) && (
              <div style={{ display: "flex", gap: px(8), justifyContent: "flex-end", padding: px(4) }}>
                {onEdit && <button style={small} onClick={() => onEdit(team)} aria-label={`Edit ${team.name}`}>✏️</button>}
                {onDelete && <button style={small} onClick={() => onDelete(team.key)} aria-label={`Delete ${team.name}`}>🗑️</button>}
              </div>
            )}
            {lines.some(d => d.afterPosition === rank) && <div style={{ borderTop: `${px(2)}px dashed ${LINE}` }} />}
          </div>
        );
      })}
      {zones.map((z, i) => <small key={i} style={{ display: "block", borderLeft: `${px(3)}px solid ${z.color}`, paddingLeft: px(6), marginTop: px(4), fontSize: px(11), color: "#fff" }}>{z.from}–{z.to}: {z.label}</small>)}
    </div>
  );
}
