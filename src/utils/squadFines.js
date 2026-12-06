// ─────────────────────────────────────────────────────────────────────────
// Squad fines.
//
// A club with a manager is fined 1,000,000 per day ONLY if it has fewer than
// 22 registered players (contract signed and not expired). Having fewer than
// 25 players is fine.
//
// The browser no longer sweeps for fines. A server job at 00:00 SAST finds the
// clubs, the admin confirms Yes/No, and applyFineBatch() below writes the fine
// once per club per date.
//
// Safety rules:
//   • Each calendar date is claimed with a Firebase transaction BEFORE its fine
//     is written, so the same date can never be charged twice, even if
//     applyFineBatch runs twice or two people press Yes at once.
//   • If the squad's data fails to load, that club is skipped, never treated
//     as incomplete because of a loading problem.
//   • Fines are automated, so a balance may go below zero.
// ─────────────────────────────────────────────────────────────────────────
import { db, PATHS } from "../firebase";
import { ref, get, update, remove, runTransaction } from "firebase/database";
import { getSASTToday } from "./sastTime";
import { MIN_REGISTERED, isRegistered, buildExpenseTx } from "./squadContracts";

export const FINE_AMOUNT = 1_000_000;
export const FINE_CATEGORY = "Fines";
export const FINE_DESCRIPTION = "Squad fine";

function dateToTs(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d) - 2 * 3600000; // SAST midnight, same convention as the rest of the app
}

/* ─── Completeness check ──────────────────────────────────────────────── */
// Returns { ok, complete, missing[], registeredCount, required }.
// ok:false means "couldn't confirm, skip this club", never treated as incomplete.
export async function checkSquadCompleteness(team) {
  try {
    const squadSnap = await get(ref(db, `career_team_management/${team}/squad`));
    const players = Object.values(squadSnap.val() || {});
    const now = Date.now();
    const registeredCount = players.filter((p) => isRegistered(p, now)).length;

    const missing = [];
    if (registeredCount < MIN_REGISTERED) {
      const n = MIN_REGISTERED - registeredCount;
      missing.push(`${n} more registered player${n === 1 ? "" : "s"}`);
    }

    return { ok: true, complete: missing.length === 0, missing, registeredCount, required: MIN_REGISTERED };
  } catch (e) {
    console.error(`Squad fine check failed for ${team}:`, e);
    return { ok: false, complete: null, missing: [], registeredCount: 0, required: MIN_REGISTERED };
  }
}

export function describeMissing(missing) {
  if (!missing || missing.length === 0) return "";
  if (missing.length === 1) return missing[0];
  return missing.slice(0, -1).join(", ") + " and " + missing[missing.length - 1];
}

/* ─── Global on/off switch ────────────────────────────────────────────── */
export async function getSquadFinesSettings() {
  const snap = await get(ref(db, PATHS.globalSettings));
  const s = snap.val() || {};
  return { enabled: !!s.squadFinesEnabled, enabledSince: s.squadFinesEnabledSince || null };
}

export async function setSquadFinesEnabled(enabled) {
  const updates = { [`${PATHS.globalSettings}/squadFinesEnabled`]: !!enabled };
  if (enabled) updates[`${PATHS.globalSettings}/squadFinesEnabledSince`] = getSASTToday();
  await update(ref(db), updates);
}

/* ─── Writing the fine ────────────────────────────────────────────────── */
async function claimDate(team, dateStr) {
  const result = await runTransaction(ref(db, `career_team_management/${team}/squad_info/finedDates/${dateStr}`), (cur) => {
    if (cur) return; // already claimed, abort, don't overwrite
    return true;
  });
  return result.committed;
}

// Fine every club in `teams` for `dateStr` (YYYY-MM-DD), once each.
// Returns { fined: string[], skipped: string[] }.
//   fined   = clubs that got a 1,000,000 "Fines" transaction just now
//   skipped = clubs already fined for that date, or that failed (never double-fined)
export async function applyFineBatch(dateStr, teams, { by } = {}) {
  const fined = [];
  const skipped = [];
  const sentBy = by || "System (Squad Fine)";
  const ts = dateToTs(dateStr);

  for (const team of [...new Set(teams || [])]) {
    try {
      const claimed = await claimDate(team, dateStr);
      if (!claimed) { skipped.push(team); continue; }
      try {
        const tx = buildExpenseTx({
          category: FINE_CATEGORY,
          source: `${FINE_DESCRIPTION} - ${dateStr}`,
          amount: FINE_AMOUNT,
          sentBy,
          extra: { debitDate: dateStr, squadFine: true },
        });
        // Dated to the day being fined, same convention as before.
        const d = new Date(ts);
        tx.createdAt = ts;
        tx.monthIndex = d.getUTCMonth();
        tx.month = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
        tx.year = d.getUTCFullYear();
        await update(ref(db), { [`career_team_management/${team}/finance/transactions/squadfine_${dateStr}`]: tx });
        fined.push(team);
      } catch (writeErr) {
        // The claim went through but the fine did not: release it so the date can be retried.
        console.error(`Fine write failed for ${team}:`, writeErr);
        try { await remove(ref(db, `career_team_management/${team}/squad_info/finedDates/${dateStr}`)); } catch (e) { /* leave it */ }
        skipped.push(team);
      }
    } catch (e) {
      console.error(`Fine claim failed for ${team}:`, e);
      skipped.push(team);
    }
  }
  return { fined, skipped };
}

/* ─── Browser sweep: REMOVED ──────────────────────────────────────────── */
// Kept as an empty function so existing imports (App.jsx) keep working.
// The server job at 00:00 SAST plus applyFineBatch replace it.
export async function processSquadFinesForAllClubs() {}

/* ─── Admin overview: current status for every managed club ───────────── */
export async function getAllSquadStatuses() {
  const accSnap = await get(ref(db, PATHS.accounts));
  const accounts = accSnap.val() || {};
  const teams = [...new Set(Object.values(accounts).filter((a) => a?.team).map((a) => a.team))].sort((a, b) => a.localeCompare(b));

  const results = await Promise.all(
    teams.map(async (team) => {
      const check = await checkSquadCompleteness(team);
      const finedSnap = await get(ref(db, `career_team_management/${team}/squad_info/finedDates`));
      const finedCount = Object.keys(finedSnap.val() || {}).length;
      return { team, ...check, totalFined: finedCount * FINE_AMOUNT, daysFined: finedCount };
    })
  );
  return results;
}
