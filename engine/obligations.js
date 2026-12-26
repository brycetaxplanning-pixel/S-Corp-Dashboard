// Builds every deadline for a client and year. Each obligation has a stable `key` so it can be
// regenerated (for example after a paycheck changes) without losing proof already attached.

import { payDates, ymd, rollForward, lastDayOfMonth, PERIODS_PER_YEAR } from './calendar.js';
import { depositSchedule, form941DueDate, futaDeposits } from './deposits.js';
import { estimatedTaxDueDates } from './estimates.js';

export const OBLIGATION_TYPES = {
  PAYROLL_RUN: 'Paycheck',
  FED_DEPOSIT: 'Federal tax deposit (EFTPS)',
  FUTA_DEPOSIT: 'FUTA deposit (EFTPS)',
  F941: 'Form 941',
  RT6: 'Florida RT-6',
  F940: 'Form 940',
  W2W3: 'W-2 / W-3 (SSA BSO)',
  BANK_STATEMENT: 'Bank statement received',
  MONTH_CLOSE: 'Books closed',
  EST_TAX: '1040-ES payment',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function ob(client, type, period, dueDate, extra = {}) {
  return { key: `${client.slug}:${type}:${period}`, clientSlug: client.slug, type, period, dueDate, amount: null, title: `${OBLIGATION_TYPES[type]} ${period}`, note: '', ...extra };
}

/** Planned pay dates for a client in a year, on or after their start date. */
export function clientPayDates(client, year) {
  if (!PERIODS_PER_YEAR[client.payFrequency]) return []; // pay schedule not chosen yet
  return payDates(year, client.payFrequency, { anchor: client.payAnchor || undefined, rule: client.payDateRule || 'prev' })
    .filter((p) => !client.startDate || p.payDate >= client.startDate);
}

/**
 * @param {object} client  { slug, payFrequency, payAnchor, payDateRule, startDate, priorQuarterLiability, lookbackTotal }
 * @param {number} year
 * @param {Array}  payruns  paychecks for the year: saved ones plus planned ones { payDate, liability941, futa }
 */
export function generateObligations(client, year, payruns = []) {
  // Without a pay schedule there are no paychecks or deposits yet, but the filings, books and
  // 1040-ES deadlines still apply.
  const out = [];
  const startMonth = client.startDate && client.startDate.startsWith(String(year)) ? Number(client.startDate.slice(5, 7)) : 1;
  const startQuarter = Math.floor((startMonth - 1) / 3) + 1;

  for (const p of clientPayDates(client, year)) {
    out.push(ob(client, 'PAYROLL_RUN', p.payDate, p.payDate, { title: `Paycheck ${p.payDate}`, note: `Pay period ${p.periodStart} to ${p.periodEnd}` }));
  }

  let prior = client.priorQuarterLiability ?? null;
  for (let q = startQuarter; q <= 4; q++) {
    const sched = depositSchedule({ year, quarter: q, payruns, priorQuarterLiability: prior, lookbackTotal: client.lookbackTotal || 0, forceMonthly: client.depositSchedule === 'monthly' });
    for (const d of sched.deposits) {
      if (client.startDate && d.period < client.startDate.slice(0, 7)) continue;
      out.push(ob(client, 'FED_DEPOSIT', d.period, d.dueDate, { amount: d.amount, note: sched.reason }));
    }
    out.push(ob(client, 'F941', `${year}-Q${q}`, form941DueDate(year, q), { amount: sched.quarterTotal, note: sched.method === 'with_return' ? 'Pay any balance with the return' : 'Monthly depositor: complete line 16' }));
    out.push(ob(client, 'RT6', `${year}-Q${q}`, form941DueDate(year, q)));
    prior = sched.quarterTotal;
  }

  const futa = futaDeposits({ year, payruns });
  for (const d of futa.deposits) out.push(ob(client, 'FUTA_DEPOSIT', d.period, d.dueDate, { amount: d.amount }));
  out.push(ob(client, 'F940', String(year), rollForward(ymd(year + 1, 1, 31)), { note: 'February 10 if all FUTA was deposited on time' }));
  out.push(ob(client, 'W2W3', String(year), rollForward(ymd(year + 1, 1, 31)), { note: 'Give the owner their W-2 and file W-2/W-3 in SSA Business Services Online' }));

  for (let m = startMonth; m <= 12; m++) {
    const period = `${year}-${String(m).padStart(2, '0')}`;
    const ny = m === 12 ? year + 1 : year;
    const nm = m === 12 ? 1 : m + 1;
    out.push(ob(client, 'BANK_STATEMENT', period, ymd(ny, nm, 10), { title: `${MONTHS[m - 1]} ${year} bank statement` }));
    out.push(ob(client, 'MONTH_CLOSE', period, ymd(ny, nm, 20), { title: `${MONTHS[m - 1]} ${year} books closed` }));
  }

  for (const { n, dueDate } of estimatedTaxDueDates(year)) {
    if (dueDate < (client.startDate || '')) continue;
    out.push(ob(client, 'EST_TAX', `${year}-${n}`, dueDate, { title: `1040-ES #${n} for ${year}` }));
  }
  return out;
}

/** The 2026 year-end items ADP still files for clients switching on January 1, 2027. */
export function adpHandoffObligations(client) {
  const note = 'Filed by ADP. Upload ADP\'s filing report or acceptance as proof.';
  return [
    ob(client, 'F941', '2026-Q4', form941DueDate(2026, 4), { note }),
    ob(client, 'RT6', '2026-Q4', form941DueDate(2026, 4), { note }),
    ob(client, 'F940', '2026', rollForward(ymd(2027, 1, 31)), { note }),
    ob(client, 'W2W3', '2026', rollForward(ymd(2027, 1, 31)), { note }),
    ob(client, 'EST_TAX', '2026-4', rollForward(ymd(2027, 1, 15)), { title: '1040-ES #4 for 2026' }),
  ];
}

export { lastDayOfMonth };
