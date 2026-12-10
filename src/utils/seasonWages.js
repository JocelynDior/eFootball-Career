// ─────────────────────────────────────────────────────────────────────────
// Global season + season wages.
//
//   career_global_settings/currentSeason                 "4"
//   career_global_settings/wageSeasonsApplied/{season}   true once charged
//
// Changing to a season that has NOT been charged before deducts each club's
// total player wages for that season, once, as ONE expense transaction.
// Switching to the same or an already-charged season only switches, no charge.
//
// Players signed with a daily wage record (contract.wageBilling === "daily") by THIS
// club are already billed every day, so this charge skips them. It still covers players
// signed before daily wages existed, players whose contract was renewed (the daily
// record covers the first 90 days only) and players who arrived from another club by a
// transfer (the daily record belongs to the club that signed them).
// Players on loan IN are never charged: their own club pays their wages. Players on loan OUT still are.
// ─────────────────────────────────────────────────────────────────────────
import { db, PATHS } from "../firebase";
import { ref, get, set, update, remove, onValue, runTransaction } from "firebase/database";
import { isRegistered, buildExpenseTx } from "./squadContracts";

export const WAGE_CATEGORY = "Player Wages";

const SETTINGS = PATHS.globalSettings; // "career_global_settings"

export async function getCurrentSeason() {
  const snap = await get(ref(db, `${SETTINGS}/currentSeason`));
  const v = snap.val();
  return v === null || v === undefined || v === "" ? null : String(v);
}

// Live listener for the navbar. Returns the unsubscribe function.
export function listenCurrentSeason(callback) {
  return onValue(ref(db, `${SETTINGS}/currentSeason`), (snap) => {
    const v = snap.val();
    callback(v === null || v === undefined || v === "" ? null : String(v));
  });
}

// Paid by a running daily wage record of this club, so not part of the season-change charge.
function onDailyWage(p, team) {
  return p.contract?.wageBilling === "daily" && p.contract?.wageTeam === team && !(Number(p.contract?.renewals) > 0);
}

function squadWages(players, now, team) {
  return players
    .filter((p) => isRegistered(p, now) && p.loanStatus !== "in" && !onDailyWage(p, team))
    .reduce((sum, p) => sum + (Number(p.wagePerSeason) || 0), 0);
}

// Returns { ok, season, charged, totals: [{ team, total }], errors: [{ team, message }], message }.
export async function changeSeason(newSeason, { by = "Admin" } = {}) {
  const season = String(newSeason ?? "").trim();
  if (!season) return { ok: false, season: null, charged: false, totals: [], errors: [], message: "Enter a season number." };

  try {
    // Claim the season first so it can never be charged twice, even if two
    // admins press Save together. committed === true means it had NOT been charged.
    const claim = await runTransaction(ref(db, `${SETTINGS}/wageSeasonsApplied/${season}`), (cur) => {
      if (cur) return; // already charged, abort
      return true;
    });

    if (!claim.committed) {
      await set(ref(db, `${SETTINGS}/currentSeason`), season);
      return { ok: true, season, charged: false, totals: [], errors: [], message: `Switched to Season ${season}. Wages were already charged for it.` };
    }

    const accSnap = await get(ref(db, PATHS.accounts));
    const accounts = accSnap.val() || {};
    const teams = [...new Set(Object.values(accounts).filter((a) => a?.role === "manager" && a?.team).map((a) => a.team))];

    const now = Date.now();
    const totals = [];
    const errors = [];

    for (const team of teams) {
      try {
        const squadSnap = await get(ref(db, `career_team_management/${team}/squad`));
        const total = squadWages(Object.values(squadSnap.val() || {}), now, team);
        totals.push({ team, total });
        if (total <= 0) continue; // nothing to deduct
        // Fixed id per season: writing it twice can never double-charge.
        // Automated deduction, so the balance is allowed to go below zero.
        await update(ref(db), {
          [`career_team_management/${team}/finance/transactions/seasonwages_${season}`]: buildExpenseTx({
            category: WAGE_CATEGORY,
            source: `Season ${season} wages`,
            amount: total,
            sentBy: by,
            extra: { seasonWages: true, season },
          }),
        });
      } catch (e) {
        console.error(`Season wages failed for ${team}:`, e);
        errors.push({ team, message: e.message });
      }
    }

    if (errors.length > 0) {
      // Release the claim so the admin can press Save again. Clubs already charged
      // are protected by the fixed transaction id, they will not be charged twice.
      try { await remove(ref(db, `${SETTINGS}/wageSeasonsApplied/${season}`)); } catch (e) { /* leave it */ }
      return { ok: false, season, charged: false, totals, errors, message: `Wages failed for ${errors.map((x) => x.team).join(", ")}. Nothing was marked as applied. Try again.` };
    }

    await set(ref(db, `${SETTINGS}/currentSeason`), season);
    return { ok: true, season, charged: true, totals, errors: [], message: `Switched to Season ${season}. Wages deducted from ${totals.filter((t) => t.total > 0).length} club(s).` };
  } catch (e) {
    console.error("changeSeason failed:", e);
    return { ok: false, season, charged: false, totals: [], errors: [], message: "Could not change the season: " + e.message };
  }
}
