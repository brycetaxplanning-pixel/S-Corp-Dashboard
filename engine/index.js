export * from './taxTables.js';
export * from './calendar.js';
export * from './paycheck.js';
export * from './planner.js';
export * from './deposits.js';
export * from './forms.js';
export * from './estimates.js';
export * from './obligations.js';

import { computePaycheck, ytdFrom, r2 } from './paycheck.js';
import { clientPayDates } from './obligations.js';
import { PERIODS_PER_YEAR } from './calendar.js';

/**
 * Saved paychecks plus planned ones for the rest of the year, so deposits, deadlines and
 * the estimated-tax tracker can look ahead. Planned paychecks use the wage plan's amount and
 * the remaining-balance catch-up on the last one.
 */
export function simulateYear({ client, year, savedPayruns = [], annualTarget }) {
  const saved = savedPayruns.filter((p) => p.year === year).sort((a, b) => a.payDate.localeCompare(b.payDate));
  const savedDates = new Set(saved.map((p) => p.payDate));
  const periods = PERIODS_PER_YEAR[client.payFrequency];
  if (!periods) return [...saved];
  const future = clientPayDates(client, year).filter((p) => !savedDates.has(p.payDate) && (!saved.length || p.payDate > saved[saved.length - 1].payDate));
  const all = [...saved];
  // Spread the year's 2% shareholder health insurance over the actual paydays (53 in some weekly years).
  const paydaysInYear = clientPayDates(client, year).length || 1;
  const hiPerCheck = r2((client.healthInsuranceAnnual || 0) / paydaysInYear);
  let hiLeft = r2((client.healthInsuranceAnnual || 0) - saved.reduce((s, p) => s + (p.healthInsurance || 0), 0));
  let paid = r2(saved.reduce((s, p) => s + p.gross, 0));
  future.forEach((p, i) => {
    const left = future.length - i;
    const remaining = Math.max(0, annualTarget - paid);
    const gross = left === 1 ? r2(remaining) : Math.round(remaining / left);
    const ytd = ytdFrom(all, year);
    const pc = computePaycheck({ year, gross, periodsPerYear: periods, w4: client.w4, ytd, rt6Rate: client.rt6Rate, healthInsurance: left === 1 ? Math.max(0, hiLeft) : Math.min(hiPerCheck, Math.max(0, hiLeft)) });
    hiLeft = r2(hiLeft - pc.healthInsurance);
    all.push({ ...pc, payDate: p.payDate, planned: true });
    paid = r2(paid + gross);
  });
  return all;
}
export * from './calculator.js';
