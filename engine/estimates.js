// Owner's estimated tax tracker (1040-ES): are they ahead or behind?
//
// Simplified 1040 projection for a single-member S-corp owner:
//   AGI = W-2 wages (+ health insurance) + K-1 ordinary income + other household income
//   taxable = AGI - standard deduction - QBI deduction (20% of K-1, capped at 20% of taxable income)
//   tax = regular brackets - credits entered by hand
// No self-employment tax on S-corp K-1 income. Above the QBI threshold the SSTB/wage limits
// can apply, so the result is flagged for review instead of guessed.

import { getTables } from './taxTables.js';
import { r2 } from './paycheck.js';
import { ymd, rollForward } from './calendar.js';

export function bracketTax(taxable, starts) {
  let tax = 0;
  const rates = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];
  for (let i = 0; i < starts.length; i++) {
    const lo = starts[i];
    const hi = i + 1 < starts.length ? starts[i + 1] : Infinity;
    if (taxable > lo) tax += (Math.min(taxable, hi) - lo) * rates[i];
  }
  return r2(tax);
}

export function estimatedTaxDueDates(year) {
  return [
    { n: 1, dueDate: rollForward(ymd(year, 4, 15)) },
    { n: 2, dueDate: rollForward(ymd(year, 6, 15)) },
    { n: 3, dueDate: rollForward(ymd(year, 9, 15)) },
    { n: 4, dueDate: rollForward(ymd(year + 1, 1, 15)) },
  ];
}

/** Projected federal income tax for the year. */
export function projectOwnerTax({ year, filingStatus = 'single', wages = 0, k1Income = 0, otherIncome = 0, credits = 0, taxOverrides }) {
  const t = getTables(year, taxOverrides);
  const fs = t.brackets[filingStatus] ? filingStatus : 'single';
  const agi = r2(wages + k1Income + otherIncome);
  const beforeQbi = Math.max(0, agi - t.stdDeduction[fs]);
  const qbi = r2(Math.max(0, Math.min(0.2 * Math.max(0, k1Income), 0.2 * beforeQbi)));
  const taxable = r2(Math.max(0, beforeQbi - qbi));
  const tax = r2(Math.max(0, bracketTax(taxable, t.brackets[fs]) - credits));
  const flags = [];
  if (beforeQbi > t.qbiThreshold[fs]) flags.push('Taxable income is above the QBI threshold. The specified-service and W-2 wage limits may cut the QBI deduction; review by hand.');
  if (wages > t.addlMedicareThreshold) flags.push('Wages are over $200,000, so Additional Medicare Tax applies; check Form 8959.');
  return { agi, standardDeduction: t.stdDeduction[fs], qbiDeduction: qbi, taxable, tax, flags };
}

/**
 * @param {object} p
 * @param {number} p.year
 * @param {string} p.asOf                today, ISO date
 * @param {object} p.projection          from projectOwnerTax
 * @param {number|null} p.priorYearTax   total tax on last year's return (line 24 of the 1040)
 * @param {number|null} p.priorYearAgi
 * @param {string} p.filingStatus
 * @param {number} p.withholdingAnnual   federal tax withheld from the owner's wages for the full year (paid + planned)
 * @param {number} p.otherWithholding    other household withholding for the year (spouse W-2, etc.)
 * @param {Array<{date:string, amount:number}>} p.payments  1040-ES payments made for this tax year
 * @param {number} p.paychecksLeft       for the extra-withholding suggestion
 */
export function estimatedTaxStatus({ year, asOf, projection, priorYearTax = null, priorYearAgi = null, filingStatus = 'single', withholdingAnnual = 0, otherWithholding = 0, payments = [], paychecksLeft = 0, taxOverrides }) {
  const t = getTables(year, taxOverrides);
  const currentYearRequired = r2(projection.tax * 0.9);
  let safeHarbor = null;
  if (priorYearTax !== null && priorYearTax !== undefined && priorYearTax !== '') {
    const limit = filingStatus === 'mfs' ? t.safeHarborHighAgi / 2 : t.safeHarborHighAgi;
    safeHarbor = r2(Number(priorYearTax) * (Number(priorYearAgi) > limit ? 1.1 : 1.0));
  }
  const requiredAnnual = safeHarbor === null ? currentYearRequired : Math.min(currentYearRequired, safeHarbor);
  const method = safeHarbor !== null && safeHarbor <= currentYearRequired ? `prior-year safe harbor (${Number(priorYearAgi) > t.safeHarborHighAgi ? '110%' : '100%'} of last year's tax)` : '90% of this year\'s projected tax';
  const withholding = r2(withholdingAnnual + otherWithholding);

  const dues = estimatedTaxDueDates(year);
  const installments = dues.map(({ n, dueDate }) => {
    const required = r2(requiredAnnual * n / 4);
    const withheldCredit = r2(withholding * n / 4); // withholding counts as paid evenly through the year
    const paid = r2(payments.filter((p) => p.date <= dueDate).reduce((s, p) => s + Number(p.amount), 0));
    const position = r2(withheldCredit + paid - required);
    return { n, dueDate, required, withheldCredit, estPaid: paid, position };
  });

  const next = installments.find((i) => i.dueDate >= asOf) || null;
  const last = [...installments].reverse().find((i) => i.dueDate < asOf) || null;
  const totalPaid = r2(payments.reduce((s, p) => s + Number(p.amount), 0));
  const yearGap = r2(requiredAnnual - withholding - totalPaid);
  let recommendedNext = 0;
  if (next) {
    const paidSoFar = r2(payments.filter((p) => p.date <= asOf).reduce((s, p) => s + Number(p.amount), 0));
    recommendedNext = r2(Math.max(0, next.required - next.withheldCredit - paidSoFar));
  }
  const status = next ? next : last;
  const positionNow = last ? last.position : 0;
  return {
    year, asOf, projectedTax: projection.tax, requiredAnnual: r2(requiredAnnual), method,
    safeHarbor, currentYearRequired, withholding, totalPaid,
    installments,
    lastDue: last, nextDue: next,
    // ahead (+) or behind (-) as of the most recent due date that has passed
    position: positionNow,
    label: !last ? 'No installment due yet' : positionNow >= 0 ? `Ahead $${Math.round(positionNow).toLocaleString()}` : `Behind $${Math.round(-positionNow).toLocaleString()}`,
    recommendedNext,
    remainingForYear: Math.max(0, yearGap),
    extraWithholdingPerPaycheck: paychecksLeft > 0 ? r2(Math.max(0, yearGap) / paychecksLeft) : null,
    flags: projection.flags,
    status,
  };
}
