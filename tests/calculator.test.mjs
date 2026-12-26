// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payrollCalc, grossFromTotal, computePaycheck, projectOwnerTax, employerTaxOnAnnualWages, EMPTY_YTD } from '../engine/index.js';

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const near = (a, b, tol = 0.011, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const W4 = { filingStatus: 'single', step2: false, step3: 0, step4a: 0, step4b: 0, step4c: 0 };

// Seeded random so failures can be replayed.
let seed = 20270101;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const money = (lo, hi) => r2(lo + rnd() * (hi - lo));

test('hand-checked: $5,000 monthly, $150,000 profit, single, 2027', () => {
  const r = payrollCalc({ year: 2027, mode: 'gross', amount: 5000, periodsPerYear: 12, w4: W4, paychecksLeft: 12, profit: 150000, rt6Rate: 0.027, cushion: 0 });
  // Year: wages 60,000; employer taxes 3,720 + 870 + 42 + 189 = 4,821; K-1 85,179; AGI 145,179
  // taxable = 145,179 - 16,600 - 17,035.80 = 111,543.20; tax = 1,280 + 4,707 + 12,562 + 580.37 = 19,129.37
  assert.equal(r.year_.employerTaxes, 4821);
  assert.equal(r.year_.k1, 85179);
  assert.equal(r.year_.taxable, 111543.2);
  assert.equal(r.year_.tax, 19129.37);
  assert.equal(r.employee.fit, 1594.11); // 19,129.37 / 12
  assert.equal(r.employee.ssEe, 310);
  assert.equal(r.employee.medEe, 72.5);
  assert.equal(r.employee.net, 3023.39);
  assert.equal(r.employer.futa, 30);
  assert.equal(r.employer.rt6, 135);
  assert.equal(r.pay.toIrs, 2359.11); // 1,594.11 + 310 + 310 + 72.50 + 72.50
  assert.equal(r.pay.total, 5547.5);
});

test('total mode finds the same gross', () => {
  const r = payrollCalc({ year: 2027, mode: 'total', amount: 5547.5, periodsPerYear: 12, w4: W4, paychecksLeft: 12, profit: 150000, rt6Rate: 0.027 });
  assert.equal(r.gross, 5000);
  assert.equal(r.leftover, 0);
});

test('Social Security stops at the $192,300 wage base mid-paycheck', () => {
  const r = payrollCalc({ year: 2027, amount: 5000, periodsPerYear: 12, w4: W4, ytd: { ...EMPTY_YTD, gross: 190000, ssWages: 190000, medicareWages: 190000, futaWages: 7000, rt6Wages: 7000 }, paychecksLeft: 1, profit: 400000 });
  assert.equal(r.employee.ssEe, r2(2300 * 0.062));
  assert.equal(r.employer.ssEr, r2(2300 * 0.062));
  assert.equal(r.employer.futa, 0);
  assert.equal(r.employer.rt6, 0);
});

test('FUTA and RT-6 stop at $7,000', () => {
  const r = payrollCalc({ year: 2027, amount: 2000, periodsPerYear: 12, w4: W4, ytd: { ...EMPTY_YTD, gross: 6000, ssWages: 6000, medicareWages: 6000, futaWages: 6000, rt6Wages: 6000 }, paychecksLeft: 9, profit: 60000, rt6Rate: 0.027 });
  assert.equal(r.employer.futa, 6);
  assert.equal(r.employer.rt6, 27);
});

test('Additional Medicare starts at $200,000', () => {
  const r = payrollCalc({ year: 2027, amount: 5000, periodsPerYear: 12, w4: W4, ytd: { ...EMPTY_YTD, gross: 198000, ssWages: 192300, medicareWages: 198000, futaWages: 7000, rt6Wages: 7000 }, paychecksLeft: 1, profit: 600000 });
  assert.equal(r.employee.addlMed, 27);
  assert.equal(r.employee.ssEe, 0);
});

test('a small paycheck never goes negative', () => {
  const r = payrollCalc({ year: 2027, amount: 100, periodsPerYear: 12, w4: W4, paychecksLeft: 1, profit: 500000 });
  assert.ok(r.employee.net >= 0);
  near(r.employee.net + r.employee.fit + r.employee.ssEe + r.employee.medEe, 100);
  assert.ok(r.year_.shortThisCheck > 0);
});

test('zero and tiny amounts', () => {
  const z = payrollCalc({ year: 2027, amount: 0, periodsPerYear: 12, w4: W4, profit: 0 });
  assert.equal(z.pay.total, 0);
  const t = payrollCalc({ year: 2027, mode: 'total', amount: 1, periodsPerYear: 12, w4: W4, profit: 0 });
  assert.ok(t.pay.total <= 1 && t.gross > 0.85);
});

test('2,000 random paychecks: every line adds up', () => {
  for (let i = 0; i < 2000; i++) {
    const periods = pick([52, 26, 24, 12]);
    const ytdG = pick([0, 0, money(0, 7000), money(6500, 7500), money(7000, 190000), money(190000, 194000), money(195000, 205000), money(205000, 400000)]);
    const ytd = { gross: ytdG, ssWages: Math.min(ytdG, 192300), medicareWages: ytdG, futaWages: Math.min(ytdG, 7000), rt6Wages: Math.min(ytdG, 7000) };
    const args = {
      year: 2027, mode: rnd() < 0.3 ? 'total' : 'gross', amount: pick([money(0, 500), money(500, 8000), money(8000, 40000)]), periodsPerYear: periods,
      w4: { ...W4, filingStatus: pick(['single', 'mfj', 'hoh']) }, ytd, fitWithheldYtd: money(0, ytdG * 0.25), paychecksLeft: 1 + Math.floor(rnd() * periods),
      profit: money(0, 600000), rt6Rate: money(0.001, 0.054), filingStatus: pick(['single', 'mfj', 'hoh']), otherIncome: rnd() < 0.2 ? money(0, 50000) : 0, credits: rnd() < 0.2 ? money(0, 4000) : 0,
    };
    const r = payrollCalc(args);
    const e = r.employee, er = r.employer, p = r.pay, g = r.gross, tag = `case ${i} ${JSON.stringify(args)}`;
    for (const v of [g, e.fit, e.ssEe, e.medEe, e.addlMed, e.net, er.ssEr, er.medEr, er.futa, er.rt6, p.total, r.year_.tax]) assert.ok(Number.isFinite(v) && v >= 0, `negative or NaN in ${tag}`);
    near(e.net, r2(g - e.fit - e.ssEe - e.medEe - e.addlMed), 0.011, `net ${tag}`);
    near(p.toIrs, r2(e.fit + e.ssEe + er.ssEr + e.medEe + er.medEr + e.addlMed), 0.011, `EFTPS ${tag}`);
    near(p.total, r2(g + er.ssEr + er.medEr + er.futa + er.rt6), 0.011, `total ${tag}`);
    near(p.total, r2(p.toOwner + p.toIrs + p.futa + p.toFlorida), 0.011, `split ${tag}`);
    assert.equal(e.ssEe, er.ssEr, `SS halves ${tag}`);
    assert.equal(e.medEe, er.medEr, `Medicare halves ${tag}`);
    // caps
    assert.ok(e.ssEe <= r2(Math.max(0, 192300 - ytd.ssWages) * 0.062) + 0.01, `SS cap ${tag}`);
    assert.ok(er.futa <= r2(Math.max(0, 7000 - ytd.futaWages) * 0.006) + 0.01, `FUTA cap ${tag}`);
    // withholding: at least the IRS table amount when the paycheck can cover it, at most what's left of the check
    const room = r2(g - e.ssEe - e.medEe - e.addlMed);
    assert.ok(e.fit <= room + 0.001, `FIT over the paycheck ${tag}`);
    assert.ok(e.fit + 0.001 >= Math.min(e.fitTable, room), `FIT below the table ${tag}`);
    // projection is the same as computing it directly
    const ew = employerTaxOnAnnualWages(r.year_.wages, { year: 2027, rt6Rate: args.rt6Rate });
    const k1 = r2(Math.max(0, args.profit - r.year_.wages - ew));
    const pr = projectOwnerTax({ year: 2027, filingStatus: args.filingStatus, wages: r.year_.wages, k1Income: k1, otherIncome: args.otherIncome, credits: args.credits });
    assert.equal(r.year_.tax, pr.tax, `projection ${tag}`);
    if (args.mode === 'total') {
      assert.ok(p.total <= args.amount + 0.001, `total mode over budget ${tag}`);
      const next = computePaycheck({ year: 2027, gross: r2(g + 0.01), periodsPerYear: periods, w4: args.w4, ytd, rt6Rate: args.rt6Rate });
      assert.ok(next.totalCost > args.amount, `total mode gross is not the largest ${tag}`);
    }
  }
});

test('a full year per pay schedule withholds the whole projected tax and stops at the caps', () => {
  for (const periods of [52, 26, 24, 12]) {
    for (const [profit, pct] of [[80000, 0.4], [150000, 0.4], [400000, 0.4], [600000, 0.5]]) {
      const gross = r2((profit * pct) / periods);
      let ytd = { ...EMPTY_YTD }, fitYtd = 0, ss = 0, futa = 0, rt6 = 0, last;
      for (let n = 0; n < periods; n++) {
        last = payrollCalc({ year: 2027, amount: gross, periodsPerYear: periods, w4: W4, ytd, fitWithheldYtd: fitYtd, paychecksLeft: periods - n, profit, rt6Rate: 0.027 });
        fitYtd = r2(fitYtd + last.employee.fit); ss = r2(ss + last.employee.ssEe); futa = r2(futa + last.employer.futa); rt6 = r2(rt6 + last.employer.rt6);
        ytd = { gross: r2(ytd.gross + gross), ssWages: r2(Math.min(192300, ytd.ssWages + gross)), medicareWages: r2(ytd.medicareWages + gross), futaWages: r2(Math.min(7000, ytd.futaWages + gross)), rt6Wages: r2(Math.min(7000, ytd.rt6Wages + gross)) };
      }
      const tag = `${periods}/yr profit ${profit}`;
      near(last.year_.goal, r2(last.year_.tax * 1.05), 0.011, `goal is tax + 5% ${tag}`);
      near(fitYtd, last.year_.goal, 1, `full-year withholding hits tax + 5% ${tag}`);
      near(ss, r2(Math.min(gross * periods, 192300) * 0.062), 0.005 * periods + 0.01, `SS for the year (per-check rounding, 941 line 7) ${tag}`);
      near(futa, 42, 0.005 * periods + 0.01, `FUTA for the year ${tag}`);
      near(rt6, 189, 0.005 * periods + 0.01, `RT-6 for the year ${tag}`);
    }
  }
});

test('grossFromTotal round-trips across the board', () => {
  for (let i = 0; i < 500; i++) {
    const gross = money(0, 30000);
    const periods = pick([52, 26, 24, 12]);
    const total = computePaycheck({ year: 2027, gross, periodsPerYear: periods, w4: W4, rt6Rate: 0.027 }).totalCost;
    assert.equal(grossFromTotal({ year: 2027, total, periodsPerYear: periods, w4: W4, rt6Rate: 0.027 }), gross, `gross ${gross}`);
  }
});

test('a typo in the RT-6 rate or filing status is stopped, not calculated', () => {
  assert.throws(() => payrollCalc({ year: 2027, amount: 5000, periodsPerYear: 12, w4: W4, rt6Rate: 2.7 }), /RT-6 rate/);
  assert.throws(() => payrollCalc({ year: 2027, amount: 5000, periodsPerYear: 12, w4: W4, filingStatus: 'married' }), /filing status/);
});

test('5% cushion: $5,000 monthly, $150,000 profit withholds $1,673.82 (19,129.37 × 1.05 ÷ 12)', () => {
  const r = payrollCalc({ year: 2027, amount: 5000, periodsPerYear: 12, w4: W4, paychecksLeft: 12, profit: 150000, rt6Rate: 0.027 });
  assert.equal(r.year_.goal, 20085.84);
  assert.equal(r.employee.fit, 1673.82);
  assert.equal(r.pay.total, 5547.5); // withholding never changes the total cash needed
});

test('manual withholding: used as entered, only net pay and the IRS deposit move', () => {
  const base = { year: 2027, mode: 'total', amount: 5547.5, periodsPerYear: 12, w4: W4, paychecksLeft: 12, profit: 150000, rt6Rate: 0.027 };
  const auto = payrollCalc(base), man = payrollCalc({ ...base, fitOverride: 1000 });
  assert.equal(man.employee.fit, 1000);
  assert.ok(man.employee.fitManual);
  assert.equal(man.gross, auto.gross);
  assert.equal(man.pay.total, auto.pay.total);
  assert.equal(man.employee.net, r2(auto.employee.net + auto.employee.fit - 1000));
  assert.equal(man.pay.toIrs, r2(auto.pay.toIrs - auto.employee.fit + 1000));
  const zero = payrollCalc({ ...base, fitOverride: 0 });
  assert.equal(zero.employee.fit, 0);
  assert.equal(zero.employee.fitBelowTable, zero.employee.fitTable);
  const huge = payrollCalc({ ...base, fitOverride: 99999 });
  assert.ok(huge.employee.net >= 0, 'never more than the paycheck');
});
