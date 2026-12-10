// ─────────────────────────────────────────────────────────────────────────
// Player kit sales: every signed player sells shirts for his club.
//
// Stored per club at career_team_management/{team}/kitSalesPlayers
//   { startTs, updatedAt, players: { [playerId]: { name, dailyMin, dailyMax, kitPrice } } }
//   startTs     = the first day this club earned kit money from players (kept when the admin pastes again)
//   players     = replaced as a whole by every paste, so a re-paste never leaves old numbers behind
//
// Each day, for each club, ONE "Kit Sales" income entry is written (the same shape the existing kit engine
// writes), with a per-player breakdown inside:
//   career_team_management/{team}/finance/transactions/kitsales_players_{YYYY-MM-DD}
// The key is fixed per day, so running it twice (or two devices at once) can never pay a day twice.
// Only players who are STILL signed in the squad earn, and only players that were in the paste.
// Pasting adds no money by itself: money only arrives through processPlayerKitSales (daily).
// ─────────────────────────────────────────────────────────────────────────
import { db } from "../firebase";
import { ref, get, update } from "firebase/database";
import { isRegistered } from "./squadContracts";

export const KIT_SALES_CATEGORY = "Kit Sales";
export const KIT_SALES_ID = "players"; // goes in tx.kitSalesId, so the Finance list shows the shirt icon
export const PLAYERS_PER_PART_TEAMS = 5; // teams per ChatGPT prompt

const ALL_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SECTION_ORDER = { starting: 0, bench: 1, reserve: 2 };

export const kitSalesPath = (team) => `career_team_management/${team}/kitSalesPlayers`;
const txPath = (team) => `career_team_management/${team}/finance/transactions`;

/* ─── Who sells kits ──────────────────────────────────────────────────── */
// Signed (registered, not expired) players with a name, in squad order. A player out on loan is left out:
// he plays, and sells shirts, at the other club.
export function getSignedPlayers(players, now = Date.now()) {
  return (players || [])
    .filter((p) => p && String(p.name || "").trim() && isRegistered(p, now) && p.loanStatus !== "out")
    .sort((a, b) => {
      const s = (SECTION_ORDER[a.role] ?? 9) - (SECTION_ORDER[b.role] ?? 9);
      return s !== 0 ? s : (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0);
    });
}

/* ─── The ChatGPT prompt ──────────────────────────────────────────────── */
// teams: [{ team: "Arsenal", players: [{ name: "Bukayo Saka" }, ...] }]
// Returns one prompt per ~5 teams so every answer fits in one reply:
//   [{ part, parts, teams: [names], playerCount, text }]
export function buildKitSalesPrompts({ leagueName = "league", teams = [], teamsPerPart = PLAYERS_PER_PART_TEAMS } = {}) {
  const usable = (teams || []).filter((t) => t && t.team && (t.players || []).length > 0);
  const size = Math.max(1, Math.floor(teamsPerPart) || PLAYERS_PER_PART_TEAMS);
  const chunks = [];
  for (let i = 0; i < usable.length; i += size) chunks.push(usable.slice(i, i + size));

  return chunks.map((chunk, i) => {
    const playerCount = chunk.reduce((s, t) => s + t.players.length, 0);
    const text = [
      `I run a football career game. Below are ${chunk.length} team${chunk.length === 1 ? "" : "s"} of the ${leagueName} (part ${i + 1} of ${chunks.length}), with their signed players.`,
      "",
      "For each player, estimate how many shirts (kits) with his name his club sells per day, as a realistic range (the fewest and the most kits per day), and the price of ONE kit in euros.",
      "Reply with ONE code block only and nothing else (so I can use the Copy button), one player per line, in exactly this format:",
      "Team Name | Player Name | Min Kits Per Day | Max Kits Per Day | Price Per Kit",
      "Use the exact team and player names I gave you. Write every number in full digits only (for example 120, not 1.2k), with no commas, symbols or letters in the numbers. The maximum must not be lower than the minimum. Include every player of every team, never skip one, and give your best estimate if unsure.",
      "",
      `That is ${playerCount} line${playerCount === 1 ? "" : "s"} in total.`,
      "",
      "Teams and players:",
      ...chunk.map((t) => `${t.team}: ${t.players.map((p) => String(p.name).trim()).join(", ")}`),
    ].join("\n");
    return { part: i + 1, parts: chunks.length, teams: chunk.map((t) => t.team), playerCount, text };
  });
}

/* ─── The paste record ────────────────────────────────────────────────── */
// Local midnight (ms) of the given time.
export function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// What gets stored for one club (replaces the old players list entirely). `existing` is the node as it is now:
// its startTs is kept, so a re-paste neither restarts nor backfills anything.
export function buildKitSalesRecord(players, existing = null, now = Date.now()) {
  const record = {};
  for (const p of players || []) {
    if (!p?.playerId) continue;
    record[p.playerId] = { name: p.name, dailyMin: Number(p.dailyMin), dailyMax: Number(p.dailyMax), kitPrice: Number(p.kitPrice) };
  }
  const startTs = Number(existing?.startTs) > 0 ? Number(existing.startTs) : startOfDay(now);
  return { startTs, updatedAt: now, players: record };
}

/* ─── The daily calculation ───────────────────────────────────────────── */
export function ymd(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function hashString(s) {
  let h = 0;
  for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 100000;
  return h;
}

// Kits sold by ONE player on ONE day: inside his range, and the same answer every time for the same
// day (the same seeded formula the existing kit engine uses), so a re-run never changes a day.
export function kitsForDay(dateStr, playerId, dailyMin, dailyMax) {
  const min = Math.max(0, Math.floor(Number(dailyMin)) || 0);
  const max = Math.max(min, Math.floor(Number(dailyMax)) || 0);
  const seed = parseInt(String(dateStr).replace(/-/g, ""), 10) + hashString(playerId);
  const pseudoRand = ((seed * 9301 + 49297) % 233280) / 233280;
  return Math.min(max, Math.floor(min + pseudoRand * (max - min + 1)));
}

// One club, one day. `config` is the stored players map, `squad` the club's current squad (objects with id).
// Only configured players who are signed in the squad today earn.
// Returns { amount, kits, breakdown: { [playerId]: { name, kits, price, amount } } }.
export function computeKitSalesDay(config, squad, dateStr, now = Date.now()) {
  const signed = new Map(getSignedPlayers(squad, now).map((p) => [p.id, p]));
  const breakdown = {};
  let amount = 0;
  let kits = 0;
  for (const [playerId, c] of Object.entries(config || {})) {
    const p = signed.get(playerId);
    if (!p) continue;
    const price = Number(c.kitPrice) || 0;
    if (!(price > 0)) continue;
    const n = kitsForDay(dateStr, playerId, c.dailyMin, c.dailyMax);
    if (n <= 0) continue;
    const a = n * price;
    breakdown[playerId] = { name: p.name || c.name || "Player", kits: n, price, amount: a };
    amount += a;
    kits += n;
  }
  return { amount, kits, breakdown };
}

// The finance entry for one day, in the shape the existing kit engine writes (type income, "Kit Sales").
export function buildKitSalesTx(team, date, result) {
  const dateStr = ymd(date);
  const count = Object.keys(result.breakdown).length;
  return {
    type: "income",
    category: KIT_SALES_CATEGORY,
    source: `${result.kits.toLocaleString("en-US")} kits from ${count} player${count === 1 ? "" : "s"}`,
    amount: result.amount,
    month: ALL_MONTHS[date.getMonth()],
    monthIndex: date.getMonth(),
    year: date.getFullYear(),
    createdAt: date.getTime(),
    debitDate: dateStr,
    kitSalesId: KIT_SALES_ID,
    kitsCount: result.kits,
    breakdown: result.breakdown,
    addedByAdmin: true,
    sentBy: "System (Kit Sales)",
    receivedBy: team,
  };
}

// Expected money per day for a pasted team (for the preview): from the minimums to the maximums.
export function dailyRange(players) {
  let low = 0, high = 0;
  for (const p of players || []) {
    low += (Number(p.dailyMin) || 0) * (Number(p.kitPrice) || 0);
    high += (Number(p.dailyMax) || 0) * (Number(p.kitPrice) || 0);
  }
  return { low, high };
}

/* ─── The daily run (called from Team Management on page load) ────────── */
// Pays every day from the club's startTs up to today that has no kit entry yet. Safe to call any time, from any
// number of devices: the entry key is fixed per day. Returns the number of days written. Never throws.
export async function processPlayerKitSales(team, { now = Date.now() } = {}) {
  try {
    if (!team) return 0;
    const cfg = (await get(ref(db, kitSalesPath(team)))).val();
    if (!cfg || !cfg.players || !(Number(cfg.startTs) > 0)) return 0;

    const [squadSnap, txSnap] = await Promise.all([
      get(ref(db, `career_team_management/${team}/squad`)),
      get(ref(db, txPath(team))),
    ]);
    const squad = Object.entries(squadSnap.val() || {}).map(([id, v]) => ({ ...v, id }));
    const existingKeys = new Set(Object.keys(txSnap.val() || {}));

    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const cursor = new Date(Number(cfg.startTs));
    cursor.setHours(0, 0, 0, 0);

    const writes = {};
    let days = 0;
    while (cursor <= today) {
      const dateStr = ymd(cursor);
      const key = `kitsales_players_${dateStr}`;
      if (!existingKeys.has(key)) {
        const result = computeKitSalesDay(cfg.players, squad, dateStr, now);
        if (result.amount > 0) {
          writes[`${txPath(team)}/${key}`] = buildKitSalesTx(team, new Date(cursor), result);
          days++;
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    if (days > 0) await update(ref(db), writes);
    return days;
  } catch (e) {
    console.error("Player kit sales error:", e);
    return 0;
  }
}
