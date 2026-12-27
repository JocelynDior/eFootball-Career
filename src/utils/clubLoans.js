import { db, PATHS } from "../firebase";
import { ref, get, update } from "firebase/database";

const ALL_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function ymd(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function txDateFields(d) {
  return { month: ALL_MONTHS[d.getMonth()], monthIndex: d.getMonth(), year: d.getFullYear() };
}

// Due date of installment k (1-based): start date + k periods
export function addLoanPeriod(start, k, frequency) {
  const d = new Date(start);
  if (frequency === "day") {
    d.setDate(d.getDate() + k);
  } else if (frequency === "week") {
    d.setDate(d.getDate() + 7 * k);
  } else {
    const day = start.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + k);
    const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, daysInMonth));
  }
  d.setHours(0, 0, 0, 0);
  return d;
}

export function loanFrequencyLabel(frequency) {
  return frequency === "day" ? "day" : frequency === "week" ? "week" : "month";
}

export function getLoanStats(loan) {
  const n = Math.max(1, Math.floor(Number(loan.installments)) || 1);
  const repay = Number(loan.repayAmount) || 0;
  const amount = Number(loan.amount) || 0;
  const paid = Object.keys(loan.processedDates || {}).length;
  const per = round2(repay / n);
  const repaid = paid >= n ? repay : round2(per * paid);
  return { n, repay, amount, paid, per, repaid, interest: round2(repay - amount) };
}

// Runs on page load. For every active loan involving this club, pays each
// installment that has come due — borrower expense + lender income are written
// in ONE multi-path update, and the installment is marked in processedDates on
// the shared loan record. Transaction keys are deterministic, so even if both
// managers load the page at the same moment nothing is ever charged twice.
export async function processClubLoanInstallments(team) {
  if (!team) return;
  try {
    const snap = await get(ref(db, PATHS.clubLoans));
    const all = snap.val();
    if (!all) return;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (const [id, loan] of Object.entries(all)) {
      if (loan.status !== "active") continue;
      if (loan.borrowerClub !== team && loan.lenderClub !== team) continue;

      const { n, repay, per } = getLoanStats(loan);
      const processed = loan.processedDates || {};
      const startDate = new Date(loan.startTs || loan.acceptedAt || Date.now());
      startDate.setHours(0, 0, 0, 0);

      const updates = {};
      let paidCount = Object.keys(processed).length;

      for (let k = 1; k <= n; k++) {
        if (processed[`i${k}`]) continue;
        const due = addLoanPeriod(startDate, k, loan.frequency);
        if (due > today) break;

        const amount = k === n ? round2(repay - per * (n - 1)) : per;
        const dateStr = ymd(due);
        const common = {
          amount,
          ...txDateFields(due),
          createdAt: due.getTime(),
          debitDate: dateStr,
          loanId: id,
          installment: k,
          sentBy: "System (Club Loan)",
        };

        updates[`${PATHS.clubLoans}/${id}/processedDates/i${k}`] = dateStr;
        updates[`career_team_management/${loan.borrowerClub}/finance/transactions/loan_${id}_${k}_b`] = {
          ...common,
          type: "expense",
          category: "Loan Repayments",
          source: `Loan repayment ${k}/${n} · ${loan.lenderClub}`,
          receivedBy: loan.lenderClub,
        };
        const lenderPath = loan.lenderInvestorId
          ? `career_investors/${loan.lenderInvestorId}/transactions/loan_${id}_${k}_l`
          : `career_team_management/${loan.lenderClub}/finance/transactions/loan_${id}_${k}_l`;
        updates[lenderPath] = {
          ...common,
          type: "income",
          category: "Loan Repayments",
          source: `Loan repayment ${k}/${n} · ${loan.borrowerClub}`,
          receivedBy: loan.lenderClub,
        };
        paidCount++;
      }

      if (Object.keys(updates).length === 0) continue;
      if (paidCount >= n) {
        updates[`${PATHS.clubLoans}/${id}/status`] = "completed";
        updates[`${PATHS.clubLoans}/${id}/completedAt`] = Date.now();
      }
      await update(ref(db), updates);
    }
  } catch (e) {
    console.error("Club loan installment error:", e);
  }
}

// What a club still owes: unpaid loans plus any negative balance.
export function clubDebt(loans, team, balance) {
  const unpaid = Object.values(loans || {})
    .filter((l) => l.status === "active" && l.borrowerClub === team)
    .reduce((sum, l) => { const x = getLoanStats(l); return sum + Math.max(0, x.repay - x.repaid); }, 0);
  return round2(unpaid + Math.max(0, -(Number(balance) || 0)));
}
