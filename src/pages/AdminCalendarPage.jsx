import { useState, useEffect, useRef } from "react";
import { db, PATHS } from "../firebase";
import { ref, onValue, set, remove, get, update } from "firebase/database";
import Navbar from "../components/Navbar";
import BackgroundVideo from "../components/BackgroundVideo";
import Modal from "../components/Modal";
import { uploadToImgBB } from "../utils/imgUpload";
import { useAdmin } from "../context/AdminContext";
import { useNavigate } from "react-router-dom";
import AddFixturesModal from "../modals/AddFixturesModal";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const MONTH_NAMES = [
  "January","February","March","April","May","June",
  "July","August","September","October","November","December"
];

const ALL_TOURNAMENT_OPTIONS = [
  "Premier League","La Liga","Serie A","Bundesliga","Ligue 1","FIFA League",
  "Champions League","Europa League","Conference League","Club World Cup","Super Cup","Tokyo Pre Season",
  "FA Cup","Copa Del Rey","Coppa Italia","DFB Pokal","Coupe de France","FIFA Cup","FIFA Super Cup",
];
// French and German tournaments are hidden from the picker (not removed): existing events keep working.
const HIDDEN_TOURNAMENTS = new Set(["Bundesliga","Ligue 1","DFB Pokal","Coupe de France"]);
const TOURNAMENT_OPTIONS = ALL_TOURNAMENT_OPTIONS.filter(t => !HIDDEN_TOURNAMENTS.has(t));

function fmtYMD(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function getDayLabel(ds, activeMonths) {
  const [y, mo, d] = ds.split("-").map(Number);
  const m = mo - 1;
  const entry = activeMonths.find(x => x.year === y && x.month === m);
  const label = entry ? `${MONTH_NAMES[m]} ${y}` : ds;
  return `${d} ${label}`;
}

function getAllCalendarDays(activeMonths) {
  const days = [];
  [...activeMonths]
    .sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month)
    .forEach(({ year, month }) => {
      const dim = new Date(year, month + 1, 0).getDate();
      for (let d = 1; d <= dim; d++) days.push(fmtYMD(year, month, d));
    });
  return days;
}

const GLASS = {
  background: "rgba(255,255,255,0.04)",
  backdropFilter: "blur(12px)",
  WebkitBackdropFilter: "blur(12px)",
  border: "1px solid rgba(255,20,147,0.2)",
};

const inputStyle = {
  width: "100%",
  padding: "0.65rem 0.9rem",
  background: "rgba(0,0,0,0.85)",
  border: "1px solid rgba(255,255,255,0.25)",
  borderRadius: "0.7rem",
  color: "#fff",
  fontFamily: "inherit",
  fontSize: "0.9rem",
  outline: "none",
  boxSizing: "border-box",
  marginBottom: "10px",
};

function btnStyle(variant) {
  const base = {
    padding: "0.55rem 1.3rem",
    borderRadius: "2rem",
    fontFamily: "inherit",
    fontWeight: 700,
    fontSize: "0.85rem",
    cursor: "pointer",
    border: "none",
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    letterSpacing: "0.06em",
    transition: "all 0.25s",
  };
  if (variant === "gold") return { ...base, background: "linear-gradient(135deg, #FF1493, #FF69B4)", color: "#fff" };
  if (variant === "red") return { ...base, background: "rgba(239,68,68,0.8)", color: "#fff" };
  if (variant === "green") return { ...base, background: "rgba(34,197,94,0.8)", color: "#fff" };
  return { ...base, background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.3)", color: "#fff" };
}

// Admin modal section label — normal size (not 2x, admin UI stays compact)
function SectionLabel({ children }) {
  return (
    <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "0.6rem", fontWeight: 700, color: "#fff", letterSpacing: "0.15em", margin: "1.4rem 0 0.8rem", display: "flex", alignItems: "center", gap: "0.5rem", }}>
      {children}
      <div style={{ flex: 1, height: "1px", background: "linear-gradient(90deg, rgba(255,255,255,0.3), transparent)" }} />
    </div>
  );
}

function Toast({ toast }) {
  if (!toast.show) return null;
  const borderColor = toast.type === "success" ? "#22c55e" : toast.type === "error" ? "#ef4444" : "rgba(255,255,255,0.3)";
  return (
    <div style={{ position: "fixed", bottom: "2rem", right: "2rem", background: "rgba(0,0,30,0.97)", backdropFilter: "blur(12px)", border: `1px solid ${borderColor}`, borderRadius: "1.1rem", padding: "0.9rem 1.3rem", color: "#fff", zIndex: 9998, maxWidth: "300px", fontSize: "0.84rem", fontWeight: 600, boxShadow: "0 10px 35px rgba(0,0,0,0.5)" }}>
      {toast.msg}
    </div>
  );
}

// FlipInner — same as CalendarPage, driven by global pairIdx
function FlipInner({ pairs, pairIdx }) {
  const innerRef = useRef(null);
  const prevIdxRef = useRef(pairIdx);
  const imgRef = useRef(null);

  useEffect(() => {
    if (pairs.length <= 1) return;
    if (prevIdxRef.current === pairIdx) return;
    prevIdxRef.current = pairIdx;
    const inner = innerRef.current;
    if (!inner) return;
    inner.classList.add("flipping");
    setTimeout(() => {
      if (imgRef.current && pairs[pairIdx]?.iconUrl) {
        imgRef.current.src = pairs[pairIdx].iconUrl;
        imgRef.current.alt = pairs[pairIdx].name || "";
      }
      inner.classList.remove("flipping");
    }, 250);
  }, [pairIdx, pairs]);

  const initial = pairs[0] || {};
  return (
    <div className="flip-inner" ref={innerRef}>
      <div className="flip-face">
        {initial.iconUrl ? <img ref={imgRef} src={initial.iconUrl} alt={initial.name || ""} /> : <div style={{ width: "48px", height: "48px", borderRadius: "8px", background: "rgba(255,255,255,0.1)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.2rem" }}>⚽</div> }
      </div>
    </div>
  );
}

// Team picker — fixed: no overflow clipping, portal-style absolute positioning, names always visible
function TeamPicker({ value, onChange, clubs, placeholder }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const wrapRef = useRef(null);

  useEffect(() => {
    function handleClick(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const filtered = search ? clubs.filter(c => (c.name || "").toLowerCase().includes(search.toLowerCase())) : clubs;
  const selected = clubs.find(c => c.name === value);

  return (
    <div ref={wrapRef} style={{ position: "relative", marginBottom: "10px", zIndex: 999 }}>
      {/* Trigger */}
      <div onClick={() => setOpen(o => !o)} style={{ ...inputStyle, marginBottom: 0, cursor: "pointer", display: "flex", alignItems: "center", gap: "8px", userSelect: "none", }}>
        {selected?.badge ? <img src={selected.badge} alt="" style={{ width: "24px", height: "24px", objectFit: "contain", borderRadius: "4px", flexShrink: 0 }} /> : <span style={{ width: "24px", height: "24px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1rem", flexShrink: 0 }}>🏟️</span> }
        <span style={{ flex: 1, color: value ? "#fff" : "rgba(255,255,255,0.4)", fontSize: "0.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {value || placeholder || "Select team..."}
        </span>
        <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.75rem", flexShrink: 0 }}>{open ? "▲" : "▼"}</span>
      </div>
      {/* Dropdown — fixed position to escape any overflow:hidden parent */}
      {open && (
        <div style={{ position: "fixed", width: wrapRef.current ? wrapRef.current.offsetWidth + "px" : "280px", left: wrapRef.current ? wrapRef.current.getBoundingClientRect().left + "px" : "auto", top: wrapRef.current ? (wrapRef.current.getBoundingClientRect().bottom + 4) + "px" : "auto", zIndex: 99999, background: "rgba(0,0,20,0.99)", border: "1px solid rgba(255,255,255,0.25)", borderRadius: "10px", overflow: "hidden", boxShadow: "0 12px 40px rgba(0,0,0,0.7)", maxHeight: "260px", display: "flex", flexDirection: "column", }}>
          {/* Search */}
          <div style={{ padding: "8px 8px 4px" }}>
            <input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="Search club..." style={{ ...inputStyle, marginBottom: 0, fontSize: "0.8rem", padding: "0.4rem 0.7rem" }} onClick={e => e.stopPropagation()} />
          </div>
          {/* List */}
          <div style={{ overflowY: "auto", flex: 1 }}>
            {filtered.length === 0 && (
              <div style={{ padding: "12px", color: "rgba(255,255,255,0.4)", fontSize: "0.8rem", textAlign: "center" }}>No clubs found</div>
            )}
            {filtered.map(club => (
              <div key={club.id || club.name} onClick={() => { onChange(club); setOpen(false); setSearch(""); }} style={{ display: "flex", alignItems: "center", gap: "10px", padding: "8px 14px", cursor: "pointer", background: value === club.name ? "rgba(255,255,255,0.12)" : "transparent", transition: "background 0.15s", }} onMouseOver={e => e.currentTarget.style.background = "rgba(255,255,255,0.1)"} onMouseOut={e => e.currentTarget.style.background = value === club.name ? "rgba(255,255,255,0.12)" : "transparent"}>
                {club.badge ? <img src={club.badge} alt="" style={{ width: "28px", height: "28px", objectFit: "contain", borderRadius: "5px", flexShrink: 0 }} /> : <div style={{ width: "28px", height: "28px", background: "rgba(255,255,255,0.1)", borderRadius: "5px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.9rem", flexShrink: 0 }}>🏟️</div> }
                <span style={{ color: "#fff", fontSize: "0.85rem", fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {club.name || "(Unnamed)"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminCalendarPage() {
  const { isAdmin } = useAdmin();
  const navigate = useNavigate();
  const [calData, setCalData] = useState(null);
  const [activeMonths, setActiveMonths] = useState(null);
  const [teamIconRegistry, setTeamIconRegistry] = useState({});
  const [clubs, setClubs] = useState([]);
  const [toast, setToast] = useState({ show: false, msg: "", type: "" });
  const [globalFlipIdx, setGlobalFlipIdx] = useState(0);
  // Month picker
  const [addMonthYear, setAddMonthYear] = useState(new Date().getFullYear());
  const [addMonthMonth, setAddMonthMonth] = useState(new Date().getMonth());
  // Day modal
  const [currentDate, setCurrentDate] = useState(null);
  const [dayModalOpen, setDayModalOpen] = useState(false);
  const [tempEventPairs, setTempEventPairs] = useState([{ name: "", iconUrl: "" }]);
  const [tempTournaments, setTempTournaments] = useState([]);
  const [tempSeason, setTempSeason] = useState("");
  const [saving, setSaving] = useState(false);
  // Event name autocomplete
  const [eventSuggestions, setEventSuggestions] = useState([]);
  const [activeSuggestIdx, setActiveSuggestIdx] = useState(null); // which pair input is focused
  // Fixture modal
  const [fixModalOpen, setFixModalOpen] = useState(false);
  const [fixTournIdx, setFixTournIdx] = useState(null);
  const [fixIdx, setFixIdx] = useState(null);
  const [fixHome, setFixHome] = useState("");
  const [fixAway, setFixAway] = useState("");
  const [fixHomeIcon, setFixHomeIcon] = useState("");
  const [fixAwayIcon, setFixAwayIcon] = useState("");
  const [fixStage, setFixStage] = useState("");
  // Tournament add form
  const [showAddTournForm, setShowAddTournForm] = useState(false);
  const [newTournName, setNewTournName] = useState("");
  const [newTournDesc, setNewTournDesc] = useState("");
  const [newTournIcon, setNewTournIcon] = useState("");
  // Add Fixtures quick entry
  const [addFixOpen, setAddFixOpen] = useState(false);
  // Filter
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterSearch, setFilterSearch] = useState("");
  const [selectedTeam, setSelectedTeam] = useState(null);

  useEffect(() => {
    if (!isAdmin) {
      navigate("/");
      return;
    }
    const unsub1 = onValue(ref(db, "career_calendar/settings"), snap => {
      const d = snap.val();
      if (d?.activeMonths) setActiveMonths(d.activeMonths);
      else setActiveMonths([]);
    });
    const unsub2 = onValue(ref(db, "career_calendarEvents"), snap => setCalData(snap.val() || {}));
    const unsub3 = onValue(ref(db, PATHS.teamIcons), snap => setTeamIconRegistry(snap.val() || {}));
    const unsub4 = onValue(ref(db, "career_team_management"), snap => {
      const data = snap.val() || {};
      const list = Object.entries(data).map(([id, val]) => ({ id, ...val }));
      setClubs(list.filter(c => c.name).sort((a, b) => (a.name || "").localeCompare(b.name || "")));
    });

    // Also pull all teams from every league table so TeamPicker is complete
    const LEAGUE_KEYS = ["premier", "laliga", "seriea", "bundesliga", "ligue1", "championsleague", "europa", "conferenceleague", "clubworldcup", "supercup", "tokyo", "facup", "copadelrey", "coppaitalia", "dfbpokal", "coupesdefrance", "fifa", "fifacup"];
    const leagueUnsubs = LEAGUE_KEYS.map(league =>
      onValue(ref(db, `career_${league}/seasons`), snap => {
        const seasons = snap.val();
        if (!seasons) return;
        setClubs(prev => {
          const existing = new Set(prev.map(c => (c.name || "").trim().toLowerCase()));
          const extras = [];
          for (const seasonData of Object.values(seasons)) {
            const table = seasonData?.table;
            if (!table) continue;
            for (const entry of Object.values(table)) {
              const name = (entry?.name || entry?.team || "").trim();
              if (name && !existing.has(name.toLowerCase())) {
                existing.add(name.toLowerCase());
                extras.push({ id: name, name, badge: entry?.badge || entry?.icon || "" });
              }
            }
          }
          if (!extras.length) return prev;
          return [...prev, ...extras].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
        });
      })
    );

    return () => { unsub1(); unsub2(); unsub3(); unsub4(); leagueUnsubs.forEach(u => u()); };
  }, [isAdmin]);

  // Global flip interval
  useEffect(() => {
    const interval = setInterval(() => setGlobalFlipIdx(i => i + 1), 2800);
    return () => clearInterval(interval);
  }, []);

  function showToast(msg, type = "") {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: "", type: "" }), 3200);
  }

  function getTeamIcon(teamName) {
    if (!teamName) return null;
    const key = teamName.trim().replace(/\./g, "_");
    if (teamIconRegistry[key]) return teamIconRegistry[key];
    const club = clubs.find(c => c.name?.trim().toLowerCase() === teamName.trim().toLowerCase());
    if (club?.badge) return club.badge;
    for (const date in calData) {
      const ev = calData[date];
      if (ev?.tournaments) {
        for (const t of ev.tournaments) {
          for (const f of (t.fixtures || [])) {
            if (f.home?.trim() === teamName.trim() && f.homeIcon) return f.homeIcon;
            if (f.away?.trim() === teamName.trim() && f.awayIcon) return f.awayIcon;
          }
        }
      }
    }
    return null;
  }

  async function saveTeamIcon(teamName, url) {
    if (!teamName || !url) return;
    try {
      await set(ref(db, PATHS.teamIcons + "/" + teamName.trim().replace(/\./g, "_")), url);
    } catch (e) {}
  }

  async function syncTeam(oldName, newName, newIcon) {
    if (!oldName) return;
    try {
      const snap = await get(ref(db, "career_calendarEvents"));
      const all = snap.val() || {};
      for (const [date, ev] of Object.entries(all)) {
        if (!ev?.tournaments) continue;
        let changed = false;
        const tournaments = JSON.parse(JSON.stringify(ev.tournaments));
        for (const t of tournaments) {
          for (const f of (t.fixtures || [])) {
            if (f.home?.trim().toLowerCase() === oldName.trim().toLowerCase()) {
              if (newName) f.home = newName;
              if (newIcon) f.homeIcon = newIcon;
              changed = true;
            }
            if (f.away?.trim().toLowerCase() === oldName.trim().toLowerCase()) {
              if (newName) f.away = newName;
              if (newIcon) f.awayIcon = newIcon;
              changed = true;
            }
          }
        }
        if (changed) await set(ref(db, "career_calendarEvents/" + date), { ...ev, tournaments });
      }
    } catch (e) {}
  }

  function getAllTeamNames() {
    const s = new Set();
    clubs.forEach(c => { if (c.name) s.add(c.name); });
    for (const key in teamIconRegistry) s.add(key.replace(/_/g, "."));
    for (const date in calData) {
      const ev = calData[date];
      if (ev?.tournaments) {
        for (const t of ev.tournaments) {
          for (const f of (t.fixtures || [])) {
            if (f.home) s.add(f.home.trim());
            if (f.away) s.add(f.away.trim());
          }
        }
      }
    }
    return Array.from(s).sort();
  }

  // Get all past event pairs from calData for autocomplete
  function getAllPastEventPairs() {
    const map = {}; // name -> iconUrl
    for (const date in calData) {
      const ev = calData[date];
      if (ev?.eventPairs) {
        for (const p of ev.eventPairs) {
          if (p.name && !map[p.name]) map[p.name] = p.iconUrl || "";
        }
      }
    }
    return map;
  }

  function getEventSuggestions(query) {
    if (!query || query.length < 1) return [];
    const map = getAllPastEventPairs();
    return Object.keys(map)
      .filter(name => name.toLowerCase().includes(query.toLowerCase()))
      .slice(0, 6)
      .map(name => ({ name, iconUrl: map[name] }));
  }

  // Month management
  async function addMonth() {
    const exists = (activeMonths || []).find(m => m.year === Number(addMonthYear) && m.month === Number(addMonthMonth));
    if (exists) {
      showToast("This month is already added", "error");
      return;
    }
    const updated = [...(activeMonths || []), { year: Number(addMonthYear), month: Number(addMonthMonth) }]
      .sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month);
    await set(ref(db, "career_calendar/settings/activeMonths"), updated);
    showToast(`${MONTH_NAMES[addMonthMonth]} ${addMonthYear} added ✓`, "success");
  }

  async function removeMonth(year, month) {
    if (!confirm("Remove this month?")) return;
    const updated = (activeMonths || []).filter(m => !(m.year === year && m.month === month));
    await set(ref(db, "career_calendar/settings/activeMonths"), updated);
    showToast("Month removed", "success");
  }

  // Permanently delete a month: removes it from the calendar AND erases every
  // event / tournament / fixture stored on its dates. Results are never touched.
  async function deleteMonth(year, month) {
    const label = `${MONTH_NAMES[month]} ${year}`;
    try {
      const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
      const [eventsSnap, monthsSnap] = await Promise.all([
        get(ref(db, "career_calendarEvents")),
        get(ref(db, "career_calendar/settings/activeMonths")),
      ]);
      const all = eventsSnap.val() || {};
      const dates = Object.keys(all).filter(k => k.startsWith(prefix) && all[k]);

      let fixtureCount = 0;
      for (const d of dates) {
        for (const t of Object.values(all[d]?.tournaments || {})) {
          fixtureCount += Object.values(t?.fixtures || {}).length;
        }
      }

      const summary = dates.length
        ? `${dates.length} day${dates.length === 1 ? "" : "s"} with events and ${fixtureCount} fixture${fixtureCount === 1 ? "" : "s"} will be erased.`
        : "This month has no events or fixtures.";
      const typed = prompt(
        `Delete ${label} permanently?\n\n${summary}\nThis cannot be undone. Results are not affected.\n\nType ${label.toUpperCase()} to confirm:`
      );
      if (typed === null) return;
      if (typed.trim().toUpperCase() !== label.toUpperCase()) {
        showToast("Name did not match — nothing was deleted", "error");
        return;
      }

      // One atomic write: erase every date in the month + drop it from the active months list
      const updates = {};
      for (const d of dates) updates[`career_calendarEvents/${d}`] = null;
      const remaining = Object.values(monthsSnap.val() || {})
        .filter(m => m && !(m.year === year && m.month === month));
      updates["career_calendar/settings/activeMonths"] = remaining.length ? remaining : null;

      await update(ref(db), updates);
      showToast(`${label} deleted permanently ✓`, "success");
    } catch (e) {
      showToast("Failed to delete month", "error");
    }
  }

  // Day modal
  function openDayModal(ds) {
    const ev = calData[ds];
    setCurrentDate(ds);
    setTempSeason(ev?.season ? String(ev.season) : "");
    setTempEventPairs(ev?.eventPairs ? JSON.parse(JSON.stringify(ev.eventPairs)) : [{ name: "", iconUrl: "" }]);
    setTempTournaments(ev?.tournaments ? JSON.parse(JSON.stringify(ev.tournaments)) : []);
    setShowAddTournForm(false);
    setNewTournName("");
    setNewTournDesc("");
    setNewTournIcon("");
    setEventSuggestions([]);
    setActiveSuggestIdx(null);
    setDayModalOpen(true);
  }

  function navigateDay(dir) {
    const days = getAllCalendarDays(activeMonths || []);
    const idx = days.indexOf(currentDate);
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= days.length) return;
    openDayModal(days[newIdx]);
  }

  async function saveEvent() {
    const validPairs = tempEventPairs.filter(p => p.name || p.iconUrl);
    const validTournaments = (tempTournaments || []).filter(t => t.name);
    if (!validPairs.length && !validTournaments.length) {
      showToast("Enter at least one event or tournament", "error");
      return;
    }
    setSaving(true);
    try {
      await set(ref(db, "career_calendarEvents/" + currentDate), {
        eventPairs: validPairs,
        season: tempSeason ? parseInt(tempSeason) : null,
        tournaments: tempTournaments,
      });
      setDayModalOpen(false);
      showToast("Event saved ✓", "success");
    } catch (e) {
      showToast("Failed to save", "error");
    }
    setSaving(false);
  }

  async function deleteEvent() {
    if (!confirm("Delete this event?")) return;
    try {
      await remove(ref(db, "career_calendarEvents/" + currentDate));
      setDayModalOpen(false);
      showToast("Event deleted", "success");
    } catch (e) {
      showToast("Failed to delete", "error");
    }
  }

  // Fixture modal
  function openFixModal(ti, fi) {
    setFixTournIdx(ti);
    setFixIdx(fi);
    const f = fi !== null ? (tempTournaments[ti]?.fixtures?.[fi] || {}) : {};
    setFixHome(f.home || "");
    setFixAway(f.away || "");
    setFixHomeIcon(getTeamIcon(f.home) || f.homeIcon || "");
    setFixAwayIcon(getTeamIcon(f.away) || f.awayIcon || "");
    setFixStage(f.stage || "");
    setFixModalOpen(true);
  }

  async function saveFix() {
    if (!fixStage && !fixHome && !fixAway) {
      showToast("Select both teams", "error");
      return;
    }
    const oldHome = fixIdx !== null ? (tempTournaments[fixTournIdx]?.fixtures?.[fixIdx]?.home || "") : "";
    const oldAway = fixIdx !== null ? (tempTournaments[fixTournIdx]?.fixtures?.[fixIdx]?.away || "") : "";
    if (fixHomeIcon) await saveTeamIcon(fixHome, fixHomeIcon);
    if (fixAwayIcon) await saveTeamIcon(fixAway, fixAwayIcon);
    if (oldHome && (oldHome !== fixHome || fixHomeIcon)) await syncTeam(oldHome, fixHome, fixHomeIcon);
    if (oldAway && (oldAway !== fixAway || fixAwayIcon)) await syncTeam(oldAway, fixAway, fixAwayIcon);
    const fix = { ...(fixHome ? { home: fixHome, homeIcon: fixHomeIcon } : {}), ...(fixAway ? { away: fixAway, awayIcon: fixAwayIcon } : {}), ...(fixStage ? { stage: fixStage } : {}) };
    const updated = JSON.parse(JSON.stringify(tempTournaments));
    if (!updated[fixTournIdx].fixtures) updated[fixTournIdx].fixtures = [];
    if (fixIdx !== null) updated[fixTournIdx].fixtures[fixIdx] = fix;
    else updated[fixTournIdx].fixtures.push(fix);
    setTempTournaments(updated);
    setFixModalOpen(false);
    showToast("Fixture saved ✓", "success");
  }

  function evHasTeam(ev, team) {
    return ev?.tournaments?.some(t => (t.fixtures || []).some(f => (f.home || "").toLowerCase().includes(team.toLowerCase()) || (f.away || "").toLowerCase().includes(team.toLowerCase()) ) ) || false;
  }

  const allDays = getAllCalendarDays(activeMonths || []);
  const curIdx = allDays.indexOf(currentDate);
  const allTeams = getAllTeamNames();
  const filteredTeams = filterSearch ? allTeams.filter(t => t.toLowerCase().includes(filterSearch.toLowerCase())) : allTeams;

  if (!isAdmin) return null;

  return (
    <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif" }}>
      <BackgroundVideo />
      <Navbar />
      <Toast toast={toast} />
      <div style={{ padding: "24px 20px 60px" }}>
        {/* Header */}
        <div style={{ marginBottom: "24px", display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: "16px" }}>
          <div>
            <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "6px", color: "#fff", margin: 0, textShadow: "0 0 30px rgba(255,255,255,0.2)" }}>ADMIN CALENDAR</h1>
            <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.85rem", fontStyle: "italic", margin: "4px 0 0" }}>Click any date to add or edit events · Changes go live instantly</p>
          </div>
          <button onClick={() => setAddFixOpen(true)} style={{ ...btnStyle("gold"), padding: "12px 24px" }}>⚽ Add Fixtures</button>
        </div>

        {/* Month Manager */}
        <div style={{ ...GLASS, borderRadius: "20px", padding: "18px 20px", marginBottom: "28px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
            <span style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "0.6rem", color: "#fff", letterSpacing: "0.15em", whiteSpace: "nowrap" }}>ACTIVE MONTHS</span>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", flex: 1 }}>
              {(activeMonths || []).length === 0 && <span style={{ color: "rgba(255,255,255,0.3)", fontSize: "0.85rem" }}>No months added yet</span>}
              {[...(activeMonths || [])].sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month).map(({ year, month }) => (
                <div key={`${year}-${month}`} style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.25)", borderRadius: "20px", padding: "5px 14px", fontSize: "0.8rem", fontWeight: 600, color: "#fff", display: "flex", alignItems: "center", gap: "8px" }}>
                  <span>{MONTH_NAMES[month]} {year}</span>
                  <button onClick={() => removeMonth(year, month)} style={{ background: "none", border: "none", color: "#ef4444", cursor: "pointer", fontSize: "1rem", lineHeight: 1, padding: 0 }}>×</button>
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
            <select value={addMonthMonth} onChange={e => setAddMonthMonth(Number(e.target.value))} style={{ ...inputStyle, marginBottom: 0, width: "auto", flex: 1, minWidth: "140px", cursor: "pointer" }}>
              {MONTH_NAMES.map((name, i) => <option key={i} value={i} style={{ background: "#000033" }}>{name}</option>)}
            </select>
            <input type="number" value={addMonthYear} onChange={e => setAddMonthYear(Number(e.target.value))} min="2020" max="2100" style={{ ...inputStyle, marginBottom: 0, width: "100px" }} placeholder="Year" />
            <button onClick={addMonth} style={{ ...btnStyle("gold"), whiteSpace: "nowrap", padding: "10px 20px" }}>+ Add Month</button>
          </div>
        </div>

        {/* Loading spinner */}
        {(calData === null || activeMonths === null) && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "80px 20px", gap: "20px" }}>
            <div style={{ width: "52px", height: "52px", borderRadius: "50%", border: "4px solid rgba(255,255,255,0.1)", borderTop: "4px solid #FF1493", animation: "spin 0.8s linear infinite" }} />
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "3px", color: "rgba(255,255,255,0.5)" }}>LOADING CALENDAR...</div>
          </div>
        )}

        {calData !== null && activeMonths !== null && (activeMonths).length === 0 && (
          <div style={{ textAlign: "center", padding: "60px 20px", color: "rgba(255,255,255,0.3)" }}>
            <div style={{ fontSize: "3rem", marginBottom: "12px" }}>📅</div>
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", letterSpacing: "2px" }}>Add a month to get started</div>
          </div>
        )}

        {/* Month cards */}
        {calData !== null && activeMonths !== null && [...activeMonths]
          .sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month)
          .map(({ year, month }, mi) => {
            const first = new Date(year, month, 1);
            const dim = new Date(year, month + 1, 0).getDate();
            const swd = first.getDay();
            return (
              <div key={`${year}-${month}`} style={{ ...GLASS, borderRadius: "1.8rem", overflow: "hidden", marginBottom: "2.5rem", boxShadow: "0 20px 60px rgba(0,0,0,0.4), 0 0 30px rgba(255,255,255,0.03)", animation: `cardIn 0.65s ${mi * 0.07}s both` }}>
                {/* Month header — centered, 2x bigger */}
                <div style={{ padding: "1rem 1.6rem", background: "rgba(0,0,0,0.98)", borderBottom: "2px solid rgba(255,255,255,0.15)", display: "flex", alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" }}>
                  <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "4px", background: "linear-gradient(180deg, #fff, rgba(255,255,255,0.1))" }} />
                  <h2 className="cal-month-title" style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.5rem", letterSpacing: "0.04em", color: "#fff", margin: 0, textAlign: "center" }}>{MONTH_NAMES[month].toUpperCase()} {year}</h2>
                  <div style={{ position: "absolute", right: "1rem", display: "flex", gap: "8px" }}>
                    <button onClick={() => removeMonth(year, month)} style={{ background: "rgba(255,0,0,0.15)", border: "1px solid rgba(255,0,0,0.3)", color: "#ff6b6b", padding: "4px 12px", borderRadius: "20px", cursor: "pointer", fontSize: "0.75rem", fontWeight: 700 }}>Remove</button>
                    <button onClick={() => deleteMonth(year, month)} style={{ background: "rgba(239,68,68,0.85)", border: "1px solid rgba(239,68,68,1)", color: "#fff", padding: "4px 12px", borderRadius: "20px", cursor: "pointer", fontSize: "0.75rem", fontWeight: 700 }}>🗑 Delete</button>
                  </div>
                </div>
                {/* Weekday headers — 2x bigger */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", background: "rgba(255,255,255,0.05)", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                  {WEEKDAYS.map((w, i) => (
                    <div key={i} className="cal-weekday-header" style={{ padding: "0.65rem 0.3rem", textAlign: "center", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.3rem", color: "#fff", letterSpacing: "0.08em" }}>{w}</div>
                  ))}
                </div>
                {/* Days grid */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)" }}>
                  {Array.from({ length: swd }).map((_, i) => (
                    <div key={`e-${i}`} className="cal-day-cell" style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.03)", minHeight: "115px" }} />
                  ))}
                  {Array.from({ length: dim }, (_, di) => {
                    const d = di + 1;
                    const ds = fmtYMD(year, month, d);
                    const ev = calData[ds];
                    const hasEvent = !!ev;
                    const pairs = ev?.eventPairs || [];
                    const visibleInFilter = !selectedTeam || (ev && evHasTeam(ev, selectedTeam));
                    const pairIdx = pairs.length > 1 ? globalFlipIdx % pairs.length : 0;
                    return (
                      <div key={d} onClick={() => openDayModal(ds)} className="cal-day-cell" style={{ position: "relative", border: "1px solid rgba(255,255,255,0.05)", background: hasEvent && visibleInFilter ? "rgba(51,51,51,0.58)" : "rgba(26,26,26,0.45)", minHeight: "115px", cursor: "pointer", transition: "background 0.2s, border-color 0.25s", opacity: selectedTeam && !visibleInFilter ? 0.25 : 1, overflow: "hidden", }} onMouseOver={e => { e.currentTarget.style.background = "rgba(184,150,12,0.3)"; e.currentTarget.style.borderColor = "rgba(255,255,255,0.15)"; }} onMouseOut={e => { e.currentTarget.style.background = hasEvent && visibleInFilter ? "rgba(51,51,51,0.58)" : "rgba(26,26,26,0.45)"; e.currentTarget.style.borderColor = "rgba(255,255,255,0.05)"; }}>
                        {/* Icon covers cell, flip centered */}
                        {hasEvent && visibleInFilter && pairs.length > 0 && (
                          <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <div style={{ width: "48px", height: "48px", perspective: "300px" }}>
                              <FlipInner pairs={pairs} pairIdx={pairIdx} />
                            </div>
                          </div>
                        )}
                        {hasEvent && visibleInFilter && (
                          <div style={{ position: "absolute", top: "5px", right: "5px", width: "7px", height: "7px", background: "#fff", borderRadius: "50%", boxShadow: "0 0 6px rgba(255,255,255,0.8)", animation: "dotPulse 2.2s ease-in-out infinite", zIndex: 2 }} />
                        )}
                        {/* Day number — 2x bigger */}
                        <div className="cal-day-number" style={{ position: "absolute", top: "6px", left: "6px", zIndex: 3, fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.36rem", fontWeight: 700, color: "#fff", textShadow: hasEvent ? "0 1px 4px rgba(0,0,0,0.9)" : "none", letterSpacing: "0.03em" }}>{d}</div>
                        {!hasEvent && (
                          <div className="cal-no-event-label" style={{ position: "absolute", bottom: "6px", left: 0, right: 0, textAlign: "center", fontSize: "0.58rem", color: "rgba(255,255,255,0.2)", fontStyle: "italic" }}>+ add</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
      </div>

      {/* ── Day Edit Modal ── */}
      <Modal active={dayModalOpen} onClose={() => setDayModalOpen(false)} wide>
        {currentDate && (
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1.2rem" }}>
              <button onClick={() => navigateDay(-1)} disabled={curIdx <= 0} style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", width: "34px", height: "34px", borderRadius: "50%", cursor: curIdx <= 0 ? "default" : "pointer", fontSize: "1.1rem", opacity: curIdx <= 0 ? 0.25 : 1, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>◀</button>
              <h3 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.05rem", fontWeight: 700, color: "#fff", letterSpacing: "0.05em", margin: 0, textAlign: "center", flex: 1, padding: "0 0.5rem" }}> 📅 {getDayLabel(currentDate, activeMonths)} </h3>
              <button onClick={() => navigateDay(1)} disabled={curIdx >= allDays.length - 1} style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", width: "34px", height: "34px", borderRadius: "50%", cursor: curIdx >= allDays.length - 1 ? "default" : "pointer", fontSize: "1.1rem", opacity: curIdx >= allDays.length - 1 ? 0.25 : 1, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>▶</button>
            </div>

            {/* Event Pairs with autocomplete */}
            <SectionLabel>Event Icons & Names</SectionLabel>
            {tempEventPairs.map((pair, idx) => (
              <div key={idx} style={{ display: "flex", alignItems: "flex-start", gap: "10px", background: "rgba(0,0,0,0.4)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", padding: "12px", marginBottom: "8px" }}>
                <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "0.6rem", fontWeight: 700, color: "#fff", whiteSpace: "nowrap", paddingTop: "10px" }}>EVENT {idx + 1}</div>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "6px", position: "relative" }}>
                  <input value={pair.name} onChange={e => { const val = e.target.value; const u = [...tempEventPairs]; u[idx].name = val; setTempEventPairs(u); setActiveSuggestIdx(idx); setEventSuggestions(getEventSuggestions(val)); }} onFocus={() => { setActiveSuggestIdx(idx); setEventSuggestions(getEventSuggestions(pair.name)); }} onBlur={() => setTimeout(() => { setEventSuggestions([]); setActiveSuggestIdx(null); }, 180)} placeholder={`Event ${idx + 1} name`} style={{ ...inputStyle, marginBottom: 0 }} />
                  {/* Autocomplete dropdown */}
                  {activeSuggestIdx === idx && eventSuggestions.length > 0 && (
                    <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 9999, background: "rgba(0,0,20,0.99)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "10px", overflow: "hidden", boxShadow: "0 8px 30px rgba(0,0,0,0.6)" }}>
                      {eventSuggestions.map((sug, si) => (
                        <div key={si} onMouseDown={() => { const u = [...tempEventPairs]; u[idx].name = sug.name; u[idx].iconUrl = sug.iconUrl || u[idx].iconUrl; setTempEventPairs(u); setEventSuggestions([]); setActiveSuggestIdx(null); }} style={{ display: "flex", alignItems: "center", gap: "10px", padding: "8px 12px", cursor: "pointer" }} onMouseOver={e => e.currentTarget.style.background = "rgba(255,255,255,0.1)"} onMouseOut={e => e.currentTarget.style.background = "transparent"}>
                          {sug.iconUrl && <img src={sug.iconUrl} alt="" style={{ width: "26px", height: "26px", objectFit: "contain", borderRadius: "4px" }} />}
                          <span style={{ color: "#fff", fontSize: "0.85rem", fontWeight: 600 }}>{sug.name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <label style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", padding: "6px 12px", borderRadius: "20px", cursor: "pointer", fontSize: "0.75rem", fontWeight: 700 }}> 📁 Image <input type="file" accept="image/*" style={{ display: "none" }} onChange={async e => { const f = e.target.files[0]; if (!f) return; try { const url = await uploadToImgBB(f); const u = [...tempEventPairs]; u[idx].iconUrl = url; setTempEventPairs(u); showToast("Image uploaded ✓", "success"); } catch { showToast("Upload failed", "error"); } }} />
                    </label>
                    {pair.iconUrl && <img src={pair.iconUrl} alt="" style={{ width: "36px", height: "36px", objectFit: "contain", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.2)" }} />}
                  </div>
                </div>
                {tempEventPairs.length > 1 && (
                  <button onClick={() => setTempEventPairs(p => p.filter((_, i) => i !== idx))} style={{ background: "rgba(255,0,0,0.3)", border: "none", color: "#fff", width: "32px", height: "32px", borderRadius: "50%", cursor: "pointer", fontSize: "1rem", flexShrink: 0 }}>🗑</button>
                )}
              </div>
            ))}
            <button onClick={() => setTempEventPairs(p => [...p, { name: "", iconUrl: "" }])} style={{ ...btnStyle("outline"), fontSize: "0.8rem", padding: "0.3rem 0.75rem", marginBottom: "16px" }}>+ Add Another</button>

            <SectionLabel>Season</SectionLabel>
            <input value={tempSeason} onChange={e => setTempSeason(e.target.value)} placeholder="e.g. 4" type="number" style={inputStyle} />

            <SectionLabel>Tournaments</SectionLabel>
            {tempTournaments.map((t, ti) => (
              <div key={ti} style={{ background: "rgba(0,0,0,0.72)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "1.1rem", padding: "0.9rem 1rem", marginBottom: "0.8rem" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.7rem", marginBottom: "0.6rem" }}>
                  {t.iconUrl && <img src={t.iconUrl} alt="" style={{ width: "38px", height: "38px", objectFit: "contain", borderRadius: "6px" }} />}
                  <div style={{ flex: 1 }}>
                    <div style={{ color: "#fff", fontWeight: 700, fontSize: "3rem" }}>{t.name}</div>
                    {t.description && <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "2.16rem", marginTop: "0.2rem" }}>{t.description}</div>}
                  </div>
                  <label style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", padding: "4px 10px", borderRadius: "12px", cursor: "pointer", fontSize: "0.7rem", fontWeight: 700 }}> 🖼 <input type="file" accept="image/*" style={{ display: "none" }} onChange={async e => { const f = e.target.files[0]; if (!f) return; try { const url = await uploadToImgBB(f); const u = JSON.parse(JSON.stringify(tempTournaments)); u[ti].iconUrl = url; setTempTournaments(u); showToast("Icon uploaded ✓", "success"); } catch(err) { console.error("Icon upload error:", err); showToast("Icon upload failed: " + (err.message || "unknown error"), "error"); } }} />
                  </label>
                  <label style={{ background: "rgba(255,20,147,0.15)", border: "1px solid rgba(255,20,147,0.4)", color: "#fff", padding: "4px 10px", borderRadius: "12px", cursor: "pointer", fontSize: "0.7rem", fontWeight: 700 }} title="Upload bracket image"> 🏆 <input type="file" accept="image/*" style={{ display: "none" }} onChange={async e => { const f = e.target.files[0]; if (!f) return; try { const url = await uploadToImgBB(f); const u = JSON.parse(JSON.stringify(tempTournaments)); u[ti].bracketImageUrl = url; setTempTournaments(u); showToast("Bracket uploaded ✓", "success"); } catch(err) { console.error("Bracket upload error:", err); showToast("Bracket upload failed: " + (err.message || "unknown error"), "error"); } }} />
                  </label>
                  {t.bracketImageUrl && <img src={t.bracketImageUrl} alt="bracket" style={{ width: "38px", height: "38px", objectFit: "cover", borderRadius: "6px", border: "1px solid rgba(255,20,147,0.4)" }} />}
                  <button onClick={() => setTempTournaments(ts => ts.filter((_, i) => i !== ti))} style={{ background: "rgba(255,0,0,0.3)", border: "none", color: "#fff", width: "28px", height: "28px", borderRadius: "50%", cursor: "pointer", fontSize: "0.8rem" }}>🗑</button>
                </div>
                {(t.fixtures || []).map((f, fi) => {
                  const hi = getTeamIcon(f.home) || f.homeIcon;
                  const ai = getTeamIcon(f.away) || f.awayIcon;
                  return (
                    <div key={fi} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 36px minmax(0,1fr) auto auto", alignItems: "center", gap: "6px", padding: "0.5rem 0", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                        {hi && <img src={hi} alt="" style={{ width: "38px", height: "38px", objectFit: "contain", borderRadius: "6px", flexShrink: 0 }} />}
                        <span style={{ color: "#fff", fontSize: "2.34rem", fontWeight: 600, wordBreak: "break-word", lineHeight: 1.3 }}>{f.home}</span>
                      </div>
                      <div style={{ textAlign: "center" }}><div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.6rem", color: "#fff", fontWeight: 700 }}>vs</div>{f.stage && <div style={{ fontSize: "0.6rem", color: "#FF1493", fontWeight: 700, letterSpacing: 0.5, marginTop: 2 }}>{f.stage}</div>}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexDirection: "row-reverse", minWidth: 0 }}>
                        {ai && <img src={ai} alt="" style={{ width: "38px", height: "38px", objectFit: "contain", borderRadius: "6px", flexShrink: 0 }} />}
                        <span style={{ color: "#fff", fontSize: "2.34rem", fontWeight: 600, wordBreak: "break-word", lineHeight: 1.3, textAlign: "right" }}>{f.away}</span>
                      </div>
                      <button onClick={() => openFixModal(ti, fi)} style={{ background: "rgba(255,255,255,0.1)", border: "none", color: "#fff", padding: "3px 8px", borderRadius: "8px", cursor: "pointer", fontSize: "0.7rem" }}>✏️</button>
                      <button onClick={() => { const u = JSON.parse(JSON.stringify(tempTournaments)); u[ti].fixtures.splice(fi, 1); setTempTournaments(u); }} style={{ background: "rgba(255,0,0,0.2)", border: "none", color: "#ffaaaa", padding: "3px 8px", borderRadius: "8px", cursor: "pointer", fontSize: "0.7rem" }}>🗑</button>
                    </div>
                  );
                })}
                <button onClick={() => openFixModal(ti, null)} style={{ ...btnStyle("green"), padding: "0.3rem 0.75rem", fontSize: "0.7rem", marginTop: "8px" }}>+ Add Fixture</button>
              </div>
            ))}

            {showAddTournForm ? (
              <div style={{ background: "rgba(0,0,0,0.4)", border: "1px dashed rgba(255,255,255,0.2)", borderRadius: "14px", padding: "14px", marginBottom: "12px" }}>
                <select value={newTournName} onChange={e => setNewTournName(e.target.value)} style={{ ...inputStyle }}>
                  <option value="" style={{ background: "#000033" }}>— Select Tournament —</option>
                  {TOURNAMENT_OPTIONS.map(opt => <option key={opt} value={opt} style={{ background: "#000033" }}>{opt}</option>)}
                </select>
                <input value={newTournDesc} onChange={e => setNewTournDesc(e.target.value)} placeholder="Description (optional)" style={inputStyle} />
                <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                  <label style={{ ...btnStyle("outline"), padding: "0.3rem 0.75rem", fontSize: "0.7rem", cursor: "pointer" }}> 📁 Icon <input type="file" accept="image/*" style={{ display: "none" }} onChange={async e => { const f = e.target.files[0]; if (!f) return; try { const url = await uploadToImgBB(f); setNewTournIcon(url); showToast("Icon uploaded ✓", "success"); } catch { showToast("Upload failed", "error"); } }} />
                  </label>
                  {newTournIcon && <img src={newTournIcon} alt="" style={{ width: "36px", height: "36px", objectFit: "contain", borderRadius: "6px" }} />}
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button onClick={() => { if (!newTournName.trim()) { showToast("Select a tournament", "error"); return; } setTempTournaments(ts => [...ts, { name: newTournName.trim(), description: newTournDesc.trim(), iconUrl: newTournIcon, fixtures: [] }]); setNewTournName(""); setNewTournDesc(""); setNewTournIcon(""); setShowAddTournForm(false); }} style={{ ...btnStyle("gold"), fontSize: "0.85rem" }}>Add</button>
                  <button onClick={() => setShowAddTournForm(false)} style={{ ...btnStyle("outline"), fontSize: "0.85rem" }}>Cancel</button>
                </div>
              </div>
            ) : (
              <button onClick={() => setShowAddTournForm(true)} style={{ ...btnStyle("outline"), fontSize: "0.85rem", marginBottom: "16px" }}>+ Add Tournament</button>
            )}

            <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginTop: "1.2rem" }}>
              <button onClick={saveEvent} disabled={saving} style={{ ...btnStyle("gold"), opacity: saving ? 0.7 : 1 }}>{saving ? "Saving..." : "💾 Save Event"}</button>
              {calData[currentDate] && <button onClick={deleteEvent} style={btnStyle("red")}>🗑 Delete Event</button>}
              <button onClick={() => setDayModalOpen(false)} style={btnStyle("outline")}>Cancel</button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Fixture Edit Modal ── */}
      <Modal active={fixModalOpen} onClose={() => setFixModalOpen(false)}>
        <h3 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.05rem", fontWeight: 700, color: "#fff", letterSpacing: "0.05em", marginBottom: "1.5rem", paddingRight: "2.5rem" }}>
          {fixIdx !== null ? "✏️ EDIT FIXTURE" : "➕ ADD FIXTURE"}
        </h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 40px 1fr", gap: "10px", alignItems: "start" }}>
          <div>
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "0.6rem", fontWeight: 700, color: "rgba(255,255,255,0.5)", marginBottom: "6px", letterSpacing: "0.1em" }}>HOME TEAM</div>
            <TeamPicker value={fixHome} clubs={clubs} placeholder="Select home team..." onChange={club => { setFixHome(club.name); setFixHomeIcon(club.badge || getTeamIcon(club.name) || ""); }} />
            {fixHomeIcon && <img src={fixHomeIcon} alt="" style={{ width: "40px", height: "40px", objectFit: "contain", borderRadius: "6px", display: "block", marginTop: "6px" }} />}
          </div>
          <div style={{ textAlign: "center", paddingTop: "28px", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1rem", color: "#fff" }}>VS</div>
          <div>
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "0.6rem", fontWeight: 700, color: "rgba(255,255,255,0.5)", marginBottom: "6px", letterSpacing: "0.1em" }}>AWAY TEAM</div>
            <TeamPicker value={fixAway} clubs={clubs} placeholder="Select away team..." onChange={club => { setFixAway(club.name); setFixAwayIcon(club.badge || getTeamIcon(club.name) || ""); }} />
            {fixAwayIcon && <img src={fixAwayIcon} alt="" style={{ width: "40px", height: "40px", objectFit: "contain", borderRadius: "6px", display: "block", marginTop: "6px" }} />}
          </div>
        </div>
        <div style={{ marginTop: "1.2rem" }}>
          <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "0.6rem", fontWeight: 700, color: "rgba(255,255,255,0.5)", marginBottom: "6px", letterSpacing: "0.1em" }}>STAGE / PHASE (OPTIONAL)</div>
          <select value={fixStage} onChange={e => setFixStage(e.target.value)} style={{ width: "100%", padding: "10px 14px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.4)", borderRadius: 10, color: "#fff", fontFamily: "inherit", fontSize: "0.9rem", outline: "none", marginBottom: "1rem", cursor: "pointer" }}>
            <option value="">— No stage —</option>
            <option value="Play-off 1st Leg">Play-off 1st Leg</option>
            <option value="Play-off 2nd Leg">Play-off 2nd Leg</option>
            <option value="Round of 32 1st Leg">Round of 32 1st Leg</option>
            <option value="Round of 32 2nd Leg">Round of 32 2nd Leg</option>
            <option value="Round of 16 1st Leg">Round of 16 1st Leg</option>
            <option value="Round of 16 2nd Leg">Round of 16 2nd Leg</option>
            <option value="Round of 16">Round of 16</option>
            <option value="Quarter Final 1st Leg">Quarter Final 1st Leg</option>
            <option value="Quarter Final 2nd Leg">Quarter Final 2nd Leg</option>
            <option value="Quarter Final">Quarter Final</option>
            <option value="Semi Final 1st Leg">Semi Final 1st Leg</option>
            <option value="Semi Final 2nd Leg">Semi Final 2nd Leg</option>
            <option value="Semi Final">Semi Final</option>
            <option value="Final">Final</option>
          </select>
        </div>
        <div style={{ display: "flex", gap: "0.6rem" }}>
          <button onClick={saveFix} style={btnStyle("gold")}>💾 Save Fixture</button>
          <button onClick={() => setFixModalOpen(false)} style={btnStyle("outline")}>Cancel</button>
        </div>
      </Modal>

      {/* ── Add Fixtures Quick Entry ── */}
      <AddFixturesModal
        open={addFixOpen}
        onClose={() => setAddFixOpen(false)}
        getTeamIcon={getTeamIcon}
        teamIconRegistry={teamIconRegistry}
        clubs={clubs}
        showToast={showToast}
      />

      {/* ── Filter Modal ── */}
      <Modal active={filterOpen} onClose={() => setFilterOpen(false)}>
        <h3 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.05rem", fontWeight: 700, color: "#fff", letterSpacing: "0.05em", marginBottom: "1.5rem", paddingRight: "2.5rem" }}>🔍 FILTER BY TEAM</h3>
        <input value={filterSearch} onChange={e => setFilterSearch(e.target.value)} placeholder="🔍 Search team..." style={{ width: "100%", background: "rgba(0,0,0,0.7)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "0.7rem", color: "#fff", padding: "0.55rem 0.9rem", fontSize: "0.85rem", fontFamily: "inherit", outline: "none", marginBottom: "0.8rem", boxSizing: "border-box" }} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", maxHeight: "320px", overflowY: "auto", marginBottom: "1rem" }}>
          {filteredTeams.length === 0 ? <div style={{ gridColumn: "1/-1", color: "rgba(255,255,255,0.4)", textAlign: "center", padding: "20px", fontSize: "0.85rem" }}>No teams found</div> : filteredTeams.map(team => {
            const icon = getTeamIcon(team);
            return (
              <div key={team} onClick={() => { setSelectedTeam(team); setFilterOpen(false); showToast(`Filtering: ${team}`, "success"); }} style={{ background: selectedTeam === team ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.08)", border: `1px solid ${selectedTeam === team ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.15)"}`, borderRadius: "2rem", padding: "0.5rem 0.8rem", cursor: "pointer", display: "flex", alignItems: "center", gap: "0.4rem", justifyContent: "center", transition: "all 0.2s", fontWeight: 600, fontSize: "0.8rem", color: "#fff", fontFamily: "inherit" }} onMouseOver={e => { e.currentTarget.style.background = "rgba(255,255,255,0.18)"; }} onMouseOut={e => { e.currentTarget.style.background = selectedTeam === team ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.08)"; }}>
                {icon && <img src={icon} alt="" style={{ width: "20px", height: "20px", objectFit: "contain", borderRadius: "3px" }} />}
                <span>{team}</span>
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
          <button onClick={() => { setSelectedTeam(null); setFilterSearch(""); setFilterOpen(false); showToast("Filter cleared", "success"); }} style={{ flex: 1, padding: "0.55rem 1.3rem", background: "rgba(239,68,68,0.8)", border: "none", color: "#fff", borderRadius: "2rem", cursor: "pointer", fontWeight: 700, fontSize: "0.85rem", fontFamily: "inherit", letterSpacing: "0.06em" }}>CLEAR FILTER</button>
          <button onClick={() => setFilterOpen(false)} style={{ flex: 1, padding: "0.55rem 1.3rem", background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", borderRadius: "2rem", cursor: "pointer", fontWeight: 700, fontSize: "0.85rem", fontFamily: "inherit", letterSpacing: "0.06em" }}>CLOSE</button>
        </div>
      </Modal>

      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        @keyframes cardIn {
          from { opacity: 0; transform: translateY(28px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes dotPulse {
          0%, 100% { opacity: 1; box-shadow: 0 0 6px rgba(255,255,255,0.8); }
          50% { opacity: 0.4; box-shadow: 0 0 14px rgba(255,255,255,0.4); }
        }
        .flip-inner {
          width: 100%;
          height: 100%;
          position: relative;
          transform-style: preserve-3d;
          transition: transform 0.5s ease;
        }
        .flip-inner.flipping {
          transform: rotateY(90deg);
        }
        .flip-face {
          position: absolute;
          inset: 0;
          backface-visibility: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .flip-face img {
          width: 48px;
          height: 48px;
          object-fit: contain;
          border-radius: 8px;
          filter: drop-shadow(0 3px 8px rgba(0,0,0,0.5));
        }
        select option {
          background: #000033;
          color: #fff;
        }
        @media (min-width: 768px) {
          .cal-day-cell {
            min-height: 230px !important;
          }
          .cal-day-number {
            font-size: 4.08rem !important;
            top: 10px !important;
            left: 10px !important;
          }
          .cal-no-event-label {
            font-size: 1.74rem !important;
          }
          .cal-weekday-header {
            font-size: 3.9rem !important;
            padding: 1.2rem 0.3rem !important;
          }
          .cal-month-title {
            font-size: 7.5rem !important;
          }
        }
      `}</style>
    </div>
  );
}
