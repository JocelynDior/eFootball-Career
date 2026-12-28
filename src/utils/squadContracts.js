// ─────────────────────────────────────────────────────────────────────────
// Squad + contract logic, all in one place.
//
// Player record: career_team_management/{team}/squad/{playerId}
//   role         = the SECTION: "starting" | "bench" | "reserve"
//   squadRole    = "captain" | "viceCaptain" | "keyPlayer" | "starter" | "rotation"
//   squadNumber, wagePerSeason, value = mandatory numbers
//   contract     = { signedAt, expiresAt, renewals, signedBy, wageBilling }  (absent until signed)
//                  wageBilling "daily" = the wage is billed by a daily wage record (below)
//
// Signing a player: pays the signing fee, starts a 90-day contract and creates a
// recurring wage record at career_team_management/{team}/finance/recurring/wage_{playerId}
//   { kind: "playerWage", description: "[Name] Wages", dailyAmount: wage / 90, totalCap, ... }
// which Team Management turns into one "Player Wages" debit per day.
//
// Signing many players at once (Auto Sign Contracts) is signContractsBulk: all or nothing,
// one single write, the wage budget measured AFTER the signing fees come off the balance.
//
// Releasing a signed player (releasePlayer): he leaves the squad, his daily wage record stops (which frees
// wage budget straight away) and he is listed as a FREE AGENT at career_transfers/freeAgents/{playerId}, all in
// ONE write. Free: the signing fee is not refunded, wages already paid stay paid. A player on loan IN is not
// released but sent back to his own club; a player on loan OUT can't be released.
// Signing a free agent (signFreeAgent): free of any fee, only his wage is paid. He joins the squad with the
// contract signed and registered on the spot (daily wage record included).
//
// Everything derived (complete / registered / expired / days left / totals) is
// CALCULATED from those fields and never stored.
// ─────────────────────────────────────────────────────────────────────────
import { db, PATHS } from "../firebase";
import { ref, get, set, update, remove, push, runTransaction } from "firebase/database";
import { checkWageFits, remainingWageBudget } from "./budgets";

/* ─── Constants (shared contract) ─────────────────────────────────────── */
export const SQUAD_MAX = 25;
export const STARTING_COUNT = 11;
export const BENCH_COUNT = 11;
export const RESERVE_MAX = 3;
export const MIN_REGISTERED = 22;
export const CONTRACT_DAYS = 30;               // renewal length (unchanged)
export const SIGNING_CONTRACT_DAYS = 90;       // first contract: 3 months
export const WAGE_DAYS = 90;                   // the season wage is billed over these days
export const RENEWAL_FEE = 0;                  // renewals are free; only the wage changes
export const FIRST_SIGNING_FEE = 500_000;
export const SIGNING_FEE_CATEGORY = "Contract Signing";
export const REMINDER_DAYS = 5;
export const ROLE_LIMITS = { captain: 1, viceCaptain: 1, keyPlayer: 3, starter: 8, rotation: Infinity };

export const SQUAD_ROLES = [
  { id: "captain", label: "Captain" },
  { id: "viceCaptain", label: "Vice Captain" },
  { id: "keyPlayer", label: "Key Player" },
  { id: "starter", label: "Starter" },
  { id: "rotation", label: "Rotation Player" },
];

// Released players wait here until a club signs them (Transfer Market -> Free Agents).
export const FREE_AGENTS_PATH = `${PATHS.transfers}/freeAgents`;

export const INSUFFICIENT_FUNDS_MESSAGE = "Declined Due To Insufficient Funds";
export const INSUFFICIENT_WAGE_BUDGET_MESSAGE = "Insufficient Wage Budget, Sell/Release Some Players";
export const REGISTER_NOTICE =
  "Please note that if a club offers this player a bigger wage, better squad number and better squad role they are likely not to renew the contract with your club.";
export const EXPIRED_MESSAGE = "This player's contract has expired and has left the club as a free agent.";

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function squadRoleLabel(id) {
  return SQUAD_ROLES.find((r) => r.id === id)?.label || "Rotation Player";
}

/* ─── Derived values (exact formulas from the contract) ───────────────── */
export function isComplete(p) {
  if (!p) return false;
  return !!String(p.name || "").trim() && Number(p.squadNumber) > 0 && Number(p.wagePerSeason) > 0 && Number(p.value) > 0;
}

export function isRegistered(p, now = Date.now()) {
  return isComplete(p) && !!p.contract?.signedAt && now < Number(p.contract.expiresAt);
}

export function isExpired(p, now = Date.now()) {
  return !!p?.contract?.signedAt && now >= Number(p.contract.expiresAt);
}

export function daysLeft(p, now = Date.now()) {
  if (!p?.contract?.expiresAt) return 0;
  return Math.ceil((Number(p.contract.expiresAt) - now) / DAY_MS);
}

// "invalid" | "ready" | "registered" | "expired"
export function getStatus(p, now = Date.now()) {
  if (isExpired(p, now)) return "expired";
  if (isRegistered(p, now)) return "registered";
  if (isComplete(p)) return "ready";
  return "invalid";
}

export const STATUS_LABELS = {
  invalid: "Invalid",
  ready: "Ready to Register",
  registered: "Registered",
  expired: "Contract Expired",
};

/* ─── Squad views ─────────────────────────────────────────────────────── */
// Expired players are left out of slots, counts and totals.
export function activePlayers(players, now = Date.now()) {
  return (players || []).filter((p) => p && !isExpired(p, now));
}

export function expiredPlayers(players, now = Date.now()) {
  return (players || []).filter((p) => p && isExpired(p, now));
}

export function squadCounts(players, now = Date.now()) {
  const active = activePlayers(players, now);
  return {
    starting: active.filter((p) => p.role === "starting").length,
    bench: active.filter((p) => p.role === "bench").length,
    reserve: active.filter((p) => p.role === "reserve").length,
    total: active.length,
    registered: active.filter((p) => isRegistered(p, now)).length,
    expired: expiredPlayers(players, now).length,
  };
}

// Total wages per season and total value, from signed, unexpired contracts only.
// A player on loan IN costs the club no wages (his own club pays them), so he is left out of the wage total.
// A player on loan OUT still counts: his club still owes his wages.
export function squadTotals(players, now = Date.now()) {
  const reg = (players || []).filter((p) => isRegistered(p, now));
  return {
    wagesPerSeason: reg.filter((p) => p.loanStatus !== "in").reduce((s, p) => s + (Number(p.wagePerSeason) || 0), 0),
    value: reg.reduce((s, p) => s + (Number(p.value) || 0), 0),
    registeredCount: reg.length,
  };
}

/* ─── Squad-role limits ───────────────────────────────────────────────── */
// Would giving `squadRole` to player `playerId` break a limit? The player being
// edited is excluded from the count so re-saving the same role is fine.
export function checkRoleLimit(players, playerId, squadRole, now = Date.now()) {
  const limit = ROLE_LIMITS[squadRole];
  if (limit === undefined || limit === Infinity) return { ok: true, message: "" };
  const used = activePlayers(players, now).filter((p) => p.id !== playerId && (p.squadRole || "rotation") === squadRole).length;
  if (used >= limit) {
    const names = { captain: "captain", viceCaptain: "vice captain", keyPlayer: "key players", starter: "starters" };
    return { ok: false, message: `Only ${limit} ${names[squadRole]} allowed. Change another player's role first.` };
  }
  return { ok: true, message: "" };
}

// Squad numbers must be unique inside a club, 1 to 99.
export function checkSquadNumber(players, playerId, squadNumber, now = Date.now()) {
  const n = Number(squadNumber);
  if (!Number.isInteger(n) || n < 1 || n > 99) return { ok: false, message: "Squad number must be between 1 and 99." };
  const clash = activePlayers(players, now).find((p) => p.id !== playerId && Number(p.squadNumber) === n);
  if (clash) return { ok: false, message: `Squad number ${n} is already used by ${clash.name || "another player"}.` };
  return { ok: true, message: "" };
}

/* ─── Money ───────────────────────────────────────────────────────────── */
function txPath(team) {
  return `career_team_management/${team}/finance/transactions`;
}

// Balance = income − expense. NOT clamped at 0, it can be negative.
export async function getTeamBalance(team) {
  const snap = await get(ref(db, txPath(team)));
  const data = snap.val();
  if (!data) return 0;
  return Object.values(data).reduce((sum, tx) => {
    const amt = Number(tx?.amount) || 0;
    return tx?.type === "income" ? sum + amt : sum - amt;
  }, 0);
}

// Everything the wage-budget rule needs, read fresh from the database:
// the club's balance and its squad (the database key is each player's identity).
export async function getWageBudgetInfo(team) {
  const [balance, snap] = await Promise.all([getTeamBalance(team), get(ref(db, squadPath(team)))]);
  const players = Object.entries(snap.val() || {}).map(([key, v]) => ({ ...v, id: key }));
  return { balance, players };
}

// Does `wage` fit in the club's remaining wage budget (30% of balance − signed wages)?
// The budget is measured AFTER the signing fee comes off the balance (feeToCharge), because
// the fee lowers the balance and so the wage budget. Returns { ok, message, remaining }.
// Used by signing and by the Register button.
export async function checkWageBudgetFor(team, wage, playerId = null, { feeToCharge = FIRST_SIGNING_FEE } = {}) {
  const { balance, players } = await getWageBudgetInfo(team);
  const fit = checkWageFits(balance - feeToCharge, players, wage, { excludePlayerId: playerId });
  if (fit.ok) return fit;
  // "outstanding" = how much more wage budget the club would need for this wage to fit.
  return { ...fit, kind: "wage", needed: Number(wage) || 0, outstanding: Math.max(0, Math.ceil((Number(wage) || 0) - fit.remaining)) };
}

// Builds a transaction in the existing shape.
export function buildExpenseTx({ category, source, amount, sentBy, extra = {} }) {
  const now = new Date();
  return {
    type: "expense",
    category,
    source,
    amount,
    month: MONTHS[now.getMonth()],
    monthIndex: now.getMonth(),
    year: now.getFullYear(),
    createdAt: now.getTime(),
    sentBy,
    ...extra,
  };
}

// Charge a club.
//  • Manual charges (signing, renewing) are DECLINED if the balance can't cover them.
//  • Automated ones (fines, season wages) pass { allowNegative: true } and may go below zero.
// Returns { ok, message, balance }.
export async function chargeTeam(team, { amount, category, source, sentBy = "System", allowNegative = false, id = null, extra = {} }) {
  const amt = Number(amount) || 0;
  if (amt <= 0) return { ok: true, message: "Nothing to charge.", balance: await getTeamBalance(team) };
  const balance = await getTeamBalance(team);
  if (!allowNegative && balance < amt) return { ok: false, message: INSUFFICIENT_FUNDS_MESSAGE, balance };
  const tx = buildExpenseTx({ category, source, amount: amt, sentBy, extra });
  const key = id || push(ref(db, txPath(team))).key;
  await update(ref(db), { [`${txPath(team)}/${key}`]: tx });
  return { ok: true, message: "Charged.", balance: balance - amt };
}

/* ─── Contracts ───────────────────────────────────────────────────────── */
function squadPath(team) {
  return `career_team_management/${team}/squad`;
}

function recurringPath(team) {
  return `career_team_management/${team}/finance/recurring`;
}

export function wageRecordKey(playerId) {
  return `wage_${playerId}`;
}

// The recurring wage record for a freshly signed player: season wage / 90 per day, for 90 days.
// totalCap sits 0.001 under the season wage so rounding can never trigger a 91st debit.
export function buildWageRecord(p, now = Date.now()) {
  const wage = Number(p.wagePerSeason) || 0;
  return {
    type: "expense",
    kind: "playerWage",
    description: `${String(p.name || "Player").trim()} Wages`,
    playerId: p.id,
    dailyAmount: wage / WAGE_DAYS,
    totalCap: wage - 0.001,
    startTs: now,
    startDate: new Date(now).toISOString().slice(0, 10),
    endDate: new Date(now + WAGE_DAYS * DAY_MS).toISOString().slice(0, 10),
    status: "active",
    createdAt: now,
  };
}

// The contract object of a first signing (same for single and bulk signing).
export function buildNewContract(team, by, now) {
  return {
    signedAt: now,
    expiresAt: now + SIGNING_CONTRACT_DAYS * DAY_MS,
    renewals: 0,
    signedBy: by === "admin" ? "admin" : "manager",
    wageBilling: "daily",
    wageTeam: team, // the club whose daily wage record pays this contract
  };
}

async function loadPlayer(team, playerId) {
  const snap = await get(ref(db, `${squadPath(team)}/${playerId}`));
  const v = snap.val();
  return v ? { ...v, id: playerId } : null; // the database key is the identity, not a stored id field
}

// First signing: charges the signing fee, starts a 90-day contract and sets up the
// daily wage. Happens once per player. `by` is "manager" or "admin".
// The fee is a manual charge, so it is DECLINED if the balance can't cover it.
export async function signContract(team, playerId, by = "manager") {
  try {
    const p = await loadPlayer(team, playerId);
    if (!p) return { ok: false, message: "Player not found." };
    if (p.contract?.signedAt) return { ok: false, message: "This contract is already signed." };
    if (!isComplete(p)) return { ok: false, message: "Fill in name, squad number, wage per season and value first." };

    // 1) The fee: DECLINED if the balance can't cover it.
    if (FIRST_SIGNING_FEE > 0) {
      const balance = await getTeamBalance(team);
      if (balance < FIRST_SIGNING_FEE) {
        return { ok: false, message: INSUFFICIENT_FUNDS_MESSAGE, kind: "fee", balance, needed: FIRST_SIGNING_FEE, outstanding: Math.ceil(FIRST_SIGNING_FEE - balance) };
      }
    }

    // 2) Wage budget, measured after the fee comes off the balance: the player's wage must fit in
    // what is left of 30% of that balance after the wages of every signed player.
    // Checked before anything is charged or written.
    const fit = await checkWageBudgetFor(team, p.wagePerSeason, playerId);
    if (!fit.ok) return { ok: false, message: fit.message, kind: "wage", remaining: fit.remaining, needed: fit.needed, outstanding: fit.outstanding };

    const now = Date.now();
    const contractRef = ref(db, `${squadPath(team)}/${playerId}/contract`);
    // Transaction so two people tapping Sign at once can't both succeed.
    const result = await runTransaction(contractRef, (cur) => {
      if (cur) return; // already signed, abort
      return buildNewContract(team, by, now);
    });
    if (!result.committed) return { ok: false, message: "This contract is already signed." };

    // Fee + wage record in ONE write. Fixed ids, so signing can never charge or bill twice.
    try {
      const writes = { [`${recurringPath(team)}/${wageRecordKey(playerId)}`]: buildWageRecord(p, now) };
      if (FIRST_SIGNING_FEE > 0) {
        writes[`${txPath(team)}/signing_${playerId}`] = buildExpenseTx({ category: SIGNING_FEE_CATEGORY, source: p.name, amount: FIRST_SIGNING_FEE, sentBy: by });
      }
      await update(ref(db), writes);
    } catch (e) {
      try { await set(contractRef, null); } catch (undoErr) { /* leave it, the error below tells the user */ }
      throw e;
    }
    return { ok: true, message: "Contract signed.", contract: result.snapshot.val() };
  } catch (e) {
    console.error("signContract failed:", e);
    return { ok: false, message: "Could not sign the contract: " + e.message };
  }
}

// Sign MANY players at once (Auto Sign Contracts). ALL OR NOTHING.
//   entries: [{ playerId, wagePerSeason, value, squadNumber, squadRole }]
// The checks run in this order and the first one that fails stops everything:
//   1. rows     every row is readable (player exists, not signed, wage, value, unique number 1-99)
//   2. fees     500k per player against the balance        -> "Declined Due To Insufficient Funds"
//   3. wages    the new wages against the wage budget, measured AFTER the fees come off the balance
//                                                           -> INSUFFICIENT_WAGE_BUDGET_MESSAGE
// If all pass, ONE single multi-path write signs everyone (contract, wage record, fee, details),
// so it can never end up half-signed. If any check fails, nothing is written.
// Returns { ok, count, fees } or { ok:false, check, message, ... }.
export async function signContractsBulk(team, entries, by = "manager") {
  try {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0) return { ok: false, check: "rows", message: "There are no players to sign.", problems: [] };

    // Everything is read fresh, right before the write.
    const { balance, players } = await getWageBudgetInfo(team);
    const now = Date.now();
    const byId = new Map(players.map((p) => [p.id, p]));
    const entryIds = new Set(list.map((e) => e?.playerId));

    // 1) Rows
    const problems = [];
    const seenIds = new Set();
    const usedNumbers = new Set(
      activePlayers(players, now).filter((p) => !entryIds.has(p.id)).map((p) => Number(p.squadNumber)).filter((n) => n > 0)
    );
    list.forEach((e) => {
      const p = byId.get(e?.playerId);
      const name = p?.name || e?.name || "Unknown player";
      const bad = (reason) => problems.push({ playerId: e?.playerId || null, name, reason });
      if (!e?.playerId || !p) return bad("Player not found in the squad.");
      if (seenIds.has(e.playerId)) return bad("This player is listed twice.");
      seenIds.add(e.playerId);
      if (p.contract?.signedAt) return bad("This contract is already signed.");
      if (p.loanStatus === "out") return bad("This player is on loan.");
      if (!String(p.name || "").trim()) return bad("The player has no name.");
      if (!(Number(e.wagePerSeason) > 0)) return bad("The wage is missing or not a number.");
      if (!(Number(e.value) > 0)) return bad("The value is missing or not a number.");
      const n = Number(e.squadNumber);
      if (!Number.isInteger(n) || n < 1 || n > 99) return bad("Squad number must be between 1 and 99.");
      if (usedNumbers.has(n)) return bad(`Squad number ${n} is already used.`);
      usedNumbers.add(n);
      if (e.squadRole !== undefined && !SQUAD_ROLES.some((r) => r.id === e.squadRole)) return bad("Unknown squad role.");
    });
    if (problems.length) {
      return { ok: false, check: "rows", message: `${problems.length} row${problems.length === 1 ? "" : "s"} could not be read. Nothing was signed.`, problems };
    }

    // 2) Fees against the balance
    const fees = list.length * FIRST_SIGNING_FEE;
    if (balance < fees) return { ok: false, check: "fees", message: INSUFFICIENT_FUNDS_MESSAGE, balance, fees, outstanding: Math.ceil(fees - balance) };

    // 3) Wages against the wage budget, measured after the fees
    const others = players.filter((p) => !entryIds.has(p.id));
    const remaining = remainingWageBudget(balance - fees, others, now);
    const needed = list.reduce((sum, e) => sum + Number(e.wagePerSeason), 0);
    if (needed > remaining) return { ok: false, check: "wages", message: INSUFFICIENT_WAGE_BUDGET_MESSAGE, remaining, needed, balance, fees, outstanding: Math.ceil(needed - remaining) };

    // One single write signs everyone.
    const writes = {};
    list.forEach((e) => {
      const p = byId.get(e.playerId);
      const base = `${squadPath(team)}/${e.playerId}`;
      const wage = Number(e.wagePerSeason);
      writes[`${base}/wagePerSeason`] = wage;
      writes[`${base}/value`] = Number(e.value);
      if (Number(e.releaseClause) > 0) writes[`${base}/releaseClause`] = Number(e.releaseClause);
      writes[`${base}/squadNumber`] = Number(e.squadNumber);
      writes[`${base}/squadRole`] = e.squadRole || p.squadRole || "rotation";
      writes[`${base}/contract`] = buildNewContract(team, by, now);
      writes[`${recurringPath(team)}/${wageRecordKey(e.playerId)}`] = buildWageRecord({ id: e.playerId, name: p.name, wagePerSeason: wage }, now);
      if (FIRST_SIGNING_FEE > 0) {
        writes[`${txPath(team)}/signing_${e.playerId}`] = buildExpenseTx({ category: SIGNING_FEE_CATEGORY, source: p.name, amount: FIRST_SIGNING_FEE, sentBy: by });
      }
    });
    await update(ref(db), writes);
    return { ok: true, count: list.length, fees, message: `Signed ${list.length} player${list.length === 1 ? "" : "s"}.` };
  } catch (e) {
    console.error("signContractsBulk failed:", e);
    return { ok: false, check: "write", message: "Could not sign the contracts: " + e.message };
  }
}

// Takes a player out of the squad by his database key and stops his daily wage record.
// The player is removed first and checked, so a failed removal is reported instead of looking like it
// worked. The wage record is then stopped as a separate step: a problem there never blocks the removal
// (Team Management also cancels any wage record whose player is no longer in the squad).
// Debits already written stay in the history. Used by deletePlayer and releasePlayer.
async function removeFromSquad(team, playerId, { gerund, done }) {
  if (!playerId) return { ok: false, message: "Player not found." };
  const playerPath = `${squadPath(team)}/${playerId}`;
  await remove(ref(db, playerPath));
  const check = await get(ref(db, playerPath));
  if (check.exists()) return { ok: false, message: `The player is still in the squad after ${gerund}. Check your permissions and try again.` };

  try {
    const wagePath = `${recurringPath(team)}/${wageRecordKey(playerId)}`;
    const wageSnap = await get(ref(db, wagePath));
    const status = wageSnap.val()?.status;
    if (wageSnap.exists() && status !== "completed" && status !== "cancelled") {
      await update(ref(db, wagePath), { status: "cancelled", cancelledAt: Date.now() });
    }
  } catch (e) {
    console.error("Could not stop the wage record for", playerId, e);
  }
  return { ok: true, message: done };
}

// Delete a player by his database key (also stops his wages).
export async function deletePlayer(team, playerId) {
  try {
    return await removeFromSquad(team, playerId, { gerund: "deleting", done: "Player deleted." });
  } catch (e) {
    console.error("deletePlayer failed:", e);
    return { ok: false, message: "Could not delete the player: " + e.message };
  }
}

// RELEASE a signed player. ONE atomic write: he leaves the squad, his daily wage record stops (the wage budget is
// freed straight away) and he is listed as a free agent at FREE_AGENTS_PATH/{playerId}, so he can never vanish
// without appearing there. It costs nothing: the signing fee is not refunded and wages already paid stay paid.
// Managers can release their own signed players, and so can the admin. Expired players can be released too.
//  • An unsigned player can't be released (he is deleted instead).
//  • A player out on loan can't be released (he is at another club).
//  • A player on loan IN is not a free agent: the loan ends and he goes back to his own club.
export async function releasePlayer(team, playerId, { by = "manager" } = {}) {
  try {
    if (!playerId) return { ok: false, message: "Player not found." };
    const p = await loadPlayer(team, playerId);
    if (!p) return { ok: false, message: "Player not found." };
    if (!p.contract?.signedAt) return { ok: false, message: "Only a signed player can be released. An unsigned player is deleted instead." };
    if (p.loanStatus === "out") return { ok: false, message: `This player is on loan${p.loanClub ? ` to ${p.loanClub}` : ""} and can't be released until he returns.` };

    const now = Date.now();
    const updates = { [`${squadPath(team)}/${playerId}`]: null };

    // Stop his daily wage record (only if one is running; never create a partial record).
    try {
      const wagePath = `${recurringPath(team)}/${wageRecordKey(playerId)}`;
      const wageSnap = await get(ref(db, wagePath));
      const status = wageSnap.val()?.status;
      if (wageSnap.exists() && status !== "completed" && status !== "cancelled") {
        updates[`${wagePath}/status`] = "cancelled";
        updates[`${wagePath}/cancelledAt`] = now;
      }
    } catch (e) {
      console.error("Could not read the wage record for", playerId, e); // Team Management also cancels it later
    }

    let message;
    if (p.loanStatus === "in") {
      // Loan ends: the lender's own copy (marked "out") becomes a normal squad player again.
      const lender = p.loanFrom;
      if (lender) {
        const lenderSnap = await get(ref(db, squadPath(lender)));
        const hit = Object.entries(lenderSnap.val() || {}).find(([, v]) => v?.loanStatus === "out" && v?.loanClub === team && v?.name === p.name);
        if (hit) {
          updates[`${squadPath(lender)}/${hit[0]}/loanStatus`] = null;
          updates[`${squadPath(lender)}/${hit[0]}/loanClub`] = null;
        }
      }
      message = `${p.name || "The player"} went back to ${lender || "his club"}.`;
    } else {
      // Everything about the player travels with him, except his contract and his place in this squad.
      const { contract, role, slotIndex, squadRole, loanStatus, loanClub, loanFrom, buyBack, callBack, id, ...profile } = p;
      updates[`${FREE_AGENTS_PATH}/${playerId}`] = {
        ...profile,
        wagePerSeason: Number(p.wagePerSeason) || 0, // the admin can change wage and value on the Free Agents tab
        value: Number(p.value) || 0,
        formerClub: team,
        releasedAt: now,
        releasedBy: by === "admin" ? "admin" : "manager",
        reason: isExpired(p, now) ? "expired" : "released",
      };
      message = "Player released. He is now a free agent.";
    }

    await update(ref(db), updates);

    const check = await get(ref(db, `${squadPath(team)}/${playerId}`));
    if (check.exists()) return { ok: false, message: "The player is still in the squad after releasing. Check your permissions and try again." };
    return { ok: true, message };
  } catch (e) {
    console.error("releasePlayer failed:", e);
    return { ok: false, message: "Could not release the player: " + e.message };
  }
}

// A squad number for a free agent who joins `players`: his old number if it is free, otherwise the lowest free one.
export function suggestSquadNumber(players, preferred = 0, now = Date.now()) {
  const used = new Set(activePlayers(players, now).map((p) => Number(p.squadNumber)).filter((n) => n > 0));
  const pref = Number(preferred);
  if (Number.isInteger(pref) && pref >= 1 && pref <= 99 && !used.has(pref)) return pref;
  for (let n = 1; n <= 99; n++) if (!used.has(n)) return n;
  return 0;
}

// The first empty place for a new arrival: a Reserve spot, else the first empty Bench slot, else the first empty
// Starting XI slot. Returns { role, slotIndex } or null when the squad has no room.
export function firstFreeSlot(players, now = Date.now()) {
  const active = activePlayers(players, now);
  const reserves = active.filter((p) => p.role === "reserve");
  if (reserves.length < RESERVE_MAX) {
    const maxSlot = reserves.reduce((m, p) => Math.max(m, Number(p.slotIndex) || 0), -1);
    return { role: "reserve", slotIndex: maxSlot + 1 };
  }
  for (const [role, count] of [["bench", BENCH_COUNT], ["starting", STARTING_COUNT]]) {
    const taken = new Set(active.filter((p) => p.role === role).map((p) => Number(p.slotIndex)));
    for (let i = 0; i < count; i++) if (!taken.has(i)) return { role, slotIndex: i };
  }
  return null;
}

// Players who are counted but sit in no real slot: no section, a slot out of range or already taken (players
// copied in by a transfer), or a 4th reserve. Returns the multi-path updates that move them into empty slots.
export function slotFixes(players, now = Date.now()) {
  const taken = { starting: new Set(), bench: new Set() };
  const reserves = [];
  const homeless = [];
  for (const p of activePlayers(players, now)) {
    if (p.role === "reserve") reserves.push(p);
    else if (taken[p.role]) {
      const size = p.role === "starting" ? STARTING_COUNT : BENCH_COUNT;
      const i = p.slotIndex;
      if (Number.isInteger(i) && i >= 0 && i < size && !taken[p.role].has(i)) taken[p.role].add(i);
      else homeless.push(p);
    } else homeless.push(p);
  }
  reserves.sort((a, b) => (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0));
  homeless.push(...reserves.splice(RESERVE_MAX));

  let kept = reserves.length;
  let nextReserve = reserves.reduce((m, p) => Math.max(m, Number(p.slotIndex) || 0), -1) + 1;
  const updates = {};
  for (const p of homeless) {
    let slot = null;
    if (kept < RESERVE_MAX && p.role !== "reserve") { slot = { role: "reserve", slotIndex: nextReserve++ }; kept++; }
    for (const [role, count] of [["bench", BENCH_COUNT], ["starting", STARTING_COUNT]]) {
      for (let i = 0; !slot && i < count; i++) if (!taken[role].has(i)) { slot = { role, slotIndex: i }; taken[role].add(i); }
    }
    if (!slot) continue; // no empty slot left anywhere
    updates[`${p.id}/role`] = slot.role;
    updates[`${p.id}/slotIndex`] = slot.slotIndex;
  }
  return updates;
}

// Where a new arrival goes. The squad is only full when there is no empty slot left (null).
export function freeSlot(players, now = Date.now()) {
  const fixes = slotFixes(players, now);
  const settled = (players || []).map((p) => (fixes[`${p.id}/role`] ? { ...p, role: fixes[`${p.id}/role`], slotIndex: fixes[`${p.id}/slotIndex`] } : p));
  return firstFreeSlot(settled, now);
}

// SIGN a free agent. No signing fee, only his wage (set by the admin) is paid, as the usual daily wage record.
// He joins the squad with the contract signed and registered on the spot. Checks (nothing is written if one fails):
//   wage and value set by the admin · squad not full (SQUAD_MAX) · a free squad number · the wage fits the wage budget.
// Two clubs tapping Sign at once: the free agent is claimed in a transaction, the first one gets him.
// Returns { ok, message, playerId } or { ok:false, message, kind:"wage", needed, remaining, outstanding }.
export async function signFreeAgent(team, freeAgentId, { squadNumber = null, by = "manager" } = {}) {
  try {
    if (!team) return { ok: false, message: "No club selected." };
    if (!freeAgentId) return { ok: false, message: "Free agent not found." };
    const faRef = ref(db, `${FREE_AGENTS_PATH}/${freeAgentId}`);
    const fa = (await get(faRef)).val();
    if (!fa) return { ok: false, message: "This player has already been signed or removed." };

    const wage = Number(fa.wagePerSeason);
    const value = Number(fa.value);
    if (!(wage > 0) || !(value > 0)) return { ok: false, message: "The admin has not set this player's wage and value yet." };

    const now = Date.now();
    const { balance, players } = await getWageBudgetInfo(team);
    const slot = freeSlot(players, now);
    if (!slot) return { ok: false, message: `Your squad is full (${SQUAD_MAX} players).` };

    const number = squadNumber === null || squadNumber === "" ? suggestSquadNumber(players, fa.squadNumber, now) : Number(squadNumber);
    const numberCheck = checkSquadNumber(players, null, number, now);
    if (!numberCheck.ok) return { ok: false, message: numberCheck.message };

    const fit = checkWageFits(balance, players, wage, { now });
    if (!fit.ok) {
      return { ok: false, message: fit.message, kind: "wage", remaining: fit.remaining, needed: wage, outstanding: Math.max(0, Math.ceil(wage - fit.remaining)) };
    }

    // Claim him. Whoever sees him here at commit time gets him; everyone else sees nothing.
    let claimed = null;
    await runTransaction(faRef, (cur) => { claimed = cur; return null; });
    if (!claimed) return { ok: false, message: "Someone else just signed this player." };

    const restore = async () => { try { await set(faRef, claimed); } catch (e) { console.error("Could not restore the free agent", e); } };

    try {
      const { formerClub, releasedAt, releasedBy, reason, order, ...profile } = claimed;
      const key = push(ref(db, squadPath(team))).key;
      const writes = {
        [`${squadPath(team)}/${key}`]: {
          ...profile,
          id: key,
          role: slot.role,
          slotIndex: slot.slotIndex,
          squadNumber: number,
          squadRole: "rotation",
          wagePerSeason: Number(claimed.wagePerSeason) || wage,
          value: Number(claimed.value) || value,
          contract: buildNewContract(team, by, now),
        },
        [`${recurringPath(team)}/${wageRecordKey(key)}`]: buildWageRecord({ id: key, name: profile.name, wagePerSeason: Number(claimed.wagePerSeason) || wage }, now),
      };
      await update(ref(db), writes);
      return { ok: true, message: `${profile.name || "The player"} signed. He joins your ${slot.role === "starting" ? "Starting XI" : slot.role === "bench" ? "Bench" : "Reserves"}.`, playerId: key };
    } catch (e) {
      await restore();
      throw e;
    }
  } catch (e) {
    console.error("signFreeAgent failed:", e);
    return { ok: false, message: "Could not sign the player: " + e.message };
  }
}

// The running daily wage record of a player (wage_{playerId}) after a renewal: from now on it bills the NEW
// wage per day (new wage / 90) for the days of that record that have not been billed yet. Days already billed
// stay as they were. Returns the multi-path updates to merge into the renewal write ({} if no record is running,
// e.g. it already finished: then the new wagePerSeason is what the season-change wage charge uses).
export async function wageRecordRenewalUpdates(team, playerId, newWage, playerName) {
  const rid = wageRecordKey(playerId);
  const base = `${recurringPath(team)}/${rid}`;
  const rec = (await get(ref(db, base))).val();
  if (!rec || rec.status === "completed" || rec.status === "cancelled") return {};

  const txs = Object.values((await get(ref(db, txPath(team)))).val() || {}).filter((t) => t?.recurringId === rid);
  const debited = txs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const debitedDates = new Set(txs.filter((t) => t.debitDate).map((t) => t.debitDate));

  // Days of the 90-day record not billed yet (same date keys the daily processor uses).
  const cursor = new Date(rec.startTs);
  cursor.setHours(0, 0, 0, 0);
  let daysLeftToBill = 0;
  for (let i = 0; i < WAGE_DAYS; i++) {
    if (!debitedDates.has(cursor.toISOString().slice(0, 10))) daysLeftToBill++;
    cursor.setDate(cursor.getDate() + 1);
  }

  const updates = { [`${base}/description`]: `${playerName} Wages` };
  if (daysLeftToBill > 0) {
    const daily = newWage / WAGE_DAYS;
    updates[`${base}/dailyAmount`] = daily;
    updates[`${base}/totalCap`] = debited + daily * daysLeftToBill - 0.001; // same 0.001 guard as a new record
  }
  return updates;
}

// Renew ONE active contract. FREE: no fee, nothing is charged. The manager (or admin) may set any new
// wage per season (> 0). That one number drives everything: the squad's wage totals, the wage budget
// (calculated live from signed wages) and the daily wage deduction (retargeted above).
// Cancelling the sheet never calls this.
export async function renewContract(team, playerId, { name, wagePerSeason, by = "manager" } = {}) {
  try {
    const p = await loadPlayer(team, playerId);
    if (!p) return { ok: false, message: "Player not found." };
    const now = Date.now();
    if (isExpired(p, now)) return { ok: false, message: EXPIRED_MESSAGE };
    if (!isRegistered(p, now)) return { ok: false, message: "Only active contracts can be renewed." };

    const finalName = String(name ?? p.name).trim() || p.name;
    const newWage = wagePerSeason === undefined || wagePerSeason === null || wagePerSeason === ""
      ? Number(p.wagePerSeason)
      : Number(wagePerSeason);
    if (!Number.isFinite(newWage) || newWage <= 0) return { ok: false, message: "Enter a wage per season greater than 0." };

    const base = `${squadPath(team)}/${playerId}`;
    const updates = {
      [`${base}/name`]: finalName,
      [`${base}/wagePerSeason`]: newWage,
      [`${base}/contract/expiresAt`]: now + CONTRACT_DAYS * DAY_MS,
      [`${base}/contract/renewals`]: (Number(p.contract.renewals) || 0) + 1,
      ...(await wageRecordRenewalUpdates(team, playerId, newWage, finalName)),
    };
    await update(ref(db), updates);
    return { ok: true, message: "Contract renewed for 30 days.", wagePerSeason: newWage, by };
  } catch (e) {
    console.error("renewContract failed:", e);
    return { ok: false, message: "Could not renew the contract: " + e.message };
  }
}

// Renew every registered contract with 0 < daysLeft <= withinDays, one total,
// ALL OR NOTHING. Called by Phase 2 (contract reminder → Yes).
// Returns { ok, count, total, message }.
export async function renewExpiring(team, { withinDays = REMINDER_DAYS, by = "manager" } = {}) {
  try {
    const snap = await get(ref(db, squadPath(team)));
    const players = Object.entries(snap.val() || {}).map(([key, v]) => ({ ...v, id: key }));
    const now = Date.now();
    const due = players.filter((p) => isRegistered(p, now) && daysLeft(p, now) > 0 && daysLeft(p, now) <= withinDays);
    const count = due.length;
    const total = count * RENEWAL_FEE;
    if (count === 0) return { ok: true, count: 0, total: 0, message: "No contracts are about to expire." };

    if (total > 0) {
      const balance = await getTeamBalance(team);
      if (balance < total) return { ok: false, count, total, message: INSUFFICIENT_FUNDS_MESSAGE };
    }

    const updates = {};
    const newExpiry = now + CONTRACT_DAYS * DAY_MS;
    due.forEach((p) => {
      updates[`${squadPath(team)}/${p.id}/contract/expiresAt`] = newExpiry;
      updates[`${squadPath(team)}/${p.id}/contract/renewals`] = (Number(p.contract.renewals) || 0) + 1;
    });
    if (total > 0) {
      const names = due.map((p) => p.name);
      const source = count <= 3 ? names.join(", ") : `${count} players`;
      const key = push(ref(db, txPath(team))).key;
      updates[`${txPath(team)}/${key}`] = buildExpenseTx({ category: "Contract Renewal", source, amount: total, sentBy: by });
    }
    await update(ref(db), updates);
    return { ok: true, count, total, message: `Renewed ${count} contract${count === 1 ? "" : "s"} for 30 days.` };
  } catch (e) {
    console.error("renewExpiring failed:", e);
    return { ok: false, count: 0, total: 0, message: "Could not renew contracts: " + e.message };
  }
}

/* ─── Swapping ────────────────────────────────────────────────────────── */
// The two players exchange role (section) + slotIndex in ONE multi-path
// update, even across Starting / Bench / Reserve. Counts never change.
export async function swapPlayers(team, a, b) {
  if (!a?.id || !b?.id || a.id === b.id) return { ok: false, message: "Pick a different player." };
  const base = squadPath(team);
  await update(ref(db), {
    [`${base}/${a.id}/role`]: b.role,
    [`${base}/${a.id}/slotIndex`]: b.slotIndex,
    [`${base}/${b.id}/role`]: a.role,
    [`${base}/${b.id}/slotIndex`]: a.slotIndex,
  });
  return { ok: true, message: "Players swapped." };
}

// Move a player into an EMPTY Starting / Bench slot.
export async function movePlayerToSlot(team, player, role, slotIndex) {
  if (!player?.id || (role !== "starting" && role !== "bench")) return { ok: false, message: "Pick an empty slot." };
  const base = squadPath(team);
  await update(ref(db), {
    [`${base}/${player.id}/role`]: role,
    [`${base}/${player.id}/slotIndex`]: slotIndex,
  });
  return { ok: true, message: "Player moved." };
}
