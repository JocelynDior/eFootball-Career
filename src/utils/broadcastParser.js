// Parses the text pasted into the Broadcasting Revenue popup.
//
// Expected line (one payment per line):
//   Bayern Munich : €50,000,000 - Champions League Season 1
//
// Forgiving about: a missing "€", stray spaces in the amount ("€60, 000,000"),
// M / K / B suffixes ("€50M"), en/em dashes, bullets, markdown bold, and several
// payments pasted on one line separated by commas.
// Strict about: unknown teams, a missing source, amounts that look wrong (such as a
// bare "€40"), so a bad line is flagged in the preview instead of paying the wrong sum.

const MAX_AMOUNT = 1_000_000_000; // anything above €1B is almost certainly a typo
const MIN_AMOUNT = 1_000;         // a bare "€40" is ambiguous, ask the admin to fix it

const SUFFIX = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

// "60, 000,000" or "50000000", then an optional decimal, then an optional suffix
const AMOUNT_RE = /^€?\s*(\d{1,3}(?:,\s*\d{3})+|\d+)(\.\d+)?\s*(billion|million|thousand|bn|mn|b|m|k)?(?![A-Za-z])/i;

// A comma that starts a NEW payment: followed by "Name : €". Commas inside amounts never match.
const NEW_ENTRY_SPLIT = /,\s*(?=[^,:€\n]+?\s*:\s*€)/;

export function formatEuro(n) {
  return "€" + Number(n).toLocaleString("en-US");
}

function normalizeName(s) {
  return String(s || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Match a typed team name to a real team: exact (ignoring case/accents), else a single partial match. */
export function resolveTeam(typed, knownTeams) {
  const n = normalizeName(typed);
  if (!n) return { team: null, reason: "Missing team name" };

  const exact = knownTeams.filter((k) => normalizeName(k) === n);
  if (exact.length === 1) return { team: exact[0] };

  const partial = knownTeams.filter((k) => {
    const kn = normalizeName(k);
    return kn.includes(n) || n.includes(kn);
  });
  if (partial.length === 1) return { team: partial[0] };
  if (partial.length > 1) return { team: null, reason: `"${typed}" matches several teams: ${partial.join(", ")}` };

  return { team: null, reason: `"${typed}" is not a team in this tournament's active season` };
}

function cleanLine(raw) {
  return String(raw)
    .replace(/\*\*|__|`/g, "")            // markdown bold / code ticks
    .replace(/^\s*[-*•]\s+/, "")          // bullet
    .trim();
}

function parseEntry(text) {
  const colon = text.indexOf(":");
  if (colon === -1) return { error: 'Missing ":" between the team and the amount' };

  const teamText = text.slice(0, colon).replace(/\s+/g, " ").trim();
  if (!teamText) return { error: "Missing team name" };

  const rest = text.slice(colon + 1).trim();
  const m = AMOUNT_RE.exec(rest);
  if (!m) return { error: "Could not find an amount after the team name" };

  let amount = Number(m[1].replace(/[,\s]/g, "") + (m[2] || ""));
  const suffix = m[3] ? m[3].toLowerCase() : null;
  if (suffix) amount *= SUFFIX[suffix];
  amount = Math.round(amount);

  if (!Number.isFinite(amount) || amount <= 0) return { error: "Amount must be more than zero" };
  if (!suffix && amount < MIN_AMOUNT) {
    return { error: `Amount ${formatEuro(amount)} looks too small. Write the full amount (e.g. €40,000,000) or use M (€40M)` };
  }
  if (amount > MAX_AMOUNT) return { error: `Amount ${formatEuro(amount)} is above ${formatEuro(MAX_AMOUNT)}, please check it` };

  const source = rest.slice(m[0].length).replace(/^[\s\-–—:|]+/, "").replace(/\s+/g, " ").trim();
  if (!source) return { error: "Missing source (the text after the dash, e.g. Champions League Season 1)" };

  return { teamText, amount, source };
}

/**
 * @param {string} text         the pasted text
 * @param {{ knownTeams?: string[] }} [opts]  teams of the active season; when given, names are validated and corrected
 * @returns {{ entries: {lineNo:number, team:string, amount:number, source:string}[],
 *             errors: {lineNo:number, line:string, reason:string}[],
 *             warnings: {lineNo:number, line:string, reason:string}[],
 *             count:number, total:number }}
 */
export function parseBroadcastText(text, { knownTeams } = {}) {
  const entries = [];
  const errors = [];
  const warnings = [];
  const seen = new Set();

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

      const key = `${normalizeName(team)}|${parsed.amount}|${normalizeName(parsed.source)}`;
      if (seen.has(key)) {
        warnings.push({ lineNo, line: chunk, reason: "Same team, amount and source appears more than once (possible double paste)" });
      }
      seen.add(key);

      entries.push({ lineNo, team, amount: parsed.amount, source: parsed.source });
    }
  });

  return { entries, errors, warnings, count: entries.length, total: entries.reduce((s, e) => s + e.amount, 0) };
}
