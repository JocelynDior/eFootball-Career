import { db, PATHS } from "../firebase";
import { ref, get, push, update, runTransaction } from "firebase/database";
import { getWageBudgetInfo, isRegistered, freeSlot, wageRecordRenewalUpdates } from "./squadContracts";
import { checkWageFits, checkTransferFits } from "./budgets";
import { transferWrites } from "./playerMoves";
import { CLAUSE_HOURS, minimumBid, rankedBids } from "./releaseRules";

export const CLAUSES_PATH = `${PATHS.transfers}/releaseClauses`;
const squadPath = (team) => `career_team_management/${team}/squad`;

// Can this club pay for this offer right now? Returns "" or the reason it can't.
async function problemWith(contest, bid) {
  const keeping = bid.team === contest.fromClub;
  const { balance, players } = await getWageBudgetInfo(bid.team);
  if (!keeping && !freeSlot(players)) return "That squad is full.";
  let spend = 0;
  if (!keeping) {
    const fit = checkTransferFits(balance, contest.clause);
    if (!fit.ok) return "The release clause is more than your transfer budget.";
    spend = contest.clause;
  }
  const wage = checkWageFits(balance - spend, players, bid.wage, { excludePlayerId: keeping ? contest.playerId : null });
  return wage.ok ? "" : wage.message;
}

const bidOf = (buyer, wage) => ({ team: buyer.team, uid: buyer.uid || "", name: buyer.username || "", wage, at: Date.now() });

// Trigger a player's release clause with an opening wage offer.
export async function triggerClause(buyer, fromClub, playerId, wage) {
  if (!buyer?.team) return "You need a club first.";
  if (buyer.team === fromClub) return "He already plays for you.";
  const p = (await get(ref(db, `${squadPath(fromClub)}/${playerId}`))).val();
  if (!p || !isRegistered(p) || p.loanStatus || !(Number(p.releaseClause) > 0)) return "His release clause can't be triggered.";
  const min = minimumBid(p.wagePerSeason);
  if (!(wage >= min)) return `Offer at least €${min.toLocaleString("en-US")}.`;
  const contest = { playerId, playerName: p.name, fromClub, clause: Number(p.releaseClause), originalWage: Number(p.wagePerSeason) };
  const bid = bidOf(buyer, wage);
  const problem = await problemWith(contest, bid);
  if (problem) return problem;
  const key = push(ref(db, CLAUSES_PATH)).key;
  const result = await runTransaction(ref(db, `${CLAUSES_PATH}/${playerId}`), (cur) => {
    if (cur && (cur.status === "active" || cur.status === "settling")) return;
    return { ...contest, status: "active", startedAt: bid.at, endsAt: bid.at + CLAUSE_HOURS * 3600000, leadingWage: wage, leader: bid.team, bids: { [key]: bid } };
  });
  return result.committed ? "" : "His clause is already being contested. Join the bidding.";
}

// Raise the leading offer (the current club bids here too, to keep him).
export async function raiseBid(buyer, playerId, wage) {
  if (!buyer?.team) return "You need a club first.";
  const node = ref(db, `${CLAUSES_PATH}/${playerId}`);
  const contest = (await get(node)).val();
  if (!contest || contest.status !== "active" || Date.now() >= contest.endsAt) return "The bidding is closed.";
  const bid = bidOf(buyer, wage);
  const problem = await problemWith(contest, bid);
  if (problem) return problem;
  const key = push(ref(db, CLAUSES_PATH)).key;
  const result = await runTransaction(node, (cur) => {
    if (cur === null) return cur;
    if (cur.status !== "active" || Date.now() >= cur.endsAt || !(wage >= minimumBid(cur.leadingWage))) return;
    return { ...cur, leadingWage: wage, leader: bid.team, bids: { ...cur.bids, [key]: bid } };
  });
  return result.committed ? "" : "Someone bid higher or the time ran out. Check the new minimum.";
}

// The winning offer is carried out in ONE write.
async function complete(contest, bid, player) {
  const { playerId, fromClub, clause } = contest;
  const now = Date.now();
  const done = { [`${CLAUSES_PATH}/${playerId}/status`]: "completed", [`${CLAUSES_PATH}/${playerId}/winner`]: bid.team, [`${CLAUSES_PATH}/${playerId}/winningWage`]: bid.wage };

  if (bid.team === fromClub) {
    return update(ref(db), {
      ...done,
      [`${squadPath(fromClub)}/${playerId}/wagePerSeason`]: bid.wage,
      ...(await wageRecordRenewalUpdates(fromClub, playerId, bid.wage, player.name)),
    });
  }

  const writes = await transferWrites({ fromClub, toClub: bid.team, playerId, player, fee: clause, wage: bid.wage, by: "Release Clause" });
  return update(ref(db), { ...done, ...writes });
}

// Close every contest whose 48 hours are over. There is no server, so this runs when the app is opened.
export async function settleReleaseClauses() {
  const all = (await get(ref(db, CLAUSES_PATH))).val() || {};
  for (const [playerId, contest] of Object.entries(all)) {
    if (contest.status !== "active" || Date.now() < contest.endsAt) continue;
    const status = ref(db, `${CLAUSES_PATH}/${playerId}/status`);
    const claim = await runTransaction(status, (s) => (s === null || s === "active" ? "settling" : undefined));
    if (!claim.committed) continue;
    try {
      const fresh = (await get(ref(db, `${CLAUSES_PATH}/${playerId}`))).val();
      const player = (await get(ref(db, `${squadPath(fresh.fromClub)}/${playerId}`))).val();
      let winner = null;
      if (player) {
        for (const bid of rankedBids(fresh.bids)) {
          if (!(await problemWith(fresh, bid))) { winner = bid; break; }
        }
      }
      if (winner) await complete(fresh, winner, player);
      else await update(ref(db, `${CLAUSES_PATH}/${playerId}`), { status: "failed" });
    } catch (e) {
      console.error("Release clause settlement failed", playerId, e);
      await update(ref(db, `${CLAUSES_PATH}/${playerId}`), { status: "active" });
    }
  }
}
