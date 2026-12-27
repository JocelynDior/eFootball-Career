import { db, PATHS } from "../firebase";
import { ref, get, push, update, runTransaction } from "firebase/database";
import { getWageBudgetInfo, activePlayers, isRegistered, suggestSquadNumber, firstFreeSlot, buildNewContract, buildWageRecord, buildExpenseTx, wageRecordKey, wageRecordRenewalUpdates, SQUAD_MAX } from "./squadContracts";
import { checkWageFits, checkTransferFits } from "./budgets";
import { capitalOf } from "./investors";
import { CLAUSE_HOURS, minimumBid, rankedBids } from "./releaseRules";

export const CLAUSES_PATH = `${PATHS.transfers}/releaseClauses`;
const squadPath = (team) => `career_team_management/${team}/squad`;

// Can this club pay for this offer right now? Returns "" or the reason it can't.
async function problemWith(contest, bid) {
  const keeping = bid.team === contest.fromClub;
  const { balance, players } = await getWageBudgetInfo(bid.team);
  if (!keeping && activePlayers(players).length >= SQUAD_MAX) return "That squad is full.";
  let spend = 0;
  if (!keeping && bid.investorId) {
    const card = (await get(ref(db, `career_investors/${bid.investorId}`))).val();
    if (!card || capitalOf(card) < contest.clause + bid.wage) return "The investor's capital can't cover the release clause and a season's wage.";
    return ""; // the investor's money backs this deal, not the club's budget
  }
  if (!keeping) {
    const fit = checkTransferFits(balance, contest.clause);
    if (!fit.ok) return "The release clause is more than your transfer budget.";
    spend = contest.clause;
  }
  const wage = checkWageFits(balance - spend, players, bid.wage, { excludePlayerId: keeping ? contest.playerId : null });
  return wage.ok ? "" : wage.message;
}

const bidOf = (buyer, wage) => ({
  team: buyer.team, uid: buyer.uid || "", name: buyer.investorName || buyer.username || "", wage, at: Date.now(),
  ...(buyer.investorId ? { investorId: buyer.investorId } : {}),
});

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

  const { players } = await getWageBudgetInfo(bid.team);
  const slot = firstFreeSlot(players);
  if (!slot) throw new Error("No free place in the buying squad.");
  const key = push(ref(db, squadPath(bid.team))).key;
  const { id, contract, role, slotIndex, squadRole, loanStatus, loanClub, loanFrom, ...profile } = player;
  const writes = {
    ...done,
    [`${squadPath(fromClub)}/${playerId}`]: null,
    [`${squadPath(bid.team)}/${key}`]: {
      ...profile, id: key, role: slot.role, slotIndex: slot.slotIndex, squadRole: "rotation",
      squadNumber: suggestSquadNumber(players, player.squadNumber), wagePerSeason: bid.wage,
      contract: buildNewContract(bid.team, "manager", now),
    },
    [`career_team_management/${bid.team}/finance/recurring/${wageRecordKey(key)}`]: buildWageRecord({ id: key, name: player.name, wagePerSeason: bid.wage }, now),
    [`career_team_management/${fromClub}/finance/transactions/clause_${key}`]: { ...buildExpenseTx({ category: "Player Sales", source: player.name, amount: clause, sentBy: "System (Release Clause)" }), type: "income" },
  };
  const wagePath = `career_team_management/${fromClub}/finance/recurring/${wageRecordKey(playerId)}`;
  if ((await get(ref(db, wagePath))).val()?.status === "active") writes[`${wagePath}/status`] = "cancelled";
  if (bid.investorId) {
    writes[`career_investors/${bid.investorId}/transactions/clause_${key}`] = { type: "expense", amount: clause, source: `Release clause: ${player.name} for ${bid.team}`, createdAt: now };
  } else {
    writes[`career_team_management/${bid.team}/finance/transactions/clause_${key}`] = buildExpenseTx({ category: "Player Purchase", source: player.name, amount: clause, sentBy: "System (Release Clause)" });
  }
  return update(ref(db), writes);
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
