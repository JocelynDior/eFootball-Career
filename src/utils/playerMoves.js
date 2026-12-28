// Moving players between clubs: offers, release clauses, buy-back and call-back clauses.
import { db } from "../firebase";
import { ref, get, push, update } from "firebase/database";
import { getWageBudgetInfo, isExpired, freeSlot, suggestSquadNumber, buildNewContract, buildWageRecord, buildExpenseTx, wageRecordKey, RESERVE_MAX } from "./squadContracts";
import { checkWageFits, checkTransferFits } from "./budgets";

const squadPath = (team) => `career_team_management/${team}/squad`;
const financePath = (team) => `career_team_management/${team}/finance`;

async function loadSquad(team) {
  const data = (await get(ref(db, squadPath(team)))).val() || {};
  return Object.entries(data).map(([key, v]) => ({ ...v, id: key }));
}

// A player's record as he joins `toClub`: an empty slot, a free number and no squad role carried over.
function arrive(player, toClub, squad, key, patch = {}) {
  const slot = freeSlot(squad);
  if (!slot) throw new Error(`${toClub} has no empty slot in its squad.`);
  const { id, role, slotIndex, squadRole, loanStatus, loanClub, loanFrom, callBack, ...profile } = player;
  if (profile.buyBack?.club === toClub) delete profile.buyBack; // he is home again
  const number = suggestSquadNumber(squad, player.squadNumber);
  return { ...profile, ...patch, id: key, role: slot.role, slotIndex: slot.slotIndex, squadRole: "rotation", ...(number && player.squadNumber ? { squadNumber: number } : {}) };
}

// Work out the writes for one or more moves ({ from, to, playerName, patch }), a swap being two of them.
// Throws before anything is written if a squad has no room. Names that are not in the squad are skipped.
export async function planMoves(moves) {
  const squads = {};
  for (const team of new Set(moves.flatMap((m) => [m.from, m.to]))) squads[team] = await loadSquad(team);
  const writes = {};
  const going = [];
  for (const m of moves) {
    const player = squads[m.from].find((p) => p.name === m.playerName && p.loanStatus !== "in");
    if (!player) continue;
    squads[m.from] = squads[m.from].filter((p) => p.id !== player.id);
    writes[`${squadPath(m.from)}/${player.id}`] = null;
    going.push({ ...m, player });
  }
  for (const m of going) {
    const key = push(ref(db, squadPath(m.to))).key;
    const record = arrive(m.player, m.to, squads[m.to], key, m.patch);
    writes[`${squadPath(m.to)}/${key}`] = record;
    squads[m.to].push(record);
  }
  return writes;
}

// Loan: the owner keeps his record (marked out) and the borrower gets a copy (marked in).
export async function planLoan(lender, borrower, playerName, { callBack = false } = {}) {
  const lenderSquad = await loadSquad(lender);
  const player = lenderSquad.find((p) => p.name === playerName && !p.loanStatus);
  if (!player) return {};
  const borrowerSquad = await loadSquad(borrower);
  const key = push(ref(db, squadPath(borrower))).key;
  const copy = arrive(player, borrower, borrowerSquad, key, { loanStatus: "in", loanFrom: lender, ...(callBack ? { callBack: true } : {}) });
  const base = `${squadPath(lender)}/${player.id}`;
  const writes = {
    [`${base}/loanStatus`]: "out",
    [`${base}/loanClub`]: borrower,
    [`${base}/callBack`]: callBack || null,
    [`${squadPath(borrower)}/${key}`]: copy,
  };
  const reserves = lenderSquad.filter((p) => p.role === "reserve" && p.id !== player.id);
  if (reserves.length < RESERVE_MAX) {
    writes[`${base}/role`] = "reserve";
    writes[`${base}/slotIndex`] = reserves.reduce((m, p) => Math.max(m, Number(p.slotIndex) || 0), -1) + 1;
  }
  return writes;
}

// End a loan (call-back clause, or the admin deleting the deal): the borrowed copy goes, the owner's record is freed.
export async function endLoan(lender, borrower, playerName) {
  const writes = {};
  for (const p of await loadSquad(borrower)) {
    if (p.name === playerName && p.loanStatus === "in" && p.loanFrom === lender) writes[`${squadPath(borrower)}/${p.id}`] = null;
  }
  for (const p of await loadSquad(lender)) {
    if (p.name === playerName && p.loanStatus === "out" && p.loanClub === borrower) {
      writes[`${squadPath(lender)}/${p.id}/loanStatus`] = null;
      writes[`${squadPath(lender)}/${p.id}/loanClub`] = null;
      writes[`${squadPath(lender)}/${p.id}/callBack`] = null;
    }
  }
  if (Object.keys(writes).length) await update(ref(db), writes);
}

// The writes for a paid, registered signing: new contract and wage at the buyer, fee paid club to club.
export async function transferWrites({ fromClub, toClub, playerId, player, fee, wage, by }) {
  const now = Date.now();
  const { players } = await getWageBudgetInfo(toClub);
  const key = push(ref(db, squadPath(toClub))).key;
  const writes = {
    [`${squadPath(fromClub)}/${playerId}`]: null,
    [`${squadPath(toClub)}/${key}`]: arrive({ ...player, id: playerId }, toClub, players, key, { wagePerSeason: wage, contract: buildNewContract(toClub, "manager", now) }),
    [`${financePath(toClub)}/recurring/${wageRecordKey(key)}`]: buildWageRecord({ id: key, name: player.name, wagePerSeason: wage }, now),
    [`${financePath(toClub)}/transactions/transfer_${key}`]: buildExpenseTx({ category: "Player Purchase", source: player.name, amount: fee, sentBy: `System (${by})` }),
    [`${financePath(fromClub)}/transactions/transfer_${key}`]: { ...buildExpenseTx({ category: "Player Sales", source: player.name, amount: fee, sentBy: `System (${by})` }), type: "income" },
  };
  const wagePath = `${financePath(fromClub)}/recurring/${wageRecordKey(playerId)}`;
  if ((await get(ref(db, wagePath))).val()?.status === "active") writes[`${wagePath}/status`] = "cancelled";
  return writes;
}

// Use a buy-back clause: no approval needed, the price is fixed, only a wage has to be agreed.
export async function exerciseBuyBack(club, holder, playerId, wage) {
  const player = (await get(ref(db, `${squadPath(holder)}/${playerId}`))).val();
  if (!player || player.buyBack?.club !== club) return "This buy-back clause no longer applies.";
  if (player.loanStatus) return "He is on loan. Try again when the loan ends.";
  if (isExpired(player)) return "His contract has expired, so he is no longer at that club.";
  const min = Number(player.wagePerSeason) || 1;
  if (!(wage >= min)) return `Offer a wage of at least €${min.toLocaleString("en-US")}.`;
  const price = Number(player.buyBack.price);
  const { balance, players } = await getWageBudgetInfo(club);
  if (!freeSlot(players)) return "Your squad has no empty slot.";
  if (!checkTransferFits(balance, price).ok) return "The buy-back price is more than your transfer budget.";
  const fit = checkWageFits(balance - price, players, wage);
  if (!fit.ok) return fit.message;
  await update(ref(db), await transferWrites({ fromClub: holder, toClub: club, playerId, player, fee: price, wage, by: "Buy-back Clause" }));
  return "";
}
