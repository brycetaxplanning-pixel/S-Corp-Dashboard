// One paycheck: federal income tax withholding (Pub 15-T Worksheet 1A), FICA, FUTA and
// Florida reemployment tax (RT-6).

import { getTables } from './taxTables.js';

export const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const WH_STATUS = { single: 'single', mfs: 'single', mfj: 'mfj', hoh: 'hoh' };

export const DEFAULT_W4 = { filingStatus: 'single', step2: false, step3: 0, step4a: 0, step4b: 0, step4c: 0 };

/**
 * Worksheet 1A, Percentage Method Tables for Automated Payroll Systems, 2020-or-later Form W-4.
 * Returns the federal income tax to withhold this pay period, rounded to cents.
 */
export function federalWithholding({ taxableWages, periodsPerYear, w4 = DEFAULT_W4, tables }) {
  const fs = WH_STATUS[w4.filingStatus] || 'single';
  // Step 1
  const annual = taxableWages * periodsPerYear; // 1c
  const line1e = annual + (Number(w4.step4a) || 0);
  const line1g = w4.step2 ? 0 : (fs === 'mfj' ? 12900 : 8600);
  const adjusted = Math.max(0, line1e - ((Number(w4.step4b) || 0) + line1g)); // 1i
  // Step 2
  const table = (w4.step2 ? tables.withholding.step2 : tables.withholding.standard)[fs];
  let row = table[0];
  for (const r of table) if (adjusted >= r.atLeast) row = r;
  const annualTentative = row.base + (adjusted - row.atLeast) * row.rate; // 2g
  const tentative = annualTentative / periodsPerYear; // 2h
  // Step 3
  const credits = (Number(w4.step3) || 0) / periodsPerYear; // 3b
  const afterCredits = Math.max(0, tentative - credits); // 3c
  // Step 4
  return r2(afterCredits + (Number(w4.step4c) || 0)); // 4b
}

export const EMPTY_YTD = { gross: 0, ssWages: 0, medicareWages: 0, futaWages: 0, rt6Wages: 0 };

/**
 * Calculates every amount on one paycheck for a single-member S-corp owner.
 * @param {object} p
 * @param {number} p.year            year the wages are PAID (sets the tax tables)
 * @param {number} p.gross           gross wages this paycheck
 * @param {number} p.periodsPerYear  52, 26, 24 or 12
 * @param {object} p.w4              owner's Form W-4 answers
 * @param {object} p.ytd             year-to-date totals BEFORE this paycheck
 * @param {number} p.rt6Rate         Florida reemployment tax rate (0.027 for new employers)
 * @param {number} p.healthInsurance 2%-shareholder health premiums paid by the company this period.
 *                                   Taxable for income tax (W-2 box 1), not subject to FICA or FUTA/RT-6
 *                                   when paid under a plan. Not part of net pay.
 */
export function computePaycheck({ year, gross, periodsPerYear, w4 = DEFAULT_W4, ytd = EMPTY_YTD, rt6Rate, healthInsurance = 0, taxOverrides }) {
  const t = getTables(year, taxOverrides);
  gross = r2(Number(gross) || 0);
  healthInsurance = r2(Number(healthInsurance) || 0);
  const y = { ...EMPTY_YTD, ...ytd };
  const rate = rt6Rate ?? t.flRt6NewEmployerRate;

  const fitWages = r2(gross + healthInsurance);
  const fit = federalWithholding({ taxableWages: fitWages, periodsPerYear, w4, tables: t });

  const ssWages = r2(Math.min(gross, Math.max(0, t.ssWageBase - y.ssWages)));
  const ssEe = r2(ssWages * t.ssRate);
  const ssEr = r2(ssWages * t.ssRate);

  const medicareWages = gross;
  const medEe = r2(medicareWages * t.medicareRate);
  const medEr = r2(medicareWages * t.medicareRate);
  const over = (x) => Math.max(0, x - t.addlMedicareThreshold);
  const addlMedicareWages = r2(over(y.medicareWages + gross) - over(y.medicareWages));
  const addlMed = r2(addlMedicareWages * t.addlMedicareRate);

  const futaWages = r2(Math.min(gross, Math.max(0, t.futaWageBase - y.futaWages)));
  const futa = r2(futaWages * t.futaRate);
  const rt6Wages = r2(Math.min(gross, Math.max(0, t.flRt6WageBase - y.rt6Wages)));
  const rt6 = r2(rt6Wages * rate);

  const employeeTaxes = r2(fit + ssEe + medEe + addlMed);
  const net = r2(gross - employeeTaxes);
  const employerTaxes = r2(ssEr + medEr + futa + rt6);
  // Amount that counts toward the federal deposit (Form 941) liability.
  const liability941 = r2(fit + ssEe + ssEr + medEe + medEr + addlMed);

  return {
    year, gross, healthInsurance, periodsPerYear,
    fitWages, fit,
    ssWages, ssEe, ssEr,
    medicareWages, medEe, medEr,
    addlMedicareWages, addlMed,
    futaWages, futa,
    rt6Wages, rt6, rt6Rate: rate,
    employeeTaxes, employerTaxes, net, liability941,
    totalCost: r2(gross + employerTaxes),
    provisionalTables: !t.withholdingOfficial,
    ytdAfter: {
      gross: r2(y.gross + gross),
      ssWages: r2(y.ssWages + ssWages),
      medicareWages: r2(y.medicareWages + medicareWages),
      futaWages: r2(y.futaWages + futaWages),
      rt6Wages: r2(y.rt6Wages + rt6Wages),
    },
  };
}

/** Year-to-date totals from saved paychecks (paid before `beforeDate`, same year). */
export function ytdFrom(payruns, year, beforeDate) {
  const y = { ...EMPTY_YTD };
  for (const p of payruns) {
    if (p.year !== year) continue;
    if (beforeDate && p.payDate >= beforeDate) continue;
    y.gross += p.gross; y.ssWages += p.ssWages; y.medicareWages += p.medicareWages;
    y.futaWages += p.futaWages; y.rt6Wages += p.rt6Wages;
  }
  for (const k of Object.keys(y)) y[k] = r2(y[k]);
  return y;
}
