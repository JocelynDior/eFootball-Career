// ─────────────────────────────────────────────────────────────────────────
// Auto Sign Contracts: the pure helpers (no database, no React).
//
//   getUnsignedPlayers  who goes in the prompt (players without a contract)
//   buildPrompt         the text you give ChatGPT
//   parseAmount         "12M", "€12,000,000", "12.000.000", "12 000 000" -> 12000000
//   parsePaste          reads whatever ChatGPT sent back into rows
//   matchRows           matches rows to your players (accents + case ignored)
//   assignSquadNumbers  lowest free squad number, Rotation role for the rest
//   buildSigningEntries the rows that are ready, in the shape signContractsBulk wants
//
// A row it cannot read confidently is flagged and never guessed.
// ─────────────────────────────────────────────────────────────────────────

export const MIN_AMOUNT = 1000; // anything below this is treated as a typo, not a wage or value
export const DEFAULT_SQUAD_ROLE = "rotation";
const VALID_ROLES = ["captain", "viceCaptain", "keyPlayer", "starter", "rotation"];
const SECTION_ORDER = { starting: 0, bench: 1, reserve: 2 };

/* ─── Who goes in the prompt ──────────────────────────────────────────── */
// Players with no contract yet, in squad order (Starting XI, Bench, Reserves).
// Players who already signed (or whose contract ended) are left out, and so are
// players currently loaned out.
export function getUnsignedPlayers(players, now = Date.now()) {
  return (players || [])
    .filter((p) => p && String(p.name || "").trim() && !p.contract?.signedAt && p.loanStatus !== "out")
    .sort((a, b) => {
      const s = (SECTION_ORDER[a.role] ?? 9) - (SECTION_ORDER[b.role] ?? 9);
      return s !== 0 ? s : (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0);
    });
}

/* ─── The prompt ──────────────────────────────────────────────────────── */
export function buildPrompt(unsignedPlayers) {
  const names = (unsignedPlayers || []).map((p) => String(p.name).trim()).filter(Boolean).join(", ");
  return [
    `This is my team: ${names}.`,
    "",
    "For each player, give me their current estimated wage per season (annual wage in euros) and their current transfer value in euros, and their real-life release clause in euros.",
    "Reply with ONE code block only and nothing else (so I can use the Copy button), one player per line, in exactly this format:",
    "Player Name | Wage Per Season | Transfer Value | Release Clause",
    "For the release clause, use the real reported figure. Write 0 if the player has no release clause or you do not know of one. Never invent a release clause.",
    "Use the exact names I gave you. Write every number in full digits only (for example 12000000, not 12M or €12,000,000), with no commas, symbols or letters in the numbers. Include every player, never skip one, and give your best estimate of wage and value if unsure.",
  ].join("\n");
}

/* ─── Names ───────────────────────────────────────────────────────────── */
const FOLD = { "ø": "o", "æ": "ae", "œ": "oe", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "ß": "ss", "ı": "i" };

// "Vinícius Júnior" and "vinicius junior" give the same result.
export function normalizeName(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[øæœłđðþßı]/g, (c) => FOLD[c])
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[-–—_]/g, " ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ").trim()
    .replace(/\bjr\b/g, "junior");
}

const surnameOf = (normalized) => normalized.split(" ").filter(Boolean).pop() || "";

/* ─── Amounts ─────────────────────────────────────────────────────────── */
// Returns a whole number of euros, or null when it cannot be read with confidence.
export function parseAmount(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).toLowerCase().replace(/[*_`~]/g, "").replace(/[€$£]/g, "");
  s = s.replace(/(?:per|a|\/)\s*(?:year|yr|season|annum)\b.*$/, "").replace(/\b(?:euros?|eur)\b/g, "").trim();

  const m = s.match(/^(\d[\d.,\s\u00a0\u202f'’]*?)\s*(k|thousand|mn|mio|million|m)?$/);
  if (!m) return null;
  const digits = m[1].replace(/[\s\u00a0\u202f'’]/g, "");
  const suffix = m[2] || "";
  if (!/^[\d.,]+$/.test(digits) || /[.,]$/.test(digits)) return null;

  const hasDot = digits.includes(".");
  const hasComma = digits.includes(",");
  let num;
  if (hasDot && hasComma) {
    // The separator that comes last is the decimal point, the other one groups thousands.
    const dec = digits.lastIndexOf(".") > digits.lastIndexOf(",") ? "." : ",";
    const grp = dec === "." ? "," : ".";
    const pieces = digits.split(dec);
    if (pieces.length !== 2) return null;
    const grouped = new RegExp(`^\\d{1,3}(?:\\${grp}\\d{3})+$`);
    if (!grouped.test(pieces[0]) || !/^\d+$/.test(pieces[1])) return null;
    num = parseFloat(pieces[0].split(grp).join("") + "." + pieces[1]);
  } else if (hasDot || hasComma) {
    const sep = hasDot ? "." : ",";
    const parts = digits.split(sep);
    if (parts.length > 2) {
      if (!/^\d{1,3}$/.test(parts[0]) || !parts.slice(1).every((x) => /^\d{3}$/.test(x))) return null;
      num = parseInt(parts.join(""), 10);
    } else {
      const [a, b] = parts;
      if (!a || !b) return null;
      if (!suffix && b.length === 3 && a.length <= 3) num = parseInt(a + b, 10); // 12.500 / 12,500 = thousands
      else num = parseFloat(a + "." + b);                                         // 1.5M = decimal
    }
  } else {
    num = parseInt(digits, 10);
  }
  const mult = suffix === "k" || suffix === "thousand" ? 1e3 : suffix ? 1e6 : 1;
  const out = Math.round(num * mult);
  return Number.isFinite(out) && out > 0 ? out : null;
}

// Wage and value must be readable numbers, not tiny typos.
export function amountProblem(label, n) {
  if (!Number.isFinite(Number(n)) || Number(n) <= 0) return `Could not read the ${label}.`;
  if (Number(n) < MIN_AMOUNT) return `The ${label} looks too small, please check it.`;
  return "";
}

/* ─── Reading the paste ───────────────────────────────────────────────── */
const AMT = "€?\\s*\\d[\\d.,]*\\s*(?:k|m|mn|mio|million|thousand)?";
const NO_DELIMITER_LINE = new RegExp(`^(.+?)\\s*[-–—:,]?\\s+(${AMT})\\s*[,;\\s\\-–—/]+\\s*(${AMT})\\s*$`, "i");

// Returns the cells of a line, or null when the line has no delimiter and no readable ending.
function splitLine(line) {
  if (line.includes("|")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells[0] === "") cells.shift();
    if (cells.length && cells[cells.length - 1] === "") cells.pop();
    return { cells, delimited: true };
  }
  if (line.includes("\t")) return { cells: line.split("\t").map((c) => c.trim()).filter(Boolean), delimited: true };
  if (line.includes(";")) return { cells: line.split(";").map((c) => c.trim()), delimited: true };
  const m = line.match(NO_DELIMITER_LINE);
  return m ? { cells: [m[1].trim(), m[2].trim(), m[3].trim()], delimited: false } : null;
}

// ChatGPT-style text in, rows out: { index, raw, name, wage, value, error }.
// Handles code fences, markdown tables, pipes, tabs, bullets, bold, €, "12M", "12k".
export function parsePaste(text) {
  const rows = [];
  String(text ?? "").split(/\r?\n/).forEach((rawLine) => {
    let line = rawLine.trim().replace(/^(?:[-•*]|\d{1,3}[.)])\s+/, "").replace(/[`*]/g, "").trim();
    if (!line) return;
    if (/^[\s|:\-–—+=_]+$/.test(line)) return; // table separator row
    if (!/\d/.test(line)) return;              // header or sentence, no numbers in it

    const split = splitLine(line);
    if (!split) return;                        // a sentence with digits in it, not a player row
    const { cells } = split;
    const row = { index: rows.length, raw: rawLine.trim(), name: cells[0] || "", wage: null, value: null, releaseClause: null, error: "" };
    if (cells.length !== 3 && cells.length !== 4) {
      row.error = "Expected 4 columns: name, wage, value, release clause.";
    } else {
      row.wage = parseAmount(cells[1]);
      row.value = parseAmount(cells[2]);
      const clause = String(cells[3] || "").trim();
      if (clause && !/^(0|-|—|none|n\/a)$/i.test(clause)) {
        row.releaseClause = parseAmount(clause);
        if (row.releaseClause === null) row.error = "Could not read the release clause.";
      }
      row.error = row.error || amountProblem("wage", row.wage) || amountProblem("value", row.value);
    }
    if (!row.name) row.error = row.error || "No player name.";
    rows.push(row);
  });
  return rows;
}

/* ─── Matching rows to players ────────────────────────────────────────── */
// One preview entry per unsigned player (squad order), then one per pasted row that
// matched nobody. status: "ready" | "missing" | "unreadable" | "not_found" | "duplicate"
export function matchRows(unsignedPlayers, rows) {
  const players = unsignedPlayers || [];
  const pNorm = players.map((p) => normalizeName(p.name));
  const rNorm = rows.map((r) => normalizeName(r.name));
  const playerRow = new Map();            // player index -> row index
  const rowPlayer = new Array(rows.length).fill(-1);
  const duplicate = new Array(rows.length).fill(false);

  // Pass 1: the whole name, accents and case ignored.
  rows.forEach((r, ri) => {
    if (!rNorm[ri]) return;
    const free = pNorm.findIndex((n, pi) => n === rNorm[ri] && !playerRow.has(pi));
    if (free >= 0) { playerRow.set(free, ri); rowPlayer[ri] = free; return; }
    if (pNorm.includes(rNorm[ri])) duplicate[ri] = true; // that player already has a row
  });

  // Pass 2: surname, only when it points at exactly one player and one row.
  rows.forEach((r, ri) => {
    if (rowPlayer[ri] >= 0 || duplicate[ri] || !rNorm[ri]) return;
    const sn = surnameOf(rNorm[ri]);
    if (!sn) return;
    const freePlayers = pNorm.map((n, pi) => (!playerRow.has(pi) && surnameOf(n) === sn ? pi : -1)).filter((x) => x >= 0);
    const sameRows = rows.filter((_, rj) => rowPlayer[rj] < 0 && !duplicate[rj] && surnameOf(rNorm[rj]) === sn);
    if (freePlayers.length === 1 && sameRows.length === 1) { playerRow.set(freePlayers[0], ri); rowPlayer[ri] = freePlayers[0]; }
  });

  const preview = players.map((p, pi) => {
    const base = { key: p.id, playerId: p.id, name: p.name, pastedName: "", wage: null, value: null, squadNumber: null, squadRole: p.squadRole || DEFAULT_SQUAD_ROLE };
    const ri = playerRow.get(pi);
    if (ri === undefined) return { ...base, status: "missing", message: "No numbers for this player in the pasted text." };
    const r = rows[ri];
    return { ...base, pastedName: r.name, wage: r.wage, value: r.value, releaseClause: r.releaseClause, status: r.error ? "unreadable" : "ready", message: r.error };
  });
  rows.forEach((r, ri) => {
    if (rowPlayer[ri] >= 0) return;
    const common = { key: `row_${ri}`, playerId: null, name: r.name, pastedName: r.name, wage: r.wage, value: r.value, squadNumber: null, squadRole: DEFAULT_SQUAD_ROLE };
    preview.push(duplicate[ri]
      ? { ...common, status: "duplicate", message: "This player appears more than once. The first row is used." }
      : { ...common, status: "not_found", message: "No unsigned player with this name in your squad." });
  });
  return preview;
}

// Re-checks one row after the user edits its wage or value (numbers, already parsed).
export function refreshRow(row, edits = {}) {
  const r = { ...row, ...edits };
  if (!r.playerId) return r;
  const problem = amountProblem("wage", r.wage) || amountProblem("value", r.value);
  return { ...r, status: problem ? "unreadable" : "ready", message: problem };
}

/* ─── Squad numbers and roles ─────────────────────────────────────────── */
// A player who already has a valid, free number keeps it. Everyone else gets the lowest
// free number from 1 to 99. Numbers of players who left (expired contract) count as free.
// An existing squad role is kept, otherwise Rotation.
export function assignSquadNumbers(allPlayers, preview, now = Date.now()) {
  const readyIds = new Set(preview.filter((r) => r.status === "ready").map((r) => r.playerId));
  const used = new Set(
    (allPlayers || [])
      .filter((p) => p && !readyIds.has(p.id) && !(p.contract?.signedAt && now >= Number(p.contract.expiresAt)))
      .map((p) => Number(p.squadNumber))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 99)
  );
  const byId = new Map((allPlayers || []).map((p) => [p.id, p]));
  const assigned = new Map();
  // First pass: keep numbers players already have.
  preview.forEach((r) => {
    if (r.status !== "ready") return;
    const n = Number(byId.get(r.playerId)?.squadNumber);
    if (Number.isInteger(n) && n >= 1 && n <= 99 && !used.has(n)) { used.add(n); assigned.set(r.playerId, n); }
  });
  // Second pass: lowest free number for the rest.
  preview.forEach((r) => {
    if (r.status !== "ready" || assigned.has(r.playerId)) return;
    for (let n = 1; n <= 99; n++) if (!used.has(n)) { used.add(n); assigned.set(r.playerId, n); break; }
  });
  return preview.map((r) => {
    if (r.status !== "ready") return r;
    const role = byId.get(r.playerId)?.squadRole;
    const squadRole = VALID_ROLES.includes(role) ? role : DEFAULT_SQUAD_ROLE;
    return assigned.has(r.playerId)
      ? { ...r, squadNumber: assigned.get(r.playerId), squadRole }
      : { ...r, status: "unreadable", message: "No free squad number (1 to 99).", squadRole };
  });
}

/* ─── Handing over to signing ─────────────────────────────────────────── */
export function buildSigningEntries(preview) {
  return preview
    .filter((r) => r.status === "ready" && r.playerId)
    .map((r) => ({ playerId: r.playerId, name: r.name, wagePerSeason: Number(r.wage), value: Number(r.value), releaseClause: Number(r.releaseClause) || null, squadNumber: Number(r.squadNumber), squadRole: r.squadRole || DEFAULT_SQUAD_ROLE }));
}

export function previewTotals(preview) {
  const ready = preview.filter((r) => r.status === "ready");
  return {
    count: ready.length,
    wages: ready.reduce((s, r) => s + (Number(r.wage) || 0), 0),
    value: ready.reduce((s, r) => s + (Number(r.value) || 0), 0),
  };
}

// Convenience for the screen: paste text in, finished preview out.
export function buildPreview(allPlayers, text, now = Date.now()) {
  const unsigned = getUnsignedPlayers(allPlayers, now);
  return assignSquadNumbers(allPlayers, matchRows(unsigned, parsePaste(text)), now);
}
