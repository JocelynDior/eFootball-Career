// Parses the text pasted into the Sponsors popup.
//
// Expected line (one deal per line, 4 deals per team):
//   Manchester United : Main sponsor - Snapdragon - €60,000,000
//   Manchester United : Kit manufacturer - Adidas - €50,000,000
//   Manchester United : Sleeve sponsor - Qatar Airways - €25M
//   Manchester United : Training sponsor - Puma - €10M
//
// Reuses the broadcast parser's team matching (resolveTeam) and follows the same amount rules:
// forgiving about a missing "€", stray spaces in the amount ("€60, 000,000"), M / K / B suffixes,
// en/em dashes, bullets, markdown bold, "per season" after the amount, and several deals pasted
// on one line separated by commas.
// Strict about: unknown teams, an unknown sponsor type, a missing sponsor name, amounts that look
// wrong (such as a bare "€40"), so a bad line is flagged in the preview instead of saving a wrong deal.

import { resolveTeam, formatEuro } from "./broadcastParser";

export { formatEuro };

const MAX_AMOUNT = 1_000_000_000; // anything above €1B is almost certainly a typo
const MIN_AMOUNT = 1_000;         // a bare "€40" is ambiguous, ask the admin to fix it

const SUFFIX = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/** The 4 deals every club has, in display order. `key` is what is stored in Firebase. */
export const SPONSOR_SLOTS = [
  { key: "main", label: "Main sponsor" },
  { key: "kit", label: "Kit manufacturer" },
  { key: "sleeve", label: "Sleeve sponsor" },
  { key: "training", label: "Training sponsor" },
];

// Words people (and ChatGPT) use for each deal type
const SLOT_PATTERNS = [
  ["kit", /^(?:kit\s+manufacturer|kit\s+supplier|kit\s+sponsor|manufacturer|apparel|kit)\b/i],
  ["main", /^(?:main|shirt|front(?:\s+of\s+shirt)?|chest)(?:\s+sponsor)?\b/i],
  ["sleeve", /^sleeve(?:\s+sponsor)?\b/i],
  ["training", /^training(?:\s+(?:kit|sponsor|wear))?\b/i],
];
const SLOT_WORDS = "main|shirt|front|chest|kit|manufacturer|apparel|sleeve|training";

// A comma that starts a NEW deal: followed by "Team : <sponsor type>". Commas inside names never match.
const NEW_ENTRY_SPLIT = new RegExp(`,\\s*(?=[^,:\\n]+?\\s*:\\s*(?:${SLOT_WORDS})\\b)`, "i");

// The amount is the LAST thing on the line: "... - €60, 000,000" or "... 50M"
const END_AMOUNT_RE = /(?:^|[\s\-–—:|(])€?\s*(\d{1,3}(?:,\s*\d{3})+|\d+)(\.\d+)?\s*(billion|million|thousand|bn|mn|b|m|k)?\s*\)?$/i;
const PER_SEASON_RE = /\s*\(?\s*(?:per|a|\/)\s*(?:season|year)\s*\)?\s*$/i;

function cleanLine(raw) {
  return String(raw)
    .replace(/\*\*|__|`/g, "")            // markdown bold / code ticks
    .replace(/\\([\\\-*_`.:|()])/g, "$1")  // markdown escapes like \- or \.
    .replace(/(?:\s*\\)+\s*$/, "")          // trailing "\" (markdown line break) that ChatGPT adds
    .replace(/^\s*[-*•]\s+/, "")          // bullet
    .trim();
}

function readSlot(text) {
  for (const [key, re] of SLOT_PATTERNS) {
    const m = re.exec(text);
    if (m) return { key, length: m[0].length };
  }
  return null;
}

function parseEntry(text) {
  const colon = text.indexOf(":");
  if (colon === -1) return { error: 'Missing ":" between the team and the sponsor type' };

  const teamText = text.slice(0, colon).replace(/\s+/g, " ").trim();
  if (!teamText) return { error: "Missing team name" };

  const rest = text.slice(colon + 1).trim();
  const slot = readSlot(rest);
  if (!slot) return { error: "Missing sponsor type after the team name (main, kit, sleeve or training)" };

  const tail = rest.slice(slot.length).replace(/^[\s\-–—:|]+/, "").replace(PER_SEASON_RE, "").trim();
  const m = END_AMOUNT_RE.exec(tail);
  if (!m) return { error: "Could not find the per-season amount at the end of the line" };

  let amount = Number(m[1].replace(/[,\s]/g, "") + (m[2] || ""));
  const suffix = m[3] ? m[3].toLowerCase() : null;
  if (suffix) amount *= SUFFIX[suffix];
  amount = Math.round(amount);

  if (!Number.isFinite(amount) || amount <= 0) return { error: "Amount must be more than zero" };
  if (!suffix && amount < MIN_AMOUNT) {
    return { error: `Amount ${formatEuro(amount)} looks too small. Write the full amount (e.g. €40,000,000) or use M (€40M)` };
  }
  if (amount > MAX_AMOUNT) return { error: `Amount ${formatEuro(amount)} is above ${formatEuro(MAX_AMOUNT)}, please check it` };

  const name = tail.slice(0, m.index).replace(/[\s\-–—:|]+$/, "").replace(/\s+/g, " ").trim();
  if (!name) return { error: "Missing sponsor name (the text between the sponsor type and the amount)" };

  return { teamText, slot: slot.key, name, amount };
}

/**
 * @param {string} text         the pasted text
 * @param {{ knownTeams?: string[] }} [opts]  teams of the active season; when given, names are validated and corrected
 * @returns {{ entries: {lineNo:number, team:string, slot:string, name:string, amount:number}[],
 *             teams: {team:string, deals:Record<string,{name:string, amount:number}>, missing:string[], total:number}[],
 *             untouchedTeams: string[],
 *             errors: {lineNo:number, line:string, reason:string}[],
 *             warnings: {lineNo:(number|null), line:string, reason:string}[],
 *             count:number, dealCount:number, total:number }}
 *   count = teams that will be saved, dealCount = deals across them, total = sum of every deal.
 *   When a team has the same sponsor type twice, the last line wins.
 */
export function parseSponsorText(text, { knownTeams } = {}) {
  const entries = [];
  const errors = [];
  const warnings = [];
  const byTeam = new Map(); // lower-cased team -> { team, firstLine, deals }

  String(text || "").split(/\r?\n/).forEach((rawLine, i) => {
    const lineNo = i + 1;
    const line = cleanLine(rawLine);
    if (!line || /^[-=_#]{3,}$/.test(line)) return; // blank lines and separators

    for (const piece of line.split(NEW_ENTRY_SPLIT)) {
      const chunk = piece.trim();
      if (!chunk) continue;

      const parsed = parseEntry(chunk);
      if (parsed.error) { errors.push({ lineNo, line: chunk, reason: parsed.error }); continue; }

      let team = parsed.teamText;
      if (knownTeams && knownTeams.length) {
        const res = resolveTeam(team, knownTeams);
        if (!res.team) { errors.push({ lineNo, line: chunk, reason: res.reason }); continue; }
        team = res.team;
      }

      const key = team.toLowerCase();
      let t = byTeam.get(key);
      if (!t) { t = { team, firstLine: lineNo, deals: {} }; byTeam.set(key, t); }

      if (t.deals[parsed.slot]) {
        const label = SPONSOR_SLOTS.find((s) => s.key === parsed.slot).label.toLowerCase();
        warnings.push({ lineNo, line: chunk, reason: `${team} has more than one ${label} line. The last one is used.` });
      }
      t.deals[parsed.slot] = { name: parsed.name, amount: parsed.amount };

      entries.push({ lineNo, team, slot: parsed.slot, name: parsed.name, amount: parsed.amount });
    }
  });

  const teams = [...byTeam.values()].map((t) => {
    const missing = SPONSOR_SLOTS.filter((s) => !t.deals[s.key]).map((s) => s.label);
    if (missing.length) {
      warnings.push({
        lineNo: t.firstLine,
        line: "",
        reason: `${t.team} has no ${missing.join(" or ").toLowerCase()} line. ${missing.length === 1 ? "That slot" : "Those slots"} will be empty after saving.`,
      });
    }
    const total = Object.values(t.deals).reduce((s, d) => s + d.amount, 0);
    return { team: t.team, deals: t.deals, missing, total };
  });

  const untouchedTeams = knownTeams ? knownTeams.filter((k) => !byTeam.has(String(k).toLowerCase())) : [];

  return {
    entries,
    teams,
    untouchedTeams,
    errors,
    warnings,
    count: teams.length,
    dealCount: teams.reduce((s, t) => s + Object.keys(t.deals).length, 0),
    total: teams.reduce((s, t) => s + t.total, 0),
  };
}

/** What gets stored under career_team_management/<team>/sponsors (replaces the old node entirely). */
export function buildSponsorRecord(deals) {
  const record = {};
  for (const s of SPONSOR_SLOTS) {
    if (deals[s.key]) record[s.key] = { name: deals[s.key].name, amount: deals[s.key].amount };
  }
  record.updatedAt = Date.now();
  return record;
}

/** Turns a stored sponsors node into an ordered list: [{ key, label, name, amount }]. Empty slots are skipped. */
export function listSponsors(record) {
  if (!record) return [];
  return SPONSOR_SLOTS
    .filter((s) => record[s.key] && record[s.key].name)
    .map((s) => ({ key: s.key, label: s.label, name: record[s.key].name, amount: Number(record[s.key].amount) || 0 }));
}
