// ─────────────────────────────────────────────────────────────────────────
// Club budgets. One place for the rules, so every screen agrees.
//
//   Balance          = income − expense (the club's finance transactions, can be negative)
//   Transfer budget  = 70% of the balance  (buying, loans, auction bids)
//   Wage budget      = 30% of the balance  (the wages of the whole squad)
//   Remaining wage   = wage budget − the wages of every signed player (players on loan IN cost no wages)
//
// Nothing here is stored. Everything is calculated live from the balance and the
// squad, so it can never go out of date. Pure functions (no database calls), so any
// file can import them, including squadContracts.js, without a circular import.
// ─────────────────────────────────────────────────────────────────────────

export const TRANSFER_SHARE = 0.7;
export const WAGE_SHARE = 0.3;

export const INSUFFICIENT_TRANSFER_FUNDS_MESSAGE =
  "Insufficient funds, you do not have enough money to finance this deal";

const num = (v) => Number(v) || 0;
// Round to cents so floating-point noise (e.g. 84,999,999.99999999) never decides a check.
const cents = (v) => Math.round(num(v) * 100) / 100;

// A signed player is one whose contract has started and has not expired. Expired players
// have left the club, so their wage no longer counts. This is deliberately NOT limited to
// contracts created by the current signing system: any player with a contract.signedAt
// counts, including players signed before the daily wage records existed.
export function isSignedPlayer(p, now = Date.now()) {
  return !!p?.contract?.signedAt && now < num(p.contract.expiresAt);
}

export function transferBudget(balance) {
  return cents(num(balance) * TRANSFER_SHARE);
}

export function wageBudget(balance) {
  return cents(num(balance) * WAGE_SHARE);
}

// Wages per season of every signed player.
// A player on loan IN costs this club no wages (his own club pays them), so he is left out.
// A player on loan OUT still counts: his club still owes his wages.
export function signedWages(players, now = Date.now()) {
  return (players || []).filter((p) => isSignedPlayer(p, now) && p.loanStatus !== "in").reduce((sum, p) => sum + num(p.wagePerSeason), 0);
}

// Wage budget minus signed wages. Can be negative (the club is over its wage budget).
export function remainingWageBudget(balance, players, now = Date.now()) {
  return cents(wageBudget(balance) - signedWages(players, now));
}

// Everything the Squad page needs in one object.
export function budgetSummary(balance, players, now = Date.now()) {
  const budget = wageBudget(balance);
  const signed = signedWages(players, now);
  return {
    balance: num(balance),
    transferBudget: transferBudget(balance),
    wageBudget: budget,
    signedWages: signed,
    remainingWageBudget: cents(budget - signed),
  };
}

// Would signing a player on `wage` fit in what is left of the wage budget?
// `excludePlayerId` leaves that player's own current wage out of the signed total,
// so re-checking a player who is already counted does not count him twice.
export function checkWageFits(balance, players, wage, { excludePlayerId = null, now = Date.now() } = {}) {
  const list = excludePlayerId ? (players || []).filter((p) => p?.id !== excludePlayerId) : players;
  const remaining = remainingWageBudget(balance, list, now);
  const w = num(wage);
  if (w > remaining) {
    return {
      ok: false,
      remaining,
      message: `This wage is more than your remaining wage budget (€${Math.max(0, Math.floor(remaining)).toLocaleString("en-US")}).`,
    };
  }
  return { ok: true, remaining, message: "" };
}

// Would a deal costing `amount` fit in the transfer budget?
export function checkTransferFits(balance, amount) {
  const budget = transferBudget(balance);
  if (num(amount) > budget) {
    return { ok: false, budget, message: INSUFFICIENT_TRANSFER_FUNDS_MESSAGE };
  }
  return { ok: true, budget, message: "" };
}
