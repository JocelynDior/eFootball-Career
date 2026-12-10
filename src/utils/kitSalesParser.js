// Parses the text pasted into the Kit Sales popup.
//
// Expected line (one signed player per line):
//   Arsenal | Bukayo Saka | 120 | 260 | 90
//   Team Name | Player Name | Min Kits Per Day | Max Kits Per Day | Price Per Kit
//
// Also accepted: a range in one cell ("120-260"), a table with leading/trailing "|", tabs instead of "|",
// "€90", "90 euros", markdown bold, bullets, a header row and "---" separator rows (all skipped).
// Teams are matched like the sponsor paste (accents and case ignored, one partial match is fine). Players are
// matched to the club's signed players by name (accents and case ignored), or by surname when only one fits.
//
// Strict about: unknown teams, players who are not signed at that team, numbers that cannot be read, a maximum
// below the minimum, or values that look like typos. A bad line is flagged in the preview and never guessed.

import { resolveTeam } from "./broadcastParser";
import { normalizeName } from "./contractImport";
import { dailyRange } from "./kitSales";

const MAX_KITS = 5000;  // kits per day for one player: above this is almost certainly a typo
const MAX_PRICE = 1000; // euros for one kit

const surnameOf = (normalized) => normalized.split(" ").filter(Boolean).pop() || "";

function cleanLine(raw) {
  return String(raw)
    .replace(/\*\*|__|`/g, "")
    .replace(/\\([\\\-*_`.:|()])/g, "$1")
    .replace(/(?:\s*\\)+\s*$/, "")
    .replace(/^\s*[-*•]\s+/, "")
    .trim();
}

// "120" "1,200" "€90" "90 euros" "89.99" -> number, or null when it is not clearly one number.
function readNumber(cell) {
  const s = String(cell ?? "")
    .toLowerCase()
    .replace(/[€$£]/g, "")
    .replace(/\b(?:euros?|eur|kits?|per\s*kit|per\s*day|\/\s*day|\/\s*kit)\b/g, "")
    .replace(/[\s_]/g, "")
    .replace(/,(?=\d{3}(?:\D|$))/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  return Number(s);
}

// "120-260" / "120 – 260" / "120 to 260" -> [120, 260]
function readRange(cell) {
  const m = /^\s*(\d[\d,]*)\s*(?:-|–|—|to)\s*(\d[\d,]*)\s*(?:kits?)?(?:\s*(?:per|\/)\s*day)?\s*$/i.exec(String(cell ?? ""));
  if (!m) return null;
  return [Number(m[1].replace(/,/g, "")), Number(m[2].replace(/,/g, ""))];
}

function splitCells(line) {
  const cells = line.includes("|") ? line.split("|") : line.includes("\t") ? line.split("\t") : [];
  return cells.map((c) => c.trim()).filter((c, i, arr) => !(c === "" && (i === 0 || i === arr.length - 1)));
}

function parseLine(line) {
  const cells = splitCells(line);
  if (cells.length < 4) return { error: 'Expected: Team | Player | Min | Max | Price (separated by "|")' };

  const [teamText, playerText, ...nums] = cells;
  if (!teamText) return { error: "Missing team name" };
  if (!playerText) return { error: "Missing player name" };

  let min, max, price;
  if (nums.length >= 3) {
    min = readNumber(nums[0]); max = readNumber(nums[1]); price = readNumber(nums[2]);
  } else {
    const range = readRange(nums[0]);
    if (range) { [min, max] = range; price = readNumber(nums[1]); }
    else { min = null; max = null; price = null; }
  }
  if (min === null || max === null) return { error: "Could not read the kits per day (minimum and maximum)" };
  if (price === null) return { error: "Could not read the price per kit" };

  min = Math.round(min); max = Math.round(max);
  price = Math.round(price * 100) / 100;
  if (min < 0) return { error: "Minimum kits per day can't be negative" };
  if (max < min) return { error: `Maximum (${max}) is lower than the minimum (${min})` };
  if (max <= 0) return { error: "Maximum kits per day must be more than zero" };
  if (max > MAX_KITS) return { error: `${max.toLocaleString("en-US")} kits per day looks too high, please check it` };
  if (!(price > 0)) return { error: "Price per kit must be more than zero" };
  if (price > MAX_PRICE) return { error: `€${price.toLocaleString("en-US")} per kit looks too high, please check it` };

  return { teamText, playerText, dailyMin: min, dailyMax: max, kitPrice: price };
}

const isHeader = (line) => /^\W*team\W*\|?\W*player/i.test(line) || /^[\s|:\-–—=_]{3,}$/.test(line);

/**
 * @param {string} text
 * @param {{ knownTeams?: string[], squads?: Record<string, {id:string, name:string}[]> }} opts
 *   knownTeams  the teams of the league (names are validated and corrected)
 *   squads      per team, the signed players the prompt was built from; pasted players must be among them
 * @returns {{ teams: { team, players: {playerId,name,pastedName,dailyMin,dailyMax,kitPrice,lineNo}[],
 *                      missing: string[], low:number, high:number }[],
 *             untouchedTeams: string[],
 *             errors: {lineNo,line,reason}[], warnings: {lineNo,line,reason}[],
 *             count:number, playerCount:number }}
 *   count = teams that will be saved. A team in the paste REPLACES its saved data; a team not in it is left alone.
 */
export function parseKitSalesText(text, { knownTeams, squads = {} } = {}) {
  const errors = [];
  const warnings = [];
  const byTeam = new Map(); // team -> { team, players: Map(playerId -> row) }

  String(text || "").split(/\r?\n/).forEach((rawLine, i) => {
    const lineNo = i + 1;
    const line = cleanLine(rawLine);
    if (!line || isHeader(line)) return;

    const parsed = parseLine(line);
    if (parsed.error) { errors.push({ lineNo, line, reason: parsed.error }); return; }

    let team = parsed.teamText.replace(/\s+/g, " ");
    if (knownTeams && knownTeams.length) {
      const res = resolveTeam(team, knownTeams);
      if (!res.team) { errors.push({ lineNo, line, reason: res.reason }); return; }
      team = res.team;
    }

    const roster = squads[team] || [];
    const typed = normalizeName(parsed.playerText);
    let hit = roster.find((p) => normalizeName(p.name) === typed);
    if (!hit && typed) {
      const sn = surnameOf(typed);
      const sameSurname = roster.filter((p) => surnameOf(normalizeName(p.name)) === sn);
      if (sn && sameSurname.length === 1) hit = sameSurname[0];
    }
    if (!hit) {
      errors.push({ lineNo, line, reason: `"${parsed.playerText}" is not a signed player of ${team}` });
      return;
    }

    let t = byTeam.get(team);
    if (!t) { t = { team, players: new Map() }; byTeam.set(team, t); }
    if (t.players.has(hit.id)) {
      warnings.push({ lineNo, line, reason: `${hit.name} appears more than once at ${team}. The first line is used.` });
      return;
    }
    t.players.set(hit.id, {
      playerId: hit.id, name: hit.name, pastedName: parsed.playerText,
      dailyMin: parsed.dailyMin, dailyMax: parsed.dailyMax, kitPrice: parsed.kitPrice, lineNo,
    });
  });

  const teams = [...byTeam.values()].map((t) => {
    const players = [...t.players.values()];
    const have = new Set(players.map((p) => p.playerId));
    const missing = (squads[t.team] || []).filter((p) => !have.has(p.id)).map((p) => p.name);
    if (missing.length) {
      warnings.push({ lineNo: null, line: "", reason: `${t.team}: no line for ${missing.join(", ")}. ${missing.length === 1 ? "He" : "They"} will earn no kit money until you paste again.` });
    }
    const { low, high } = dailyRange(players);
    return { team: t.team, players, missing, low, high };
  });

  const untouchedTeams = knownTeams ? knownTeams.filter((k) => !byTeam.has(k)) : [];

  return {
    teams,
    untouchedTeams,
    errors,
    warnings,
    count: teams.length,
    playerCount: teams.reduce((s, t) => s + t.players.length, 0),
  };
}
