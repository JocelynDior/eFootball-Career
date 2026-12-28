import { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { db, PATHS } from "../firebase";
import { ref, onValue, update, get } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import {
  STARTING_COUNT, BENCH_COUNT, RESERVE_MAX, SQUAD_MAX, MIN_REGISTERED, freeSlot, slotFixes,
  activePlayers, expiredPlayers, squadCounts, squadTotals, swapPlayers, movePlayerToSlot,
} from "../utils/squadContracts";
import { getSquadFinesSettings, FINE_AMOUNT } from "../utils/squadFines";
import { budgetSummary } from "../utils/budgets";
import Navbar from "../components/Navbar";
import BackgroundVideo from "../components/BackgroundVideo";
import TabBar from "../components/TabBar";
import InlineSpinner from "../components/InlineSpinner";
import SquadPlayerCard from "../components/SquadPlayerCard";
import SquadPitch from "../components/SquadPitch";
import PlayerContractModal from "../modals/PlayerContractModal";
import FullSquadListModal from "../modals/FullSquadListModal";
import AutoSignContractsModal from "../modals/AutoSignContractsModal";
import { getUnsignedPlayers } from "../utils/contractImport";
import { FORMATIONS, DEFAULT_FORMATION } from "../utils/formations";

const STARTING_SLOTS = ["GK","RB","CB","CB","LB","CDM","CM","CM","RW","ST","LW"];
// Trimmed from 12 to 11 slots.
const BENCH_SLOTS = ["GK","DEF","DEF","MID","MID","MID","MID","ATT","ATT","ATT","SUB"];

const SQUAD_TABS = [
  { id: "squad", label: "SQUAD" },
  { id: "transfers", label: "TRANSFERS" },
  { id: "performance", label: "PERFORMANCE" },
];

const GLASS = {
  background: "rgba(255,255,255,0.04)",
  backdropFilter: "blur(12px)",
  WebkitBackdropFilter: "blur(12px)",
  border: "1px solid rgba(255,255,255,0.08)",
};

const money = (n) => `€${Number(n || 0).toLocaleString("en-US")}`;
// Like money, but a negative amount reads -€1,000 (a club over its wage budget).
const signedMoney = (n) => {
  const v = Math.round(Number(n) || 0);
  return v < 0 ? `-€${Math.abs(v).toLocaleString("en-US")}` : `€${v.toLocaleString("en-US")}`;
};

// ── Section card with a title and a count chip ───────────────────────────────
function SectionCard({ title, chip, chipOk, action, style, children }) {
  return (
    <div style={{ ...GLASS, borderRadius: "20px", padding: "28px", marginBottom: "20px", ...style }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "18px", gap: "12px", flexWrap: "wrap" }}>
        <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.6rem", letterSpacing: "3px" }}>{title}</div>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          {chip && (
            <span style={{ color: chipOk ? "#00ff88" : "rgba(255,255,255,0.4)", fontSize: "1.7rem", fontWeight: 700, background: chipOk ? "rgba(0,255,136,0.1)" : "rgba(255,255,255,0.05)", padding: "6px 14px", borderRadius: "20px", border: `1px solid ${chipOk ? "rgba(0,255,136,0.3)" : "rgba(255,255,255,0.1)"}` }}>
              {chip}
            </span>
          )}
          {action}
        </div>
      </div>
      {children}
    </div>
  );
}

// ── Transfer Block (auto-filled from finance transactions) ────────────────────
function TransferBlock({ title, colorRgb, icon, entries }) {
  return (
    <div style={{ ...GLASS, borderRadius: "20px", padding: "24px", marginBottom: "20px", borderColor: `rgba(${colorRgb},0.25)` }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "18px" }}>
        <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "2.8rem", letterSpacing: "2px" }}>
          {icon} {title}
        </div>
        <span style={{ color: `rgb(${colorRgb})`, fontSize: "1.5rem", fontWeight: 700, background: `rgba(${colorRgb},0.1)`, padding: "4px 14px", borderRadius: "20px", border: `1px solid rgba(${colorRgb},0.3)` }}>
          {entries.length} {entries.length === 1 ? "Entry" : "Entries"}
        </span>
      </div>

      {entries.length === 0 ? (
        <div style={{ color: "rgba(255,255,255,0.2)", fontSize: "1.7rem", textAlign: "center", padding: "32px 0" }}>
          No transactions recorded yet
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {entries.map((entry, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: "16px", padding: "16px 20px", background: `rgba(${colorRgb},0.05)`, border: `1px solid rgba(${colorRgb},0.15)`, borderRadius: "14px" }}>
              <div style={{ width: "40px", height: "40px", flexShrink: 0, background: `rgba(${colorRgb},0.15)`, border: `1px solid rgba(${colorRgb},0.3)`, borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.6rem" }}>
                {icon}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "#fff", fontWeight: 700, fontSize: "1.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {entry.source || "Unknown Player"}
                </div>
                <div style={{ color: `rgb(${colorRgb})`, fontSize: "1.5rem", marginTop: "3px" }}>
                  {entry.category}
                  {entry.month && entry.year ? ` · ${entry.month} ${entry.year}` : ""}
                </div>
              </div>
              <div style={{ color: "rgba(255,255,255,0.7)", fontWeight: 800, fontSize: "1.8rem", flexShrink: 0 }}>
                {entry.amount
                  ? `€${Number(entry.amount).toLocaleString()}`
                  : "—"}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Transfers Tab ─────────────────────────────────────────────────────────────
function TransfersTab({ team }) {
  const [transactions, setTransactions] = useState([]);
  const [txLoaded, setTxLoaded] = useState(false);

  useEffect(() => {
    setTxLoaded(false);
    const unsub = onValue(ref(db, `career_team_management/${team}/finance/transactions`), snap => {
      const data = snap.val();
      setTransactions(data ? Object.values(data) : []);
      setTxLoaded(true);
    }, () => setTxLoaded(true));
    return () => unsub();
  }, [team]);

  const bought = transactions.filter(t => t.category === "Player Purchase");
  const sold = transactions.filter(t => t.category === "Player Sales");
  const loanedIn = transactions.filter(t => t.category === "Player Loan In");
  const loanedOut = transactions.filter(t => t.category === "Player Loaned Out");

  if (!txLoaded) return <InlineSpinner label="LOADING TRANSFERS..." padding="80px 20px" />;

  return (
    <div>
      <TransferBlock title="Players Bought" colorRgb="0,255,136" icon="✅" entries={bought} />
      <TransferBlock title="Players Sold" colorRgb="255,107,107" icon="💸" entries={sold} />
      <TransferBlock title="Players Loaned In" colorRgb="255,170,0" icon="🔁" entries={loanedIn} />
      <TransferBlock title="Players Loaned Out" colorRgb="100,180,255" icon="✈️" entries={loanedOut} />
    </div>
  );
}

// ── Main Squad Page ───────────────────────────────────────────────────────────
export default function SquadPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAdmin, manager, managerLoading, teamIconsCache } = useAdmin();
  const [players, setPlayers] = useState([]);
  const [playersLoaded, setPlayersLoaded] = useState(false);
  const [adminTeam, setAdminTeam] = useState(null);
  const [teams, setTeams] = useState([]);
  const [teamIcon, setTeamIcon] = useState(null);
  const [isLoadingDefault, setIsLoadingDefault] = useState(false);
  const [defaultError, setDefaultError] = useState("");
  const [activeTab, setActiveTab] = useState("squad");
  const [allManagers, setAllManagers] = useState([]);
  const [fineStatus, setFineStatus] = useState(null); // { enabled, daysFined }
  const [now, setNow] = useState(Date.now());
  const [balance, setBalance] = useState(0);

  // Card interaction
  const [expandedId, setExpandedId] = useState(null);
  const [swapSource, setSwapSource] = useState(null);
  const [swapError, setSwapError] = useState("");
  const [modal, setModal] = useState(null); // { player, role, slotIndex }
  const [showFullList, setShowFullList] = useState(false);
  const [showAutoSign, setShowAutoSign] = useState(false);
  const [formationId, setFormationId] = useState(DEFAULT_FORMATION);

  // Admin mode: the team picked on this page wins, then the team the admin was viewing in Team Management
  // (sent by its TEAM tab), then the admin's own club. Managers always get their own club.
  const viewedTeam = location.state?.team || null;
  const team = isAdmin
    ? (adminTeam || viewedTeam || manager?.team || null)
    : (manager?.team || null);
  const teamPath = team ? `career_team_management/${team}/squad` : null;

  // Keep expiry labels fresh while the page stays open.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!team || !teamIconsCache) return;
    const icon = teamIconsCache?.[team];
    if (icon) setTeamIcon(icon);
  }, [team, teamIconsCache]);

  useEffect(() => {
    if (!teamPath) return;
    setPlayersLoaded(false);
    const unsub = onValue(ref(db, teamPath), snap => {
      const data = snap.val();
      // The database key is the player's identity. A stored `id` field can be stale (transfers copy the
      // seller's record, id included), and using it would read, save and delete the wrong path.
      setPlayers(data ? Object.entries(data).map(([key, v]) => ({ ...v, id: key })) : []);
      setPlayersLoaded(true);
    }, () => setPlayersLoaded(true));
    return () => unsub();
  }, [teamPath]);

  // Club balance = income − expense, live. Not clamped: a club can be in the red.
  useEffect(() => {
    if (!team) return;
    setBalance(0);
    const unsub = onValue(ref(db, `career_team_management/${team}/finance/transactions`), snap => {
      const data = snap.val();
      if (!data) { setBalance(0); return; }
      setBalance(Object.values(data).reduce((sum, tx) => {
        const amt = Number(tx?.amount) || 0;
        return tx?.type === "income" ? sum + amt : sum - amt;
      }, 0));
    }, () => setBalance(0));
    return () => unsub();
  }, [team]);

  // The formation the manager picked for this team (saved per team).
  useEffect(() => {
    if (!team) return;
    const unsub = onValue(ref(db, `career_team_management/${team}/squad_info/formation`), snap => {
      const v = snap.val();
      setFormationId(FORMATIONS.some(f => f.id === v) ? v : DEFAULT_FORMATION);
    });
    return () => unsub();
  }, [team]);

  async function handleChangeFormation(id) {
    setFormationId(id);
    if (!team) return;
    try {
      await update(ref(db), { [`career_team_management/${team}/squad_info/formation`]: id });
    } catch (e) { setSwapError("Could not save formation: " + e.message); }
  }

  useEffect(() => {
    const unsub = onValue(ref(db, PATHS.accounts), snap => {
      const data = snap.val() || {};
      const mgrs = Object.values(data).filter(a => a.role === "manager" && a.team);
      setAllManagers(mgrs);
      if (isAdmin) {
        const t = [...new Set(mgrs.map(a => a.team))];
        setTeams(t);
      }
    });
    return () => unsub();
  }, [isAdmin]);

  // Move anyone hidden (no real slot) into an empty one, so every counted player can be seen.
  useEffect(() => {
    if (!teamPath || !playersLoaded) return;
    const fixes = slotFixes(players);
    if (Object.keys(fixes).length) update(ref(db, teamPath), fixes).catch((e) => console.error("Could not tidy the squad", e));
  }, [players, playersLoaded, teamPath]);

  // Derived, never stored. Expired players are left out of slots, counts and totals.
  const active = activePlayers(players, now);
  const startingPlayers = active.filter(p => p.role === "starting");
  const benchPlayers = active.filter(p => p.role === "bench");
  const reservePlayers = active.filter(p => p.role === "reserve").sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));
  const expiredList = expiredPlayers(players, now).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const counts = squadCounts(players, now);
  const totals = squadTotals(players, now);
  const budgets = budgetSummary(balance, players, now);
  const currentManager = allManagers.find(m => m.team === team);

  // Players that count towards the squad but are not drawn in any slot: no section, a slot that is
  // out of range or already taken by someone else (this happens to players copied in by a transfer).
  const unplacedPlayers = (() => {
    const out = active.filter(p => p.role !== "starting" && p.role !== "bench" && p.role !== "reserve");
    for (const [list, size] of [[startingPlayers, STARTING_SLOTS.length], [benchPlayers, BENCH_SLOTS.length]]) {
      const taken = new Set();
      for (const p of list) {
        const i = p.slotIndex;
        if (Number.isInteger(i) && i >= 0 && i < size && !taken.has(i)) taken.add(i);
        else out.push(p);
      }
    }
    return out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  })();

  const reserveFull = counts.reserve >= RESERVE_MAX;
  const squadFull = !freeSlot(players, now);
  const addDisabled = reserveFull || squadFull;

  // Fine status: fines on/off and days already fined. The registered count itself is computed above.
  useEffect(() => {
    if (!team) return;
    let cancelled = false;
    (async () => {
      try {
        const [settings, finedSnap] = await Promise.all([
          getSquadFinesSettings(),
          get(ref(db, `career_team_management/${team}/squad_info/finedDates`)),
        ]);
        if (cancelled) return;
        setFineStatus({ enabled: settings.enabled, daysFined: Object.keys(finedSnap.val() || {}).length });
      } catch (e) { /* leave the banner off */ }
    })();
    return () => { cancelled = true; };
  }, [team, counts.registered]);

  function getPlayerForSlot(list, index) {
    return list.find(p => p.slotIndex === index) || null;
  }

  // ── Card actions ──
  function handleTapPlayer(player) {
    setSwapError("");
    if (swapSource) {
      if (swapSource.id === player.id) { setSwapSource(null); return; }
      doSwap(player);
      return;
    }
    setExpandedId(prev => (prev === player.id ? null : player.id));
  }

  async function handleTapEmpty(role, index) {
    setSwapError("");
    if (swapSource) {
      if (role !== "starting" && role !== "bench") return; // reserves have no empty slots
      try {
        const a = players.find(p => p.id === swapSource.id) || swapSource;
        await movePlayerToSlot(team, a, role, index);
      } catch (e) { setSwapError("Move failed: " + e.message); }
      setSwapSource(null);
      return;
    }
    setModal({ player: null, role, slotIndex: index });
  }

  async function doSwap(target) {
    try {
      const a = players.find(p => p.id === swapSource.id) || swapSource;
      const b = players.find(p => p.id === target.id) || target;
      const res = await swapPlayers(team, a, b);
      if (!res.ok) setSwapError(res.message);
    } catch (e) { setSwapError("Swap failed: " + e.message); }
    setSwapSource(null);
  }

  function startSwap(player) { setSwapSource(player); setExpandedId(null); setSwapError(""); }
  function openReview(player) { setExpandedId(null); setModal({ player, role: player.role, slotIndex: player.slotIndex ?? 0 }); }
  function openAddReserve() {
    if (addDisabled) return;
    const maxSlot = reservePlayers.reduce((max, p) => Math.max(max, p.slotIndex || 0), -1);
    setModal({ player: null, role: "reserve", slotIndex: maxSlot + 1 });
  }

  async function handleSetDefaultSquad() {
    if (!team || !isAdmin) return;
    if (startingPlayers.length > 0 || benchPlayers.length > 0) {
      if (!window.confirm("This will overwrite your current Starting XI and Bench, including any signed contracts. Are you sure?")) return;
    }
    setIsLoadingDefault(true); setDefaultError("");
    try {
      const searchRes = await fetch(`https://www.fotmob.com/api/search?term=${encodeURIComponent(team)}`, { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } });
      if (!searchRes.ok) throw new Error("Fotmob search failed");
      const searchData = await searchRes.json();
      const teamHit = searchData?.teams?.[0];
      if (!teamHit) throw new Error(`Team "${team}" not found on Fotmob.`);
      const teamId = teamHit.id;
      const squadRes = await fetch(`https://www.fotmob.com/api/teams?id=${teamId}`, { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } });
      if (!squadRes.ok) throw new Error("Failed to fetch squad data");
      const squadData = await squadRes.json();
      const squad = squadData?.squad || [];
      if (!squad.length) throw new Error(`No squad data available for "${team}" on Fotmob.`);

      const positionMap = { GK:"GK",LB:"LB",LWB:"LWB",RB:"RB",RWB:"RWB",CB:"CB",CDM:"CDM",CM:"CM",CAM:"CAM",LM:"LM",RM:"RM",LW:"LW",RW:"RW",CF:"CF",ST:"ST" };
      const assignedStarting = [];
      const assignedBench = [];
      const skipped = [];

      function findSlotIndex(position, slots, usedIndices) {
        for (let i = 0; i < slots.length; i++) {
          if (usedIndices.includes(i)) continue;
          if (slots[i] === position) return i;
        }
        return -1;
      }

      // Players loaded here have no squad number, wage or value, so they start as "Invalid"
      // until the manager fills those in.
      for (const p of squad) {
        const pos = p.position || "";
        let mappedPos = "";
        for (const [key, val] of Object.entries(positionMap)) {
          if (pos.toLowerCase().includes(key.toLowerCase()) || key.toLowerCase().includes(pos.toLowerCase())) { mappedPos = val; break; }
        }
        if (!mappedPos) { skipped.push(p.name); continue; }
        let idx = findSlotIndex(mappedPos, STARTING_SLOTS, assignedStarting.map((_, i) => i).filter(i => assignedStarting[i]));
        if (idx !== -1) { assignedStarting[idx] = { id: `default_starting_${idx}_${Date.now()}`, name: p.name || "Unknown", position: mappedPos, role: "starting", slotIndex: idx, squadRole: "rotation" }; continue; }
        idx = findSlotIndex(mappedPos, BENCH_SLOTS, assignedBench.map((_, i) => i).filter(i => assignedBench[i]));
        if (idx !== -1) { assignedBench[idx] = { id: `default_bench_${idx}_${Date.now()}`, name: p.name || "Unknown", position: mappedPos, role: "bench", slotIndex: idx, squadRole: "rotation" }; continue; }
        skipped.push(p.name);
      }

      const updates = {};
      players.filter(p => p.role === "starting" || p.role === "bench").forEach(p => { updates[`${teamPath}/${p.id}`] = null; });
      assignedStarting.filter(Boolean).forEach(p => { updates[`${teamPath}/${p.id}`] = p; });
      assignedBench.filter(Boolean).forEach(p => { updates[`${teamPath}/${p.id}`] = p; });
      await update(ref(db), updates);

      const total = assignedStarting.filter(Boolean).length + assignedBench.filter(Boolean).length;
      let msg = `✅ Loaded ${total} players.`;
      if (skipped.length) msg += ` ${skipped.length} skipped: ${skipped.join(", ")}`;
      setDefaultError(msg);
      setTimeout(() => setDefaultError(""), 8000);
    } catch (e) { setDefaultError(e.message || "An error occurred."); }
    setIsLoadingDefault(false);
  }

  if (managerLoading) {
    return (
      <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif", position: "relative" }}>
        <BackgroundVideo /><Navbar />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
          <div style={{ color: "rgba(255,255,255,0.3)", fontFamily: "'Bebas Neue', sans-serif", fontSize: "4rem", letterSpacing: "3px" }}>Loading...</div>
        </div>
      </div>
    );
  }

  if (!isAdmin && !manager) {
    return (
      <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif", position: "relative" }}>
        <BackgroundVideo /><Navbar />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh", padding: "40px 20px" }}>
          <div style={{ ...GLASS, borderRadius: "24px", padding: "48px 36px", maxWidth: "480px", width: "100%", textAlign: "center" }}>
            <div style={{ fontSize: "7rem", marginBottom: "16px" }}>🔒</div>
            <h2 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "6rem", letterSpacing: "3px", color: "#fff", margin: "0 0 10px" }}>Manager Login Required</h2>
            <p style={{ color: "rgba(255,255,255,0.5)", margin: 0, fontSize: "2.8rem" }}>Sign in as a manager to view your squad.</p>
          </div>
        </div>
      </div>
    );
  }

  if (isAdmin && !team) {
    return (
      <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif", position: "relative" }}>
        <BackgroundVideo /><Navbar />
        <div style={{ padding: "32px 20px 80px" }}>
          <div style={{ ...GLASS, borderRadius: "20px", padding: "32px", maxWidth: "480px", margin: "60px auto", textAlign: "center" }}>
            <div style={{ fontSize: "6rem", marginBottom: "16px" }}>🔧</div>
            <h2 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "4rem", letterSpacing: "3px", color: "#fff", margin: "0 0 8px" }}>SELECT TEAM</h2>
            <p style={{ color: "rgba(255,255,255,0.45)", marginBottom: "24px", fontSize: "2rem" }}>Choose a team to manage their squad.</p>
            <select onChange={e => setAdminTeam(e.target.value)} defaultValue="" style={{ width: "100%", padding: "16px 20px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "14px", color: "#fff", fontFamily: "inherit", fontSize: "2.2rem", outline: "none", marginBottom: "16px", cursor: "pointer" }}>
              <option value="">— Select a team —</option>
              {teams.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button onClick={() => navigate("/team-management")} style={{ width: "100%", padding: "14px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "14px", color: "#fff", cursor: "pointer", fontSize: "2rem", fontFamily: "inherit" }}>← Back to Team Management</button>
          </div>
        </div>
        <style>{`select option { background: #000033; color: #fff; }`}</style>
      </div>
    );
  }

  const belowMin = counts.registered < MIN_REGISTERED;
  const swapActive = !!swapSource;

  return (
    <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif", position: "relative" }}>
      <BackgroundVideo />
      <Navbar />

      <div style={{ padding: "32px 20px 80px", margin: "0 auto" }}>

        <button
          onClick={() => navigate("/team-management")}
          style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "20px", padding: "10px 20px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: "rgba(255,255,255,0.7)", cursor: "pointer", fontSize: "1.9rem", fontFamily: "inherit", fontWeight: 600, transition: "all 0.2s" }}
          onMouseOver={e => { e.currentTarget.style.borderColor = "rgba(255,255,255,0.25)"; e.currentTarget.style.color = "#fff"; }}
          onMouseOut={e => { e.currentTarget.style.borderColor = "rgba(255,255,255,0.1)"; e.currentTarget.style.color = "rgba(255,255,255,0.7)"; }}
        >
          ← Back to Team Management
        </button>

        {/* Big centred team logo. Sized to the viewport, never overflows. */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", marginBottom: "28px" }}>
          {teamIcon ? (
            <img
              src={teamIcon}
              alt={team}
              style={{ width: "min(80vw, 60vh, 520px)", maxWidth: "100%", aspectRatio: "1 / 1", objectFit: "contain", display: "block", filter: "drop-shadow(0 0 24px rgba(255,255,255,0.18))" }}
            />
          ) : (
            <div style={{ width: "min(60vw, 40vh, 360px)", aspectRatio: "1 / 1", background: "rgba(255,255,255,0.06)", border: "2px solid rgba(255,255,255,0.1)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "8rem" }}>👥</div>
          )}
          <div style={{ color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "5rem", letterSpacing: "4px", marginTop: "12px" }}>{team}</div>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.7rem", marginTop: "4px" }}>
            Current Manager: <span style={{ color: currentManager ? "#fff" : "rgba(255,255,255,0.25)", fontWeight: 700 }}>{currentManager ? `@${currentManager.username}` : "Unassigned"}</span>
          </div>
          {isAdmin && (
            <button
              onClick={handleSetDefaultSquad}
              disabled={isLoadingDefault}
              style={{ marginTop: "18px", padding: "14px 28px", background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "14px", color: "#fff", fontWeight: 700, fontSize: "1.7rem", cursor: isLoadingDefault ? "not-allowed" : "pointer", transition: "all 0.2s" }}
            >
              {isLoadingDefault ? "⏳ Loading..." : "⚡ Set Default Squad"}
            </button>
          )}
        </div>

        {/* Totals, calculated from signed, unexpired contracts */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "16px", marginBottom: "20px" }}>
          {[
            { label: "Total Wages", value: money(totals.wagesPerSeason) },
            { label: "Squad Value", value: money(totals.value) },
            {
              label: "Wage Budget",
              value: signedMoney(budgets.remainingWageBudget),
              color: budgets.remainingWageBudget < 0 ? "#ff4d4d" : "#fff",
              note: `${signedMoney(budgets.wageBudget)} budget − ${money(budgets.signedWages)} signed wages`,
            },
          ].map(({ label, value, color, note }) => (
            <div key={label} style={{ ...GLASS, borderRadius: "20px", padding: "28px 20px", textAlign: "center", minWidth: 0 }}>
              <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.6rem", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 700, marginBottom: "10px" }}>{label}</div>
              <div style={{ color: color || "#fff", fontWeight: 800, fontSize: "clamp(2.4rem, 6vw, 4rem)", overflowWrap: "anywhere", lineHeight: 1.1 }}>{value}</div>
              {note && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "1.3rem", marginTop: "10px", overflowWrap: "anywhere" }}>{note}</div>}
            </div>
          ))}
        </div>

        <button
          onClick={() => setShowFullList(true)}
          style={{ width: "100%", padding: "32px 24px", marginBottom: "20px", background: "linear-gradient(135deg, rgba(255,20,147,0.22), rgba(255,20,147,0.06))", border: "1px solid rgba(255,20,147,0.5)", borderRadius: "20px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.2rem", letterSpacing: "3px", cursor: "pointer" }}
        >
          View Full Squad List
        </button>

        <button
          onClick={() => setShowAutoSign(true)}
          style={{ width: "100%", padding: "32px 24px", marginBottom: "20px", background: "linear-gradient(135deg, rgba(255,255,255,0.12), rgba(255,255,255,0.04))", border: "1px solid rgba(255,255,255,0.3)", borderRadius: "20px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", fontSize: "3.2rem", letterSpacing: "3px", cursor: "pointer" }}
        >
          Auto Sign Contracts
        </button>

        {defaultError && (
          <div style={{ padding: "16px 24px", borderRadius: "12px", marginBottom: "20px", background: defaultError.startsWith("✅") ? "rgba(0,255,136,0.1)" : "rgba(255,50,50,0.1)", border: `1px solid ${defaultError.startsWith("✅") ? "rgba(0,255,136,0.3)" : "rgba(255,50,50,0.3)"}`, color: defaultError.startsWith("✅") ? "#00ff88" : "#ff6b6b", fontSize: "1.8rem" }}>
            {defaultError}
          </div>
        )}

        {/* Registered count (replaces the old fine banner) */}
        {fineStatus?.enabled && belowMin ? (
          <div style={{ background: "rgba(255,50,50,0.08)", border: "1px solid rgba(255,50,50,0.35)", borderRadius: "14px", padding: "20px 26px", marginBottom: "20px" }}>
            <div style={{ color: "#ff6b6b", fontWeight: 700, fontSize: "1.9rem", marginBottom: "6px" }}>
              ⚠️ {counts.registered} / {MIN_REGISTERED} registered players: {money(FINE_AMOUNT)} fine every day you have fewer than {MIN_REGISTERED}
            </div>
            <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "1.7rem" }}>
              Sign contracts for {MIN_REGISTERED - counts.registered} more player{MIN_REGISTERED - counts.registered === 1 ? "" : "s"}.
              {fineStatus.daysFined > 0 && ` Already fined for ${fineStatus.daysFined} day${fineStatus.daysFined === 1 ? "" : "s"}.`}
            </div>
          </div>
        ) : (
          <div style={{ ...GLASS, borderRadius: "14px", padding: "16px 24px", marginBottom: "20px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <span style={{ color: "rgba(255,255,255,0.6)", fontSize: "1.7rem" }}>Registered players</span>
            <span style={{ color: belowMin ? "#ffcc33" : "#00ff88", fontWeight: 800, fontSize: "2rem" }}>{counts.registered} / {MIN_REGISTERED}</span>
          </div>
        )}

        {/* Tabs */}
        <TabBar tabs={SQUAD_TABS} activeTab={activeTab} onTabChange={setActiveTab} />

        {/* ── SQUAD TAB ── */}
        {activeTab === "squad" && (
          <>
            {swapActive && (
              <div style={{ position: "sticky", top: "136px", zIndex: 50, background: "rgba(255,20,147,0.95)", borderRadius: "14px", padding: "16px 22px", marginBottom: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                <span style={{ color: "#fff", fontWeight: 700, fontSize: "1.7rem" }}>⇄ Swapping {(swapSource.name || "player")}: tap another player or an empty slot</span>
                <button onClick={() => setSwapSource(null)} style={{ background: "rgba(0,0,0,0.35)", border: "1px solid rgba(255,255,255,0.4)", color: "#fff", borderRadius: "10px", padding: "8px 18px", fontWeight: 700, fontSize: "1.5rem", cursor: "pointer" }}>Cancel</button>
              </div>
            )}
            {swapError && <div style={{ color: "#ff6b6b", fontSize: "1.7rem", marginBottom: "16px", padding: "12px 16px", background: "rgba(255,0,0,0.1)", borderRadius: "10px" }}>{swapError}</div>}

            {/* Starting XI on the pitch, laid out by the chosen formation */}
            <SectionCard
              title="Starting XI"
              chip={counts.starting === STARTING_COUNT ? "✅ Full" : `${counts.starting} / ${STARTING_COUNT}`}
              chipOk={counts.starting === STARTING_COUNT}
              action={
                <select
                  value={formationId}
                  onChange={e => handleChangeFormation(e.target.value)}
                  aria-label="Formation"
                  style={{ padding: "10px 16px", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "12px", color: "#fff", fontFamily: "inherit", fontWeight: 700, fontSize: "1.7rem", cursor: "pointer", outline: "none" }}
                >
                  {FORMATIONS.map(f => <option key={f.id} value={f.id}>{f.id}</option>)}
                </select>
              }
            >
              <SquadPitch
                formationId={formationId}
                renderSlot={(slot, i) => {
                  const p = getPlayerForSlot(startingPlayers, i);
                  return (
                    <SquadPlayerCard
                      variant="shirt" player={p} slotLabel={slot.pos} now={now}
                      expanded={!!p && expandedId === p.id} swapActive={swapActive} isSwapSource={!!p && swapSource?.id === p.id}
                      onTap={(pl) => (pl ? handleTapPlayer(pl) : handleTapEmpty("starting", i))}
                      onSwap={startSwap} onReview={openReview}
                    />
                  );
                }}
              />
            </SectionCard>

            {/* Bench: shirts in a grid, 4 per row */}
            <SectionCard title="Bench" chip={counts.bench === BENCH_COUNT ? "✅ Full" : `${counts.bench} / ${BENCH_COUNT}`} chipOk={counts.bench === BENCH_COUNT}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "12px" }}>
                {BENCH_SLOTS.map((posLabel, i) => {
                  const p = getPlayerForSlot(benchPlayers, i);
                  return (
                    <SquadPlayerCard
                      key={i} variant="shirt" player={p} slotLabel={posLabel} now={now}
                      expanded={!!p && expandedId === p.id} swapActive={swapActive} isSwapSource={!!p && swapSource?.id === p.id}
                      onTap={(pl) => (pl ? handleTapPlayer(pl) : handleTapEmpty("bench", i))}
                      onSwap={startSwap} onReview={openReview}
                    />
                  );
                })}
              </div>
            </SectionCard>

            {/* Reserves (max 3): same shirt grid, plus icon on vacant slots */}
            <SectionCard
              title="Reserves"
              chip={`${counts.reserve} / ${RESERVE_MAX}`}
              chipOk={counts.reserve > 0 && counts.reserve <= RESERVE_MAX}
              // Extra room under the shirts for the popped-up Swap / Edit circles, and a higher layer so
              // they sit in front of the Expired Contracts block below instead of being painted over.
              style={{ position: "relative", zIndex: 5, paddingBottom: "110px" }}
            >
              {counts.reserve > RESERVE_MAX && (
                <div style={{ color: "#ffcc33", fontSize: "1.6rem", marginBottom: "14px", padding: "12px 16px", background: "rgba(255,204,51,0.08)", border: "1px solid rgba(255,204,51,0.3)", borderRadius: "10px" }}>
                  You have {counts.reserve} reserves, the maximum is {RESERVE_MAX}. Adding a reserve is blocked until you are back to {RESERVE_MAX} or fewer. Swap a reserve into the Starting XI or Bench, or remove one.
                </div>
              )}
              {squadFull && counts.reserve <= RESERVE_MAX && (
                <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.5rem", marginBottom: "14px" }}>The squad is full ({SQUAD_MAX} players).</div>
              )}
              {teamPath && !playersLoaded ? (
                <InlineSpinner label="LOADING RESERVES..." padding="40px 20px" />
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "12px" }}>
                  {Array.from({ length: Math.max(RESERVE_MAX, reservePlayers.length) }, (_, i) => reservePlayers[i] || null).map((p, i) => (
                    <SquadPlayerCard
                      key={p ? p.id : `vacant_${i}`} variant="shirt" player={p} slotLabel="RES" now={now}
                      expanded={!!p && expandedId === p.id} swapActive={swapActive} isSwapSource={!!p && swapSource?.id === p.id}
                      vacantDisabled={addDisabled}
                      onTap={(pl) => (pl ? handleTapPlayer(pl) : openAddReserve())}
                      onSwap={startSwap} onReview={openReview}
                    />
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Unplaced players: counted in the squad but not in any slot. Tap one to move, edit or delete it. */}
            {unplacedPlayers.length > 0 && (
              <SectionCard title="Unplaced Players" chip={`${unplacedPlayers.length}`} chipOk={false}>
                <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.5rem", marginBottom: "14px", lineHeight: 1.5 }}>
                  These players are in your squad but have no free slot (it is taken or missing). Tap one, then Swap to move them onto an empty slot, or Edit to change or delete them.
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {unplacedPlayers.map(p => (
                    <SquadPlayerCard
                      key={p.id} player={p} variant="slot" now={now}
                      expanded={expandedId === p.id} swapActive={swapActive} isSwapSource={swapSource?.id === p.id}
                      onTap={handleTapPlayer} onSwap={startSwap} onReview={openReview}
                    />
                  ))}
                </div>
              </SectionCard>
            )}

            {/* Expired Contracts: left the club as free agents, not counted anywhere */}
            <SectionCard title="Expired Contracts" chip={`${expiredList.length}`} chipOk={false}>
              {expiredList.length === 0 ? (
                <div style={{ textAlign: "center", padding: "32px", color: "rgba(255,255,255,0.2)", fontSize: "1.7rem" }}>No expired contracts.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {expiredList.map(p => (
                    <SquadPlayerCard
                      key={p.id} player={p} variant="expired" now={now}
                      onTap={(pl) => pl && setModal({ player: pl, role: pl.role, slotIndex: pl.slotIndex ?? 0 })}
                    />
                  ))}
                </div>
              )}
            </SectionCard>
          </>
        )}

        {/* ── TRANSFERS TAB ── */}
        {activeTab === "transfers" && <TransfersTab team={team} />}

        {/* ── PERFORMANCE TAB ── */}
        {activeTab === "performance" && (
          <div style={{ ...GLASS, borderRadius: "20px", padding: "60px 28px", textAlign: "center" }}>
            <div style={{ fontSize: "6rem", marginBottom: "16px" }}>📊</div>
            <div style={{ color: "rgba(255,255,255,0.2)", fontFamily: "'Bebas Neue', sans-serif", fontSize: "4rem", letterSpacing: "3px" }}>Coming Soon</div>
          </div>
        )}

      </div>

      {showFullList && (
        <FullSquadListModal
          names={[...startingPlayers, ...benchPlayers, ...reservePlayers]
            .sort((x, y) => {
              const order = { starting: 0, bench: 1, reserve: 2 };
              return (order[x.role] - order[y.role]) || ((x.slotIndex ?? 0) - (y.slotIndex ?? 0));
            })
            .map(p => (p.name || "").trim() || "?")}
          onClose={() => setShowFullList(false)}
        />
      )}

      {showAutoSign && (
        <AutoSignContractsModal
          team={team}
          allPlayers={players}
          unsignedPlayers={getUnsignedPlayers(players, now)}
          balance={balance}
          isAdmin={isAdmin}
          onClose={() => setShowAutoSign(false)}
        />
      )}

      {modal && (
        <PlayerContractModal
          key={modal.player?.id || `new_${modal.role}_${modal.slotIndex}`}
          team={team}
          player={modal.player}
          role={modal.role}
          slotIndex={modal.slotIndex}
          allPlayers={players}
          isAdmin={isAdmin}
          onClose={() => setModal(null)}
        />
      )}

      <style>{`select option { background: #000033; color: #fff; } input::placeholder { color: rgba(255,255,255,0.3); }`}</style>
    </div>
  );
}
