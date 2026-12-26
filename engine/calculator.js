// Payroll calculator for a single-owner S-corp.
// Enter either the gross wages for this paycheck or the total amount to take out of the
// business bank account. Federal income tax withholding is set so that, by the last paycheck
// of the year, the owner has had their whole projected federal income tax withheld, plus a cushion (5% by default)
// (wages + K-1 profit, standard deduction, QBI, the year's brackets). It is never less than
// the IRS Pub 15-T table amount for the owner's W-4. Anything above the table amount is the
// extra to put on W-4 Step 4(c).
import { getTables } from './taxTables.js';
import { computePaycheck, r2, DEFAULT_W4, EMPTY_YTD } from './paycheck.js';
import { employerTaxOnAnnualWages } from './planner.js';
import { projectOwnerTax } from './estimates.js';

/** Company cost of a paycheck: gross wages plus employer Social Security, Medicare, FUTA and RT-6. */
function totalOut({ year, gross, periodsPerYear, w4, ytd, rt6Rate, taxOverrides }) {
  return computePaycheck({ year, gross, periodsPerYear, w4, ytd, rt6Rate, taxOverrides }).totalCost;
}

/**
 * Largest gross (to the cent) whose total cost to the company is no more than `total`.
 * Total cost only goes up as gross goes up, so a binary search on whole cents finds it.
 */
export function grossFromTotal({ year, total, periodsPerYear, w4 = DEFAULT_W4, ytd = EMPTY_YTD, rt6Rate, taxOverrides }) {
  const target = Math.round((Number(total) || 0) * 100);
  if (target <= 0) return 0;
  let lo = 0, hi = target; // gross can never exceed the total
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const cost = Math.round(totalOut({ year, gross: mid / 100, periodsPerYear, w4, ytd, rt6Rate, taxOverrides }) * 100);
    if (cost <= target) lo = mid; else hi = mid - 1;
  }
  return lo / 100;
}

/**
 * @param {object} p
 * @param {number} p.year
 * @param {'gross'|'total'} p.mode     what `amount` means
 * @param {number} p.amount            gross wages, or total out of the business account
 * @param {number} p.periodsPerYear
 * @param {object} p.w4
 * @param {object} p.ytd               year-to-date wages BEFORE this paycheck { gross, ssWages, medicareWages, futaWages, rt6Wages }
 * @param {number} p.fitWithheldYtd    federal income tax already withheld this year
 * @param {number} p.paychecksLeft     paychecks left this year INCLUDING this one
 * @param {number} p.profit            full-year business profit before owner wages and employer payroll taxes
 * @param {number} p.rt6Rate
 * @param {string} p.filingStatus
 * @param {number} p.otherIncome
 * @param {number} p.credits
 */
export function payrollCalc({ year, mode = 'gross', amount, periodsPerYear, w4 = DEFAULT_W4, ytd = EMPTY_YTD, fitWithheldYtd = 0, paychecksLeft = 1, profit = 0, rt6Rate, filingStatus = 'single', otherIncome = 0, credits = 0, cushion = 0.05, fitOverride = null, taxOverrides }) {
  const t = getTables(year, taxOverrides);
  if (rt6Rate !== undefined && rt6Rate !== null && !(Number(rt6Rate) >= 0 && Number(rt6Rate) <= 0.054)) {
    throw new Error(`RT-6 rate ${rt6Rate} is outside Florida's 0%–5.4% range. Enter it as a decimal (2.7% = 0.027).`);
  }
  if (!['single', 'mfj', 'hoh', 'mfs'].includes(filingStatus)) throw new Error(`Unknown filing status "${filingStatus}".`);
  const y = { ...EMPTY_YTD, ...ytd };
  const left = Math.max(1, Math.floor(Number(paychecksLeft) || 1));
  const gross = mode === 'total'
    ? grossFromTotal({ year, total: amount, periodsPerYear, w4, ytd: y, rt6Rate, taxOverrides })
    : r2(Math.max(0, Number(amount) || 0));
  const pc = computePaycheck({ year, gross, periodsPerYear, w4, ytd: y, rt6Rate, taxOverrides });

  // Full-year picture, assuming this paycheck repeats for the rest of the year.
  const annualWages = r2(y.gross + gross * left);
  const employerAnnual = employerTaxOnAnnualWages(annualWages, { year, rt6Rate, taxOverrides });
  const k1 = r2(Math.max(0, (Number(profit) || 0) - annualWages - employerAnnual));
  const projection = projectOwnerTax({ year, filingStatus, wages: annualWages, k1Income: k1, otherIncome, credits, taxOverrides });

  // Withholding: spread what's still owed over the paychecks left, never below the IRS table amount,
  // and never more than what's left of the paycheck after Social Security and Medicare.
  // Aim a little over the projected tax (default 5%) so the owner ends with a small refund, not a balance due.
  const goal = r2(projection.tax * (1 + (Number(cushion) || 0)));
  const stillOwed = Math.max(0, r2(goal - (Number(fitWithheldYtd) || 0)));
  const room = r2(gross - pc.ssEe - pc.medEe - pc.addlMed);
  const target = r2(stillOwed / left);
  const override = fitOverride === null || fitOverride === undefined || fitOverride === '' ? null : Math.max(0, Number(fitOverride) || 0);
  const fit = override !== null ? r2(Math.min(override, Math.max(0, room))) : r2(Math.min(Math.max(pc.fit, target), Math.max(0, room)));
  const extra = r2(Math.max(0, fit - pc.fit));
  const short = override !== null ? 0 : r2(Math.max(0, target - fit)); // can't be withheld because the paycheck is too small

  const net = r2(gross - fit - pc.ssEe - pc.medEe - pc.addlMed);
  const toIrs = r2(fit + pc.ssEe + pc.ssEr + pc.medEe + pc.medEr + pc.addlMed); // EFTPS deposit (Form 941)
  const total = r2(net + toIrs + pc.futa + pc.rt6);
  return {
    year, mode, gross, periodsPerYear, paychecksLeft: left,
    employee: { fit, fitTable: pc.fit, fitExtra: extra, fitManual: override !== null, fitBelowTable: r2(Math.max(0, pc.fit - fit)), fitAuto: r2(Math.min(Math.max(pc.fit, target), Math.max(0, room))), ssEe: pc.ssEe, medEe: pc.medEe, addlMed: pc.addlMed, net },
    employer: { ssEr: pc.ssEr, medEr: pc.medEr, futa: pc.futa, rt6: pc.rt6, rt6Rate: pc.rt6Rate, total: pc.employerTaxes },
    pay: { toOwner: net, toIrs, futa: pc.futa, toFlorida: pc.rt6, total },
    leftover: mode === 'total' ? r2((Number(amount) || 0) - total) : 0,
    year_: { goal, cushion: Number(cushion) || 0, wages: annualWages, employerTaxes: employerAnnual, k1, agi: projection.agi, standardDeduction: projection.standardDeduction, qbi: projection.qbiDeduction, taxable: projection.taxable, tax: projection.tax, withheldBefore: r2(Number(fitWithheldYtd) || 0), stillOwed, perCheckTarget: target, shortThisCheck: short, flags: projection.flags },
    provisionalTables: !t.withholdingOfficial,
  };
}
