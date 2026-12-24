// Filing worksheets built from saved paychecks: 941, 940, Florida RT-6, W-2 / W-3.
// These give the numbers to type into the e-file service, Florida DOR and SSA BSO.

import { getTables } from './taxTables.js';
import { r2 } from './paycheck.js';
import { quarterOf, yearOf, monthOf } from './calendar.js';
import { form941DueDate } from './deposits.js';

const sum = (rows, k) => r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
const inQuarter = (payruns, year, q) => payruns.filter((p) => yearOf(p.payDate) === year && quarterOf(p.payDate) === q);
const inYear = (payruns, year) => payruns.filter((p) => yearOf(p.payDate) === year);

/** Form 941 for one quarter. `depositsMade` = total federal deposits already made for the quarter. */
export function form941({ year, quarter, payruns, depositsMade = 0, scheduleMethod = 'monthly', taxOverrides }) {
  const t = getTables(year, taxOverrides);
  const rows = inQuarter(payruns, year, quarter);
  const line2 = sum(rows, 'fitWages');
  const line3 = sum(rows, 'fit');
  const ssWages = sum(rows, 'ssWages');
  const medWages = sum(rows, 'medicareWages');
  const addlWages = sum(rows, 'addlMedicareWages');
  const line5a2 = r2(ssWages * t.ssRate * 2);
  const line5c2 = r2(medWages * t.medicareRate * 2);
  const line5d2 = r2(addlWages * t.addlMedicareRate);
  const line5e = r2(line5a2 + line5c2 + line5d2);
  const line6 = r2(line3 + line5e);
  // Line 7: fractions-of-cents adjustment = what was actually withheld/owed per paycheck minus line 6.
  const actual = r2(sum(rows, 'fit') + sum(rows, 'ssEe') + sum(rows, 'ssEr') + sum(rows, 'medEe') + sum(rows, 'medEr') + sum(rows, 'addlMed'));
  const line7 = r2(actual - line6);
  const line10 = r2(line6 + line7);
  const line12 = line10; // no credits for these clients
  const line13 = r2(depositsMade);
  const balance = r2(line12 - line13);
  const months = [1, 2, 3].map((i) => {
    const m = (quarter - 1) * 3 + i;
    return r2(rows.filter((p) => monthOf(p.payDate) === m).reduce((s, p) => s + p.liability941, 0));
  });
  const lineNumberEmployees = rows.length ? 1 : 0; // pay period including March 12 / June 12 / Sept 12 / Dec 12
  return {
    form: '941', year, quarter, dueDate: form941DueDate(year, quarter), paychecks: rows.length,
    lines: {
      '1 Number of employees': lineNumberEmployees,
      '2 Wages, tips, and other compensation': line2,
      '3 Federal income tax withheld': line3,
      '5a col 1 Taxable social security wages': ssWages,
      '5a col 2 (x 0.124)': line5a2,
      '5c col 1 Taxable Medicare wages': medWages,
      '5c col 2 (x 0.029)': line5c2,
      '5d col 1 Wages subject to Additional Medicare withholding': addlWages,
      '5d col 2 (x 0.009)': line5d2,
      '5e Total social security and Medicare taxes': line5e,
      '6 Total taxes before adjustments': line6,
      '7 Current quarter adjustment for fractions of cents': line7,
      '10 Total taxes after adjustments': line10,
      '12 Total taxes after adjustments and nonrefundable credits': line12,
      '13 Total deposits for this quarter': line13,
      [balance >= 0 ? '14 Balance due' : '15 Overpayment']: Math.abs(balance),
    },
    line16: line12 < 2500 && scheduleMethod === 'with_return'
      ? { box: 'Line 12 under $2,500 (or prior-quarter rule): check the first box, no schedule needed' }
      : { box: 'Monthly schedule depositor: check the second box', month1: months[0], month2: months[1], month3: months[2], total: r2(months[0] + months[1] + months[2]) },
  };
}

/** Form 940 for the year. */
export function form940({ year, payruns, depositsMade = 0, taxOverrides }) {
  const t = getTables(year, taxOverrides);
  const rows = inYear(payruns, year);
  const line3 = r2(sum(rows, 'gross') + sum(rows, 'healthInsurance'));
  const line4 = sum(rows, 'healthInsurance'); // exempt payments: fringe benefits (box 4a) for 2% shareholder health
  const excess = r2(Math.max(0, sum(rows, 'gross') - t.futaWageBase));
  const line6 = r2(line4 + excess);
  const line7 = r2(line3 - line6);
  const line8 = r2(line7 * t.futaRate);
  const quarterly = [1, 2, 3, 4].map((q) => sum(inQuarter(rows, year, q), 'futa'));
  return {
    form: '940', year,
    lines: {
      '1a State': 'FL',
      '3 Total payments to all employees': line3,
      '4 Payments exempt from FUTA tax (4a fringe benefits: 2% shareholder health)': line4,
      '5 Total of payments made to each employee in excess of $7,000': excess,
      '6 Subtotal (line 4 + line 5)': line6,
      '7 Total taxable FUTA wages': line7,
      '8 FUTA tax before adjustments (x 0.006)': line8,
      '12 Total FUTA tax after adjustments': line8,
      '13 FUTA tax deposited for the year': r2(depositsMade),
      [line8 - depositsMade >= 0 ? '14 Balance due' : '15 Overpayment']: Math.abs(r2(line8 - depositsMade)),
    },
    part5: line8 > 500 ? { '16a Q1': quarterly[0], '16b Q2': quarterly[1], '16c Q3': quarterly[2], '16d Q4': quarterly[3], '17 Total': r2(quarterly.reduce((a, b) => a + b, 0)) } : null,
    note: 'Due January 31 of next year (February 10 if all FUTA tax was deposited on time).',
  };
}

/** Florida RT-6 (Employer's Quarterly Report) for one quarter. */
export function rt6Report({ year, quarter, payruns, rt6Rate = 0.027 }) {
  const rows = inQuarter(payruns, year, quarter);
  const gross = sum(rows, 'gross');
  const taxable = sum(rows, 'rt6Wages');
  const excess = r2(gross - taxable);
  const tax = r2(taxable * rt6Rate);
  const months = [1, 2, 3].map((i) => (quarter - 1) * 3 + i);
  const employeesByMonth = months.map((m) => (rows.some((p) => monthOf(p.payDate) === m) ? 1 : 0));
  return {
    form: 'RT-6', year, quarter, dueDate: form941DueDate(year, quarter), // same last-day-of-next-month rule
    lines: {
      'Covered employees, month 1': employeesByMonth[0],
      'Covered employees, month 2': employeesByMonth[1],
      'Covered employees, month 3': employeesByMonth[2],
      '2 Gross wages paid': gross,
      '3 Excess wages (over $7,000 per employee per year)': excess,
      '4 Taxable wages': taxable,
      'Tax rate': rt6Rate,
      '5 Tax due': tax,
    },
  };
}

/** W-2 boxes for the owner, and W-3 totals (one employee, so the same numbers). */
export function formW2({ year, payruns }) {
  const rows = inYear(payruns, year);
  const box = {
    '1 Wages, tips, other compensation': r2(sum(rows, 'gross') + sum(rows, 'healthInsurance')),
    '2 Federal income tax withheld': sum(rows, 'fit'),
    '3 Social security wages': sum(rows, 'ssWages'),
    '4 Social security tax withheld': sum(rows, 'ssEe'),
    '5 Medicare wages and tips': sum(rows, 'medicareWages'),
    '6 Medicare tax withheld': r2(sum(rows, 'medEe') + sum(rows, 'addlMed')),
    '14 Other': sum(rows, 'healthInsurance') > 0 ? `S-Corp Health ${sum(rows, 'healthInsurance').toFixed(2)}` : '',
    '15 State': 'FL (no state income tax: leave 16/17 blank)',
  };
  return { form: 'W-2', year, boxes: box, w3: { 'c Total number of Forms W-2': rows.length ? 1 : 0, ...box }, dueDate: 'January 31 (next business day if weekend), employee copy and SSA filing' };
}
