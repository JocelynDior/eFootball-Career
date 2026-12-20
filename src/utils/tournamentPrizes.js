// Admin "Broadcasting Revenue" tools: the tournaments shown on the admin page,
// the prize rules, and the ChatGPT prompt that is appended to the Tournament Summary.
//
// ADMIN_SLOTS mirrors SLOTS in components/LeagueGrid.jsx (same icons, same 3 modes:
// 0 = leagues, 1 = cups, 2 = super cups). It is copied rather than imported so the
// league grid stays untouched; if a slot changes there, change it here too.
import { SUPER_CUPS } from "./superCupConfig";
import { normStage } from "./uefaStage";

export const ADMIN_MODE_LABELS = ["LEAGUES", "CUPS", "SUPER CUPS"];

// leagueKey = the `const LEAGUE` key each tournament page uses in Firebase paths.
// kind      = which prize rule applies (see PRIZE_RULES below).
const t = (id, name, leagueKey, kind, img, path) => ({ id, name, leagueKey, kind, img, path });

const superCup = (key) => {
  const sc = SUPER_CUPS[key];
  return t(key, sc.name, sc.league, "superCup", sc.gridIcon, sc.path);
};

const UEFA_SUPER_CUP = t(
  "sc", "UEFA Super Cup", "sc", "superCup",
  "/images/leagues/2c4467ee-57b6-4438-86cd-372a9928ab63.jpg", "/super-cup"
);

// Slots flagged `hidden` stay defined here but are not shown on the admin pages.
const ALL_ADMIN_SLOTS = [
  {
    front: t("premier", "Premier League", "premier", "domesticLeague", "/images/leagues/Chat-GPT-Image-Aug-16-2026-01-49-28-AM.png", "/premier-league"),
    back: t("facup", "FA Cup", "facup", "domesticCup", "/images/leagues/62902133-af8f-469e-a866-bbc254222694.png", "/fa-cup"),
    superCup: superCup("communityshield"),
  },
  {
    front: t("laliga", "La Liga", "laliga", "domesticLeague", "/images/leagues/Chat-GPT-Image-Aug-16-2026-01-57-59-AM.png", "/la-liga"),
    back: t("copadelrey", "Copa del Rey", "copadelrey", "domesticCup", "/images/leagues/b9e2de24-7373-436f-bba6-cb097088a374.png", "/copa-del-rey"),
    superCup: superCup("supercopa"),
  },
  {
    front: t("seriea", "Serie A", "seriea", "domesticLeague", "/images/leagues/69132ef8-dee8-4910-baa6-21d60a54db45 (1).png", "/serie-a"),
    back: t("coppaitalia", "Coppa Italia", "coppaitalia", "domesticCup", "/images/leagues/6e746ba3-b3ca-4b77-bf8c-91107b7bb520.png", "/coppa-italia"),
    superCup: superCup("supercoppa"),
  },
  {
    front: t("fifa", "FIFA League", "fifa", "domesticLeague", "/images/leagues/fifa-league.png", "/fifa-league"),
    back: t("fifacup", "FIFA Cup", "fifacup", "domesticCup", "/images/leagues/fifa-cup.png", "/fifa-cup"),
    superCup: superCup("fifasupercup"),
  },
  {
    hidden: true,
    front: t("bundesliga", "Bundesliga", "bundesliga", "domesticLeague", "/images/leagues/Chat-GPT-Image-Aug-17-2026-01-09-40-AM-1.png", "/bundesliga"),
    back: t("dfbpokal", "DFB Pokal", "dfbpokal", "domesticCup", "/images/leagues/78ca6619-65fb-4d26-80c8-0e0a989571f0.png", "/dfb-pokal"),
    superCup: superCup("dflsupercup"),
  },
  {
    hidden: true,
    front: t("ligue1", "Ligue 1", "ligue1", "domesticLeague", "/images/leagues/Chat-GPT-Image-Aug-17-2026-01-05-16-AM.png", "/ligue-1"),
    back: t("coupedefrance", "Coupe de France", "coupesdefrance", "domesticCup", "/images/leagues/b49e5dc4-5041-4c43-99a6-fe3b413db5b7.png", "/coupe-de-france"),
    superCup: superCup("tropheedeschampions"),
  },
  {
    front: t("ucl", "Champions League", "champions", "ucl", "/images/leagues/Chat-GPT-Image-Aug-16-2026-01-59-24-AM.png", "/champions-league"),
    back: null,
    superCup: null,
  },
  {
    front: t("uel", "Europa League", "europa", "uel", "/images/leagues/Gemini-Generated-Image-2gc5l72gc5l72gc5.jpg", "/europa-league"),
    back: null,
    superCup: null,
  },
  {
    front: t("cwc", "Club World Cup", "clubworldcup", "cwc", "/images/leagues/5ef5dd0d-4bf3-4e2d-a696-5627906c6977.jpg", "/club-world-cup"),
    back: null,
    superCup: null,
  },
  {
    front: t("uecl", "Conference League", "conference", "uecl", "/images/leagues/conference-league.png", "/conference-league"),
    back: UEFA_SUPER_CUP,
    superCup: UEFA_SUPER_CUP,
  },
];

export const ADMIN_SLOTS = ALL_ADMIN_SLOTS.filter(s => !s.hidden);

// Same fallback rule as the league grid: a slot with no content for a mode shows its front.
export function contentForMode(slot, mode) {
  if (mode === 1 && slot.back) return slot.back;
  if (mode === 2 && slot.superCup) return slot.superCup;
  return slot.front;
}

// ── Prize rules (game money, euros) ───────────────────────────────────────────
// winner  = Champions money, koStage = Qualification money per knockout stage reached.
// Europa League = half of the Champions League, Conference League = a third (rounded),
// Club World Cup = same as Europa League. Domestic cups = half of the domestic league.
// Super cups (domestic and UEFA) pay nothing.
export const PRIZE_RULES = {
  ucl:  { winner: 80_000_000, koStage: 10_000_000, koStages: ["Quarter Final", "Semi Final", "Final"] }, // Play-off pays nothing
  uel:  { winner: 40_000_000, koStage: 5_000_000 },
  uecl: { winner: 26_700_000, koStage: 3_300_000 },
  cwc:  { winner: 40_000_000, koStage: 5_000_000 },
  domesticLeague: { first: 60_000_000, second: 30_000_000, third: 20_000_000 },
  domesticCup:    { winner: 30_000_000, runnerUp: 15_000_000 },
  superCup: null,
};

export function hasPrizeMoney(kind) {
  return !!PRIZE_RULES[kind];
}

// ── UEFA knockout analysis (Champions / Europa / Conference) ──────────────────
// The winner is the winner of the match whose stage is "Final", NOT the league phase leader.
// A team reaching a stage counts ONCE for it: "Quarter Final 1st Leg" and "Quarter Final 2nd Leg"
// are the same stage. Calculated here so nobody (ChatGPT included) has to guess it.
export const UEFA_KINDS = new Set(["ucl", "uel", "uecl"]);
export const KNOCKOUT_ORDER = ["Play-off", "Round of 32", "Round of 16", "Quarter Final", "Semi Final", "Final"];

// "Quarter Final 1st Leg" / "Quarter-Final – 2nd Leg" -> "Quarter Final". Unknown labels -> null.
export function canonicalStage(stage) {
  const n = normStage(stage).replace(/(1st|2nd|first|second)leg\d?/g, "").replace(/leg\d?$/, "");
  if (!n) return null;
  if (n.includes("playoff")) return "Play-off";
  if (n.includes("roundof32")) return "Round of 32";
  if (n.includes("roundof16")) return "Round of 16";
  if (n.includes("quarterfinal")) return "Quarter Final";
  if (n.includes("semifinal")) return "Semi Final";
  if (n === "final") return "Final";
  return null;
}

/**
 * @param {Array} results approved results of the tournament, in the order they were played
 * @returns {{ stages: {stage:string, teams:string[]}[], unknown: string[],
 *             final: { played:boolean, home?:string, away?:string, homeScore?:number, awayScore?:number,
 *                      winner:string|null, reason:string } }}
 */
export function analyzeKnockout(results) {
  const byStage = new Map(); // canonical stage -> Set of teams
  const unknown = new Set();
  let finalMatch = null;

  for (const r of results || []) {
    const raw = typeof r?.stage === "string" ? r.stage.trim() : "";
    if (!raw) continue; // league phase match
    const st = canonicalStage(raw);
    if (!st) { unknown.add(raw); continue; }
    if (!byStage.has(st)) byStage.set(st, new Set());
    byStage.get(st).add(r.homeTeam);
    byStage.get(st).add(r.awayTeam);
    if (st === "Final") finalMatch = r; // the last approved Final result is the one that counts
  }

  const stages = KNOCKOUT_ORDER.filter((st) => byStage.has(st)).map((st) => ({ stage: st, teams: [...byStage.get(st)] }));

  let final = { played: false, winner: null, reason: "The Final has not been played yet." };
  if (finalMatch) {
    const hs = Number(finalMatch.homeScore), as = Number(finalMatch.awayScore);
    const base = { played: true, home: finalMatch.homeTeam, away: finalMatch.awayTeam, homeScore: hs, awayScore: as };
    if (finalMatch.forfeitType === "no_contest") final = { ...base, winner: null, reason: "The Final was a no contest, so there is no winner from the score." };
    else if (!Number.isFinite(hs) || !Number.isFinite(as)) final = { ...base, winner: null, reason: "The Final score could not be read." };
    else if (hs === as) final = { ...base, winner: null, reason: `The Final ended level (${hs}-${as}) and no penalty result is stored, so the winner cannot be read from the score.` };
    else final = { ...base, winner: hs > as ? finalMatch.homeTeam : finalMatch.awayTeam, reason: "" };
  }
  return { stages, unknown: [...unknown], final };
}

// Stages that pay Qualification money for this tournament kind (UCL: Quarter Final, Semi Final, Final only).
export function paidStages(kind, knockout) {
  const only = PRIZE_RULES[kind]?.koStages;
  const all = (knockout?.stages || []).map((x) => x.stage);
  return only ? all.filter((st) => only.includes(st)) : all;
}

const eur = (n) => "€" + Number(n).toLocaleString("en-US");

function prizeRuleLines(kind) {
  const r = PRIZE_RULES[kind];
  if (!r) return [];
  if (kind === "domesticLeague") {
    return [
      `Champions (1st place): ${eur(r.first)}`,
      `Bonus, 2nd place: ${eur(r.second)}`,
      `Bonus, 3rd place: ${eur(r.third)}`,
      "Every other team: a participation Bonus that you estimate (see below)",
    ];
  }
  if (kind === "domesticCup") {
    return [
      `Champions (cup winner): ${eur(r.winner)}`,
      `Bonus, runner-up: ${eur(r.runnerUp)}`,
      "Every other team: a participation Bonus that you estimate (see below)",
    ];
  }
  const stageRule = r.koStages
    ? `Qualification: ${eur(r.koStage)} once for each of these stages a team reached: ${r.koStages.join(", ")}. No other stage pays Qualification money`
    : `Qualification: ${eur(r.koStage)} once for every knockout stage a team reached (Play-off, Round of 32, Round of 16, Quarter Final, Semi Final, Final: whichever this tournament has)`;
  return [
    `Champions (tournament winner): ${eur(r.winner)}, paid ONLY to the winner of the match whose stage is "Final". The team that finished first in the league phase is NOT the winner`,
    stageRule,
    "A team is paid once per stage: 1st leg and 2nd leg are the same stage, never pay a stage twice",
    "Qualification money is paid on top of the Champions money",
    "Every other team: a participation Bonus that you estimate (see below)",
  ];
}

/**
 * The prompt appended to the end of the Tournament Summary text.
 * @param {{ tournamentName: string, seasonLabel: string, kind: string }} opts
 */
export function buildTournamentPrompt({ tournamentName, seasonLabel, kind }) {
  const title = `${tournamentName} ${seasonLabel}`.trim();
  const bar = "========================================";

  if (!hasPrizeMoney(kind)) {
    return [
      bar,
      "PROMPT FOR CHATGPT",
      bar,
      `The results above are from ${title}.`,
      "This tournament is a super cup and pays NO money.",
      "Reply with exactly: NO PAYMENTS",
    ].join("\n");
  }

  const rules = prizeRuleLines(kind).map((l) => `- ${l}`).join("\n");
  const uefa = UEFA_KINDS.has(kind);
  const qualExample = uefa
    ? `${title} Quarter Final Qualification`
    : `${title} Qualification`;
  const uefaReading = uefa
    ? [
        "How to read the results above (very important):",
        "- The league phase table is only a ranking. Finishing first in it does NOT make a team the winner and earns no Champions money.",
        "- Champions money goes to the team named on the CHAMPION line above, and to nobody else. If that line says there is no champion, write no Champions line.",
        "- Qualification money: use the KNOCKOUT STAGES REACHED lines above. One line per team per paid stage, never two lines for the same team and stage.",
        "",
      ]
    : [];

  return [
    bar,
    "PROMPT FOR CHATGPT",
    bar,
    `You are the finance officer of an eFootball career mode. The results above are every match of ${title}. Work out how much broadcasting and prize money each team earned from this tournament.`,
    "",
    "Money categories: Qualification, Bonus and Champions.",
    "",
    "Prize rules (amounts are in euros and are fixed, do not change them):",
    rules,
    "",
    "Participation money:",
    "- Use real-life estimates of this tournament's broadcasting and participation money per team as a guide.",
    "- Scale it so a participation payment is always well below the lowest prize amount above.",
    "- Teams that performed better (more wins, further stages, higher finish) get more than teams that performed worse.",
    "",
    "Only use the results above. Do not invent teams or matches. Use the team names exactly as they are written in the results.",
    "",
    ...uefaReading,
    "Output rules (very important):",
    "- One payment per line, in exactly this format:",
    `  Team Name : €50,000,000 - ${tournamentName} ${seasonLabel} Champions`,
    "- The text after the dash is the source. End it with the category: Qualification, Bonus or Champions.",
    `  Examples: "${qualExample}", "${title} Bonus", "${title} Champions"`,
    "- Write the full amount with commas, never abbreviations like 50M.",
    "- A team can have several lines, for example one Qualification line per stage reached and one Champions line.",
    "- No headings, no bullets, no numbering, no table, no code block, no explanations. Only the payment lines.",
  ].join("\n");
}
