export const CLAUSE_HOURS = 48;

// Every new offer must be at least 5% above the leading one.
export const minimumBid = (leading) => Math.ceil((Number(leading) * 105) / 100);

// Best offer of each club, highest first; an earlier offer wins a tie.
export function rankedBids(bids) {
  const sorted = Object.values(bids || {}).sort((a, b) => b.wage - a.wage || a.at - b.at);
  return sorted.filter((bid, i) => sorted.findIndex((x) => x.team === bid.team) === i);
}
