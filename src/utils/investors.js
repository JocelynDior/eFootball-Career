export const INVESTORS = "career_investors";

export const money = n => `${n < 0 ? "-" : ""}€${Math.abs(Number(n) || 0).toLocaleString("en-US")}`;

// Total capital = money in minus money out, so it always matches the history.
export function capitalOf(investor) {
  return Object.values(investor?.transactions || {}).reduce(
    (sum, t) => sum + (t.type === "income" ? 1 : -1) * (Number(t.amount) || 0), 0);
}
