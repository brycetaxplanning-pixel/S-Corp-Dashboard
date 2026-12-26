// Federal deposit schedule for Form 941 taxes (Pub. 15, section 11).
// Every client is either:
//   - "with_return": quarter liability under $2,500 (current OR prior quarter), so pay with the 941, or
//   - "monthly": monthly schedule depositor (lookback total $50,000 or less), due the 15th of next month.
// Semiweekly depositors are not supported. If a lookback total is over $50,000, the
// schedule says so in `warnings` so you can handle it.

import { ymd, rollForward, monthOf, quarterOf, yearOf, lastDayOfMonth } from './calendar.js';
import { getTables } from './taxTables.js';
import { r2 } from './paycheck.js';

export function form941DueDate(year, quarter) {
  if (quarter === 4) return rollForward(ymd(year + 1, 1, 31));
  const m = quarter * 3 + 1;
  return rollForward(ymd(year, m, lastDayOfMonth(year, m)));
}

export function monthlyDepositDueDate(year, month) {
  return month === 12 ? rollForward(ymd(year + 1, 1, 15)) : rollForward(ymd(year, month + 1, 15));
}

/**
 * @param {object} p
 * @param {number} p.year
 * @param {number} p.quarter 1-4
 * @param {Array<{payDate:string, liability941:number}>} p.payruns  paid AND planned paychecks for the year
 * @param {number|null} p.priorQuarterLiability  941 liability of the previous quarter (null = unknown)
 * @param {boolean} p.usePriorQuarterRule  allow "prior quarter under $2,500" to qualify (default true)
 * @param {number} p.lookbackTotal  liability in the lookback period (Jul 1 two years ago - Jun 30 last year)
 */
export function depositSchedule({ year, quarter, payruns, priorQuarterLiability = null, usePriorQuarterRule = true, lookbackTotal = 0, taxOverrides, forceMonthly = false }) {
  const t = getTables(year, taxOverrides);
  const inQuarter = payruns.filter((p) => yearOf(p.payDate) === year && quarterOf(p.payDate) === quarter);
  const months = [1, 2, 3].map((i) => (quarter - 1) * 3 + i).map((month) => {
    const liability = r2(inQuarter.filter((p) => monthOf(p.payDate) === month).reduce((s, p) => s + p.liability941, 0));
    return { month, liability, dueDate: monthlyDepositDueDate(year, month) };
  });
  const quarterTotal = r2(months.reduce((s, m) => s + m.liability, 0));
  const warnings = [];
  if (lookbackTotal > t.monthlyDepositorLookbackLimit) {
    warnings.push(`Lookback total $${lookbackTotal.toLocaleString()} is over $50,000, which makes this client a SEMIWEEKLY depositor. This app only builds monthly schedules, so set the deposit dates by hand.`);
  }
  const currentUnder = quarterTotal < t.depositPayWithReturnLimit;
  const priorUnder = usePriorQuarterRule && priorQuarterLiability !== null && priorQuarterLiability < t.depositPayWithReturnLimit;
  const due941 = form941DueDate(year, quarter);
  if (!forceMonthly && (currentUnder || priorUnder)) {
    return {
      year, quarter, method: 'with_return', quarterTotal, months,
      deposits: quarterTotal > 0 ? [{ period: `${year}-Q${quarter}`, amount: quarterTotal, dueDate: due941 }] : [],
      reason: currentUnder
        ? `This quarter's tax ($${quarterTotal.toFixed(2)}) is under $2,500, so it can be paid with the 941 by ${due941}.`
        : `Last quarter's tax ($${Number(priorQuarterLiability).toFixed(2)}) was under $2,500, so this quarter can be paid with the 941 by ${due941}.`,
      warnings,
    };
  }
  return {
    year, quarter, method: 'monthly', quarterTotal, months,
    deposits: months.filter((m) => forceMonthly || m.liability > 0).map((m) => ({ period: `${year}-${String(m.month).padStart(2, '0')}`, amount: m.liability, dueDate: m.dueDate })),
    reason: forceMonthly ? 'Set as a monthly depositor: each month\'s tax is deposited through EFTPS by the 15th of the next month.' : `This quarter's tax ($${quarterTotal.toFixed(2)}) is $2,500 or more, so each month's tax is deposited through EFTPS by the 15th of the next month (monthly depositor, lookback under $50,000).`,
    warnings,
  };
}

/** FUTA deposits: due the last day of the month after any quarter where undeposited FUTA tops $500. */
export function futaDeposits({ year, payruns, taxOverrides }) {
  const t = getTables(year, taxOverrides);
  const out = [];
  let carried = 0;
  for (let q = 1; q <= 4; q++) {
    const qFuta = payruns.filter((p) => yearOf(p.payDate) === year && quarterOf(p.payDate) === q).reduce((s, p) => s + (p.futa || 0), 0);
    carried = r2(carried + qFuta);
    if (carried > t.futaDepositThreshold) {
      out.push({ period: `${year}-Q${q}`, amount: carried, dueDate: form941DueDate(year, q) });
      carried = 0;
    }
  }
  return { deposits: out, payWith940: carried };
}
