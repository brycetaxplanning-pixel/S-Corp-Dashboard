// Wage planner: how much salary to run so that, over the year, wages = wagePct x profit
// (40% by default) and the rest comes out as distributions.

import { getTables } from './taxTables.js';
import { r2 } from './paycheck.js';

/** Employer payroll tax cost on a full year of wages. */
export function employerTaxOnAnnualWages(wages, { year, rt6Rate, taxOverrides } = {}) {
  const t = getTables(year, taxOverrides);
  const rate = rt6Rate ?? t.flRt6NewEmployerRate;
  const ss = Math.min(wages, t.ssWageBase) * t.ssRate;
  const med = wages * t.medicareRate;
  const futa = Math.min(wages, t.futaWageBase) * t.futaRate;
  const rt6 = Math.min(wages, t.flRt6WageBase) * rate;
  return r2(ss + med + futa + rt6);
}

/**
 * @param {object} p
 * @param {number} p.projectedProfit  full-year profit BEFORE owner wages and employer payroll taxes
 * @param {number} p.wagePct          0.40 = 40% wages / 60% distributions
 * @param {number} p.ytdWages         wages already paid this year
 * @param {number} p.paychecksLeft    paychecks left this year, including the next one
 */
export function planWages({ year, projectedProfit, wagePct = 0.4, ytdWages = 0, paychecksLeft, rt6Rate, taxOverrides }) {
  const warnings = [];
  const profit = Number(projectedProfit) || 0;
  const pct = Number(wagePct);
  if (!(pct >= 0 && pct <= 1)) throw new Error('wagePct must be between 0 and 1');
  const annualTarget = r2(Math.max(0, profit * pct));
  const remaining = r2(Math.max(0, annualTarget - ytdWages));
  let perPaycheck = 0;
  if (paychecksLeft > 0) {
    perPaycheck = paychecksLeft === 1 ? remaining : Math.round(remaining / paychecksLeft);
  }
  const employerTaxes = employerTaxOnAnnualWages(annualTarget, { year, rt6Rate, taxOverrides });
  const distributions = r2(Math.max(0, profit - annualTarget - employerTaxes));

  if (profit <= 0) warnings.push('No profit projected yet, so no wages are planned. Check the books or enter a manual profit estimate.');
  if (pct < 0.3) warnings.push(`Wages are set to ${Math.round(pct * 100)}% of profit. Make sure that is still reasonable pay for the work the owner does.`);
  if (ytdWages > annualTarget && profit > 0) warnings.push('Wages paid so far already exceed this year\'s target, so the remaining paychecks are $0. Profit may have dropped; review the projection.');

  return { year, projectedProfit: r2(profit), wagePct: pct, annualTarget, ytdWages: r2(ytdWages), remaining, paychecksLeft, perPaycheck, employerTaxes, distributions, warnings };
}

// ---------- Books → projected profit ----------

/**
 * Chart of accounts. `kind`:
 *   income / expense  count toward profit
 *   excluded          ignored for the 40/60 profit figure (owner payroll, payroll taxes,
 *                     distributions, transfers, owner contributions, loans, estimated tax payments)
 */
export const CATEGORIES = [
  { code: 'sales', name: 'Sales / service income', kind: 'income' },
  { code: 'other_income', name: 'Other income (interest, refunds)', kind: 'income' },
  { code: 'advertising', name: 'Advertising & marketing', kind: 'expense' },
  { code: 'auto', name: 'Car & truck / gas / tolls', kind: 'expense' },
  { code: 'bank_fees', name: 'Bank & merchant fees', kind: 'expense' },
  { code: 'contractors', name: 'Contract labor', kind: 'expense' },
  { code: 'insurance', name: 'Insurance (business)', kind: 'expense' },
  { code: 'health_ins', name: 'Owner health insurance (2% shareholder)', kind: 'expense' },
  { code: 'meals', name: 'Meals (50%)', kind: 'expense' },
  { code: 'office', name: 'Office supplies & software', kind: 'expense' },
  { code: 'phone', name: 'Phone & internet', kind: 'expense' },
  { code: 'professional', name: 'Legal & professional fees', kind: 'expense' },
  { code: 'rent', name: 'Rent', kind: 'expense' },
  { code: 'equipment', name: 'Equipment & tools', kind: 'expense' },
  { code: 'materials', name: 'Materials / cost of goods', kind: 'expense' },
  { code: 'travel', name: 'Travel', kind: 'expense' },
  { code: 'other_expense', name: 'Other expense', kind: 'expense' },
  { code: 'payroll_wages', name: 'Owner payroll (net pay)', kind: 'excluded' },
  { code: 'payroll_taxes', name: 'Payroll tax deposits (EFTPS / RT-6)', kind: 'excluded' },
  { code: 'distribution', name: 'Owner distribution', kind: 'excluded' },
  { code: 'owner_contribution', name: 'Owner contribution', kind: 'excluded' },
  { code: 'est_tax', name: 'Owner estimated tax (1040-ES)', kind: 'excluded' },
  { code: 'transfer', name: 'Transfer between own accounts', kind: 'excluded' },
  { code: 'loan', name: 'Loan proceeds / principal', kind: 'excluded' },
  { code: 'uncategorized', name: 'Uncategorized (needs review)', kind: 'excluded' },
];
const KIND = Object.fromEntries(CATEGORIES.map((c) => [c.code, c.kind]));

/** Profit and loss from transactions. Amounts: positive = money in, negative = money out. */
export function profitAndLoss(transactions) {
  const byCategory = {};
  let income = 0, expense = 0, uncategorized = 0;
  for (const t of transactions) {
    const kind = KIND[t.category] || 'excluded';
    byCategory[t.category] = r2((byCategory[t.category] || 0) + t.amount);
    if (t.category === 'uncategorized' || !t.category) uncategorized++;
    if (kind === 'income') income += t.amount;
    else if (kind === 'expense') expense += -t.amount;
  }
  // Meals are 50% deductible.
  const mealsAdj = byCategory.meals ? r2(-byCategory.meals * 0.5) : 0;
  return { income: r2(income), expense: r2(expense - mealsAdj), net: r2(income - (expense - mealsAdj)), byCategory, uncategorized };
}

/**
 * Projected full-year profit. A manual estimate wins; otherwise year-to-date profit from the
 * closed months is scaled to 12 months.
 */
export function projectProfit({ transactions = [], monthsClosed = 0, manualEstimate = null }) {
  if (manualEstimate !== null && manualEstimate !== undefined && manualEstimate !== '') {
    return { projected: r2(Number(manualEstimate)), basis: 'manual estimate' };
  }
  if (!monthsClosed) return { projected: 0, basis: 'no closed months yet' };
  const pl = profitAndLoss(transactions);
  return { projected: r2((pl.net * 12) / monthsClosed), basis: `${monthsClosed} closed month(s) scaled to 12`, ytd: pl };
}
