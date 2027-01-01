// Payroll dashboard for single-member S-corp clients.
// Data lives in this page's private database (db); proof files in its asset store.
// All tax math comes from ./engine (same code as the tested server version).
import * as E from './engine/index.js?v=1798763500';
import * as store from './store.js?v=1798763500';

{
const app = document.getElementById('app');
const nav = document.getElementById('nav');
const r2 = E.r2;
const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n === null || n === undefined || n === '' || Number.isNaN(Number(n)) ? '—' : (Number(n) < 0 ? '-' : '') + '$' + Math.abs(Number(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const money0 = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : (Number(n) < 0 ? '-$' : '$') + Math.abs(Math.round(Number(n))).toLocaleString('en-US'));
const fmtDate = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const sum = (rows, k) => r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
const byDate = (a, b) => String(a.date || '').localeCompare(String(b.date || ''));
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

const FREQ = { weekly: 'Weekly', biweekly: 'Every 2 weeks', semimonthly: 'Twice a month (15th & last day)', monthly: 'Monthly (last day)', adhoc: 'Ad hoc (paid when needed; planned as monthly)' };
const HEALTH = { overdue: 'Overdue', soon: 'Due soon', ok: 'Upcoming', done: 'On time', late: 'Late' };
const COLOR = { red: 'Needs attention', yellow: 'Coming up', green: 'On track', gray: 'Not active' };
const STEPS = [
  { step: 'formed', label: 'LLC formed', hint: 'Articles of Organization filed on Sunbiz' },
  { step: 'ein', label: 'EIN obtained', hint: 'IRS CP 575 letter or EIN confirmation page' },
  { step: '2553_signed', label: 'Form 2553 signed', hint: 'Signed Form 2553 and the fax or mail confirmation' },
  { step: '2553_accepted', label: 'Form 2553 accepted', hint: 'IRS CP 261 acceptance letter (about 60 days; keep it in progress until it arrives)' },
  { step: 'rt6_number', label: 'Florida RT-6 number', hint: 'Florida DOR registration confirmation or account number letter' },
  { step: 'eftps', label: 'EFTPS enrolled', hint: 'Signed authorization (e.g. Form 8655) and the IRS confirmation letter' },
  { step: 'w4', label: 'W-4', hint: 'Signed W-4 from the owner' },
  { step: 'fl_new_hire', label: 'Florida new hire report', hint: 'Confirmation from the Florida New Hire Reporting Center (within 20 days of the first paycheck)' },
  { step: 'ssa_bso', label: 'SSA Business Services Online', hint: 'BSO registration or activation code letter' },
  { step: 'efile_service', label: '941 e-file set up', hint: 'Screenshot of the business in your e-file account' },
  { step: 'accountant_login', label: 'Set up accountant login', hint: 'Accountant access to the business bank account' },
];
const TABS = [['setup', 'Checklist'], ['schedule', 'Tax schedule'], ['summary', 'Financials'], ['calc', 'Calculator'], ['issues', 'Issues']];
const HUES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
const hueOf = (slug) => `var(${HUES[[...slug].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % HUES.length]})`;
const initials = (name) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const KINDS = Object.fromEntries(E.CATEGORIES.map((x) => [x.code, x.kind]));
const CATNAME = Object.fromEntries(E.CATEGORIES.map((x) => [x.code, x.name]));
const COLLECTIONS = ['clients', 'payruns', 'obligations', 'transactions', 'months', 'estpayments'];

const S = {
  data: Object.fromEntries(COLLECTIONS.map((c) => [c, {}])),
  answered: new Set(), db: null, assets: null, state: 'loading', slow: false,
  tab: 'setup', year: null, preview: null, txMonth: null, show: 'open', filter: { client: '', type: '', status: 'open' },
  flash: null, pending: false, busy: false, stub: null,
};
try { S.tab = localStorage.getItem('payroll.tab2') || 'setup'; if (!TABS.some((x) => x[0] === S.tab)) S.tab = 'setup'; } catch { /* storage may be blocked */ }

// ---------------- derived data (memoized per render) ----------------
let M = new Map();
const memo = (k, f) => { if (!M.has(k)) M.set(k, f()); return M.get(k); };

function client(slug) {
  const d = S.data.clients[slug];
  if (!d) return null;
  return {
    status: 'active', payDateRule: 'prev', wagePct: 0.4, rt6Rate: 0.027, healthInsuranceAnnual: 0, lookbackTotal: 0,
    manualProfit: null, priorQuarterLiability: null, est: {}, setup: {}, notes: '', ...d,
    slug, w4: { ...E.DEFAULT_W4, ...(d.w4 || {}) },
  };
}
function clients() {
  const order = { active: 0, prospect: 1, inactive: 2 };
  return Object.keys(S.data.clients).map(client).sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || a.name.localeCompare(b.name));
}
function yearsFor(c) {
  if (c.status !== 'active' || !c.startDate) return [];
  const t = todayISO();
  const last = Number(t.slice(0, 4)) + (Number(t.slice(5, 7)) >= 11 ? 1 : 0);
  const out = [];
  for (let y = Number(c.startDate.slice(0, 4)); y <= last; y++) if (E.TAX_TABLES[y]) out.push(y);
  return out;
}
const payrunsFor = (slug, year) => Object.values(S.data.payruns).filter((p) => p.client === slug && (year == null || p.year === year)).sort((a, b) => a.payDate.localeCompare(b.payDate));
const txFor = (slug, year) => Object.values(S.data.transactions).filter((t) => t.client === slug && String(t.month).startsWith(String(year))).sort(byDate);
const monthsFor = (slug, year) => Object.fromEntries(Object.values(S.data.months).filter((m) => m.client === slug && String(m.month).startsWith(String(year))).map((m) => [m.month, m]));
const estPaymentsFor = (slug, year) => Object.values(S.data.estpayments).filter((p) => p.client === slug && p.taxYear === year).sort(byDate);

function booksSummary(c, year) {
  return memo(`books:${c.slug}:${year}`, () => {
    const months = monthsFor(c.slug, year);
    const closed = Object.values(months).filter((m) => m.closed).map((m) => m.month);
    const all = txFor(c.slug, year);
    const projection = E.projectProfit({ transactions: all.filter((t) => closed.includes(t.month)), monthsClosed: closed.length, manualEstimate: c.manualProfit });
    const pl = E.profitAndLoss(all);
    const openQuestions = Object.values(S.data.transactions).filter((t) => t.client === c.slug && t.question && !t.answer).sort(byDate);
    return { months, monthsClosed: closed.length, projection, pl, openQuestions };
  });
}
function planFor(c, year) {
  return memo(`plan:${c.slug}:${year}`, () => {
    const saved = payrunsFor(c.slug, year);
    const books = booksSummary(c, year);
    const dates = E.clientPayDates(c, year);
    const last = saved.length ? saved[saved.length - 1].payDate : '';
    const savedSet = new Set(saved.map((s) => s.payDate));
    const left = dates.filter((d) => d.payDate > last && !savedSet.has(d.payDate));
    const ytdWages = sum(saved, 'gross');
    const plan = E.planWages({ year, projectedProfit: books.projection.projected, wagePct: c.wagePct, ytdWages, paychecksLeft: left.length, rt6Rate: c.rt6Rate });
    const yearRuns = E.simulateYear({ client: c, year, savedPayruns: saved, annualTarget: Math.max(plan.annualTarget, ytdWages) });
    return { plan, books, saved, yearRuns, dates, nextDate: left[0] || null };
  });
}
function previewPaycheck(c, payDate, grossOverride) {
  const year = Number(payDate.slice(0, 4));
  if (!E.TAX_TABLES[year]) throw new Error(`No tax tables loaded for ${year}.`);
  const { plan, saved, dates } = planFor(c, year);
  const periods = E.PERIODS_PER_YEAR[c.payFrequency];
  if (!periods) throw new Error('Choose a pay schedule on the Settings tab first.');
  const date = dates.find((d) => d.payDate === payDate) || { payDate, periodStart: null, periodEnd: null };
  const gross = grossOverride !== undefined && grossOverride !== '' && grossOverride !== null ? Number(grossOverride) : plan.perPaycheck;
  const ytd = E.ytdFrom(saved, year, payDate);
  const hi = r2((c.healthInsuranceAnnual || 0) / (dates.length || periods));
  const pc = E.computePaycheck({ year, gross, periodsPerYear: periods, w4: c.w4, ytd, rt6Rate: c.rt6Rate, healthInsurance: hi });
  return { ...pc, payDate, periodStart: date.periodStart, periodEnd: date.periodEnd };
}
function estimatedTax(c, year) {
  if (!E.TAX_TABLES[year]) return null;
  return memo(`est:${c.slug}:${year}`, () => {
    const { plan, yearRuns } = planFor(c, year);
    const est = c.est || {};
    const wages = sum(yearRuns, 'gross');
    // 2% shareholder health insurance is in W-2 box 1, then deducted on the 1040, so it nets out.
    const k1 = r2(plan.projectedProfit - wages - E.employerTaxOnAnnualWages(wages, { year, rt6Rate: c.rt6Rate }));
    const fs = est.filingStatus || (c.w4.filingStatus === 'mfj' ? 'mfj' : c.w4.filingStatus === 'hoh' ? 'hoh' : 'single');
    const projection = E.projectOwnerTax({ year, filingStatus: fs, wages, k1Income: k1, otherIncome: Number(est.otherIncome) || 0, credits: Number(est.credits) || 0 });
    const withholdingAnnual = sum(yearRuns, 'fit');
    const payments = estPaymentsFor(c.slug, year).map((p) => ({ date: p.date, amount: p.amount }));
    const pyt = est.priorYearTax === undefined || est.priorYearTax === '' || est.priorYearTax === null ? null : Number(est.priorYearTax);
    const st = E.estimatedTaxStatus({ year, asOf: todayISO(), projection, priorYearTax: pyt, priorYearAgi: Number(est.priorYearAgi) || 0, filingStatus: fs, withholdingAnnual, otherWithholding: Number(est.otherWithholding) || 0, payments, paychecksLeft: yearRuns.filter((p) => p.planned).length });
    return { ...st, projection, wages, k1, withholdingAnnual };
  });
}
function obHealth(o, t = todayISO()) {
  if (o.status === 'done') return o.completedAt && o.completedAt > o.dueDate ? 'late' : 'done';
  if (o.dueDate < t) return 'overdue';
  if (E.addDays(t, 7) >= o.dueDate || o.status === 'in_progress') return 'soon';
  return 'ok';
}
// Annual returns and state filings, beyond payroll.
function annualFilings(c) {
  if (c.status !== 'active' || !c.startDate) return [];
  const sy = Number(c.startDate.slice(0, 4));
  const years = yearsFor(c);
  const last = years.length ? years[years.length - 1] : sy;
  const firstS = c.adp2026 ? Math.min(2026, sy) : sy; // first tax year as an S-corp
  const mk = (type, period, dueDate, title, note = '') => ({ key: `${c.slug}:${type}:${period}`, clientSlug: c.slug, type, period: String(period), dueDate, amount: null, title, note });
  const out = [];
  for (let t = Math.min(firstS, sy - 1); t <= last; t++) {
    out.push(mk('F1040', t, (`${t + 1}-04-15`), `Form 1040 ${t}`, 'Extension (Form 4868) moves it to Oct 15'));
    if (t >= firstS) {
      out.push(mk('F1120S', t, (`${t + 1}-03-15`), `Form 1120-S and K-1 ${t}`, 'Extension (Form 7004) moves it to Sep 15'));
      out.push(mk('F1099', t, (`${t + 1}-01-31`), `1099-NEC ${t}`, 'Only if contractors were paid $2,000 or more'));
    }
  }
  for (let y = sy; y <= last + 1; y++) out.push(mk('FL_ANNUAL', y, (`${y}-05-01`), `Florida annual report ${y}`, 'Sunbiz. $400 late fee after May 1, no exceptions'));
  return out;
}
function obligationsFor(c) {
  return memo(`obs:${c.slug}`, () => {
    const gen = [];
    if (c.adp2026 && c.status === 'active') gen.push(...E.adpHandoffObligations(c));
    for (const y of yearsFor(c)) {
      const { yearRuns } = planFor(c, y);
      const obs = E.generateObligations(c, y, yearRuns);
      const est = estimatedTax(c, y);
      if (est) for (const o of obs) if (o.type === 'EST_TAX') o.amount = r2(Math.max(0, (est.requiredAnnual - est.withholding) / 4));
      gen.push(...obs);
    }
    gen.push(...annualFilings(c));
    const keys = new Set(gen.map((o) => o.key));
    const out = gen.map((o) => {
      const st = S.data.obligations[o.key];
      if (!st) return { ...o, status: 'not_started', proof: [] };
      const frozen = st.status === 'done' ? { dueDate: st.dueDate || o.dueDate, amount: st.amount ?? o.amount } : {};
      return { ...o, ...frozen, status: st.status || 'not_started', completedAt: st.completedAt, confirmation: st.confirmation, paidAmount: st.paidAmount, proof: st.proof || [], acceptedAt: st.acceptedAt || null, acceptProof: st.acceptProof || [] };
    });
    // keep history for items that no longer generate (e.g. a deposit schedule changed) but were worked on
    for (const [k, st] of Object.entries(S.data.obligations)) {
      if (st.client === c.slug && !keys.has(k) && st.status && st.status !== 'not_started') {
        out.push({ key: k, clientSlug: c.slug, type: st.type, period: st.period, dueDate: st.dueDate, title: st.title, amount: st.amount, note: '', status: st.status, completedAt: st.completedAt, confirmation: st.confirmation, proof: st.proof || [], acceptedAt: st.acceptedAt || null, acceptProof: st.acceptProof || [] });
      }
    }
    return out.map((o) => ({ ...o, clientName: c.name, health: obHealth(o) })).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.type.localeCompare(b.type));
  });
}
const allObligations = () => clients().flatMap((c) => obligationsFor(c)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.clientName.localeCompare(b.clientName));
function onTimeScore(c) {
  const done = obligationsFor(c).filter((o) => o.status === 'done');
  return done.length ? { onTime: done.filter((o) => o.completedAt && o.completedAt <= o.dueDate).length, total: done.length } : null;
}
function needBy(c, step) {
  if (!c.startDate) return null;
  if (step === 'fl_new_hire') { const first = E.clientPayDates(c, Number(c.startDate.slice(0, 4)))[0]?.payDate || c.startDate; return E.addDays(first, 20); }
  if (step === '2553_accepted') return null;
  if (step === 'ssa_bso') return `${Number(c.startDate.slice(0, 4)) + 1}-01-15`;
  if (step === 'efile_service') { const y = Number(c.startDate.slice(0, 4)), q = Math.ceil(Number(c.startDate.slice(5, 7)) / 3); return E.form941DueDate ? E.addDays(E.form941DueDate(y, q), -10) : null; }
  return c.startDate;
}
function setupFor(c) {
  // A company with an EIN was already formed.
  const formedDefault = c.setup?.ein?.status === 'done' ? 'done' : 'open';
  return STEPS.map((s) => ({ ...s, status: s.step === 'formed' ? formedDefault : 'open', proof: [], needBy: needBy(c, s.step), ...(c.setup?.[s.step] || {}) }));
}
function clientHealth(c) {
  return memo(`health:${c.slug}`, () => {
    const t = todayISO();
    const open = obligationsFor(c).filter((o) => o.status !== 'done');
    const overdue = open.filter((o) => o.dueDate < t);
    const soon = open.filter((o) => o.dueDate >= t && o.dueDate <= E.addDays(t, 7));
    const setupLeft = setupFor(c).filter((s) => s.status !== 'done' && s.status !== 'not_needed').length;
    const startsSoon = c.startDate && c.startDate <= E.addDays(t, 45);
    let color = 'green';
    if (soon.length || open.some((o) => o.status === 'in_progress') || setupLeft) color = 'yellow';
    if (overdue.length || (setupLeft && startsSoon)) color = 'red';
    if (c.status !== 'active') color = 'gray';
    const y = Number(t.slice(0, 4));
    const years = yearsFor(c);
    let est = null;
    if (c.status === 'active' && years.length) { try { est = estimatedTax(c, years.includes(y) ? y : years[0]); } catch { est = null; } }
    const m = Number(t.slice(5, 7));
    const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
    const lm = S.data.months[`${c.slug}:${lastMonth}`];
    return { color, overdue: overdue.length, soon: soon.length, next: open.find((o) => o.dueDate >= t) || null, setupLeft, est, lastMonth, lastMonthClosed: !!lm?.closed };
  });
}

// ---------------- rendering ----------------
const dueTag = (date, done, doneDate) => {
  if (done) return `<span class="due done">Filed ${h(fmtDate(doneDate))}</span>`;
  const t = todayISO();
  const cls = date < t ? 'late' : date <= E.addDays(t, 14) ? 'soon' : '';
  return `<span class="due ${cls}">${date < t ? 'Overdue · was due' : 'Due'} ${h(fmtDate(date))}</span>`;
};
const pill = (cls, text) => `<span class="pill ${cls}">${h(text)}</span>`;
const proofList = (proof) => (proof?.length ? `<ul class="proof">${proof.map((p) => `<li><a href="#" data-file="${h(p.id)}">${h(p.name)}</a> <span class="muted">${h(fmtDate(String(p.at || '').slice(0, 10)))}</span></li>`).join('')}</ul>` : '');
const flashHtml = () => (S.flash ? `<div class="flash ${S.flash.kind}" role="${S.flash.kind === 'err' ? 'alert' : 'status'}">${h(S.flash.text)}</div>` : '');

function obRow(o, showClient) {
  const amount = o.amount !== null && o.amount !== undefined ? ` · ${money(o.amount)}` : '';
  const k = h(o.key);
  const label = o.status === 'done' ? HEALTH[o.health] : o.status === 'in_progress' ? 'In progress' : HEALTH[o.health];
  return `<li class="ob ${o.health}">
  <div>
    <div class="ob-t">${showClient ? `<a href="#c-${h(o.clientSlug)}">${h(o.clientName)}</a> · ` : ''}${h(o.title)}</div>
    <div>${dueTag(o.dueDate, o.status === 'done', o.completedAt)}</div>
    <div class="muted small">${h(E.OBLIGATION_TYPES[o.type] || o.type)}${amount}${o.note ? ` · ${h(o.note)}` : ''}</div>
    ${o.status === 'done' ? `<div class="muted small">Filed or paid ${h(fmtDate(o.completedAt))}${o.paidAmount != null && o.amount != null && Math.abs(o.paidAmount - o.amount) > 0.009 ? ` · <b>paid ${money(o.paidAmount)}</b>` : ''}${o.confirmation ? ` · Confirmation ${h(o.confirmation)}` : ''}</div>` : ''}
    ${proofList(o.proof)}
  </div>
  <div>${pill(o.health, label)}</div>
  ${o.status === 'done'
    ? `<form data-act="obstatus" data-k="${k}"><input type="hidden" name="status" value="not_started"><button class="link small">Reopen</button></form>`
    : `<details><summary>Mark done</summary>
    <form data-act="done" data-k="${k}" class="stack">
      <label>Date filed or paid <input type="date" name="completedAt" value="${h(todayISO())}" required></label>
      <label>Proof (PDF or screenshot) <input type="file" name="proof" accept=".pdf,image/*,.txt,.csv" multiple></label>
      ${['FED_DEPOSIT', 'FUTA_DEPOSIT', 'EST_TAX', 'F941'].includes(o.type) && o.amount ? `<label>Amount actually paid <input type="number" step="0.01" name="paidAmount" value="${h(o.amount)}" inputmode="decimal"></label>` : ''}
      <label>Confirmation number <input name="confirmation" placeholder="EFT acknowledgment or submission ID"></label>
      <p class="muted small">A file or a confirmation number is required.</p>
      <div class="row"><button class="pri">Save as done</button></div>
    </form>
    <form data-act="obstatus" data-k="${k}"><input type="hidden" name="status" value="${o.status === 'in_progress' ? 'not_started' : 'in_progress'}"><button class="link small">${o.status === 'in_progress' ? 'Clear in progress' : 'Mark in progress'}</button></form>
  </details>`}
</li>`;
}

function tileStat(c) {
  const hl = clientHealth(c);
  if (c.status === 'prospect') return ['gray', 'Prospect'];
  if (c.status !== 'active') return ['gray', 'Not active'];
  if (hl.overdue) return ['red', `${hl.overdue} overdue`];
  if (hl.setupLeft) return [hl.color === 'red' ? 'red' : 'yellow', `${hl.setupLeft} checklist item${hl.setupLeft === 1 ? '' : 's'} left`];
  if (hl.soon) return ['yellow', `${hl.soon} due this week`];
  return ['green', 'On track'];
}
function tile(c) {
  const [cls, stat] = tileStat(c);
  return `<a class="tile${c.status === 'active' ? '' : ' dim'}" style="--mod:${hueOf(c.slug)}" href="#c-${h(c.slug)}">
  <span class="mark" aria-hidden="true">${h(initials(c.name))}</span>
  <span class="name">${h(c.name)}</span>
  <span class="sub2">${h(c.entity || '')}</span>
  <span class="stat ${cls}">${h(stat)}</span>
</a>`;
}

function firmCard() {
  const f = S.data.clients.__firm ? null : (S.firm || null);
  const done = !!S.data.months['__firm:eftps_batch']?.closed;
  return `<details class="card"${done ? '' : ' open'}><summary>Your firm: one-time setup ${done ? '✓' : ''}</summary>
<p class="small">Register as an <b>EFTPS Batch Provider</b> so you can make every client's deposits from one login. Each client still gets enrolled under their own EIN (usually with a signed authorization such as Form 8655), and the IRS mails each business a confirmation.</p>
<p class="small">Also open <b>one</b> account with an e-file service for the 941 and 940. You add each client inside it as a business; clients don't need their own accounts.</p>
<form data-act="firm" class="row"><button name="a" value="${done ? 'undo' : 'done'}">${done ? 'Mark not done' : 'Mark Batch Provider signup done'}</button></form>
</details>`;
}

function homeView() {
  const cs = clients().sort((a, b) => a.name.localeCompare(b.name));
  return `${flashHtml()}
${cs.length ? `<div class="grid" style="margin-top:16px">${cs.map(tile).join('')}</div>` : '<p class="empty">No clients on this phone yet.</p>'}
<details class="card"><summary>Backup and restore</summary>
<p class="small">Everything saves on this phone. Always open the page from the home-screen icon, and download a backup now and then (save it to Dropbox).</p>
<div class="row"><button data-backup="1">Download backup</button></div>
<form data-act="restore" class="row"><label>Restore a backup, or load a bank data file <input type="file" name="file" accept=".json,application/json" required></label><button>Restore</button></form>
<p class="muted small">A backup replaces what's on this phone. A bank data file only adds transactions and month-end balances.</p>
</details>
<details class="card"><summary>Add a client</summary>
<form data-act="addclient" class="gform">
  <label>Owner's name <input name="name" required></label>
  <label>Business name <input name="entity"></label>
  <label>Status <select name="status"><option value="active">Active</option><option value="prospect">Prospect</option></select></label>
  <label>First payroll in this system <input type="date" name="startDate"></label>
  <label>Pay schedule <select name="payFrequency"><option value="">Choose later</option>${Object.entries(FREQ).map(([k, v]) => `<option value="${k}">${h(v)}</option>`).join('')}</select></label>
  <label>Already an S-corp with payroll before? <select name="priorPayroll"><option value="no">No, payroll is new (RT-6 rate 2.7%)</option><option value="yes">Yes, had payroll before</option></select></label>
  <label>If yes: Florida RT-6 rate from the RT-20 notice (%) <input name="rt6Pct" inputmode="decimal" placeholder="e.g. 1.2"></label>
  <label>Dropbox folder <input name="dropboxPath" placeholder="/Client Name"></label>
  <button class="pri">Add client</button>
</form></details>`;
}

function deadlinesView() {
  const f = S.filter;
  const opt = (v, l, cur) => `<option value="${h(v)}"${v === cur ? ' selected' : ''}>${h(l)}</option>`;
  const rows = allObligations().filter((o) => (!f.client || o.clientSlug === f.client) && (!f.type || o.type === f.type)
    && (f.status === 'open' ? o.status !== 'done' : f.status === 'done' ? o.status === 'done' : true));
  return `${flashHtml()}<h1>All deadlines</h1>
<div class="filters">
  <select data-filter="client" aria-label="Client">${opt('', 'All clients', f.client)}${clients().map((c) => opt(c.slug, c.name, f.client)).join('')}</select>
  <select data-filter="type" aria-label="Type">${opt('', 'All types', f.type)}${Object.entries(E.OBLIGATION_TYPES).map(([k, v]) => opt(k, v, f.type)).join('')}</select>
  <select data-filter="status" aria-label="Status">${opt('open', 'Not done', f.status)}${opt('done', 'Done', f.status)}${opt('', 'Any status', f.status)}</select>
</div>
<ul class="obs">${rows.slice(0, 300).map((o) => obRow(o, true)).join('') || '<li class="muted">No deadlines match.</li>'}</ul>
${rows.length > 300 ? `<p class="muted">Showing the first 300 of ${rows.length}. Filter by client to see the rest.</p>` : ''}`;
}

function clientView(slug) {
  const c = client(slug);
  if (!c) return `<p class="empty">Client not found. <a href="#">Back to clients</a></p>`;
  const hl = clientHealth(c);
  const years = yearsFor(c);
  const ty = Number(todayISO().slice(0, 4));
  const year = S.year && (years.includes(S.year) || S.tab === 'books') ? S.year : (years.includes(ty) ? ty : years[0] || ty);
  let body = '';
  if (!TABS.some((x) => x[0] === S.tab)) S.tab = 'setup';
  if (S.tab === 'schedule') body = filingsChecklist(c) || '<section class="card"><h2>Tax schedule</h2><p class="muted">Nothing scheduled yet.</p></section>';
  else if (S.tab === 'summary') { const fy = finYears(c); const sy = S.year && fy.includes(S.year) ? S.year : finDefault(c, fy); body = yearBar(fy, sy) + summaryView(buildSummary(c, sy), false); }
  else if (S.tab === 'calc') body = calcTab(c, year, years);
  else if (S.tab === 'issues') body = issuesTab(c);
  else body = setupTab(c);
  return `${flashHtml()}
<a class="back" href="#">‹ All clients</a>
<div class="hero" style="--mod:${hueOf(c.slug)}"><div class="chead"><div><h1>${h(c.name)}</h1><div class="muted">${h(c.entity || '')}${c.einLast4 ? ` · EIN ending ${h(c.einLast4)}` : ''}</div></div>${pill(hl.color, c.status === 'prospect' ? 'Prospect' : COLOR[hl.color])}</div></div>
<nav class="tabs" style="--mod:${hueOf(c.slug)}" aria-label="Client sections">${TABS.map(([k, v]) => { const n = k === 'issues' ? issuesFor(c).filter((x) => x[0] === 'bad').length : 0; return `<button data-tab="${k}"${k === S.tab ? ' aria-current="page"' : ''}>${v}${n ? ` <span class="badge">${n}</span>` : ''}</button>`; }).join('')}</nav>
${body}`;
}
const yearBar = (years, year) => (years.length > 1 ? `<div class="years">${years.map((y) => `<button data-year="${y}"${y === year ? ' aria-current="page"' : ''}>${y}</button>`).join('')}</div>` : '');

function scheduleLabel(o) {
  const p = String(o.period || '');
  const mon = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const qy = p.match(/^(\d{4})-Q(\d)$/);
  if (o.type === 'F941') return `Form 941 · Q${qy?.[2]} ${qy?.[1]}`;
  if (o.type === 'RT6') return `Florida RT-6 · Q${qy?.[2]} ${qy?.[1]}`;
  if (o.type === 'FED_DEPOSIT') return qy ? `Federal tax deposit · Q${qy[2]} ${qy[1]}` : `Federal tax deposit · ${mon(p)}`;
  if (o.type === 'FUTA_DEPOSIT') return `FUTA deposit · ${p}`;
  if (o.type === 'F940') return `Form 940 · ${p}`;
  if (o.type === 'W2W3') return `W-2 and W-3 · ${p}`;
  if (o.type === 'F1120S') return `Form 1120-S and K-1 · ${p}`;
  if (o.type === 'F1040') return `Form 1040 · ${p}`;
  if (o.type === 'F1099') return `1099-NEC (if contractors paid $2,000+) · ${p}`;
  if (o.type === 'FL_ANNUAL') return `Florida annual report (Sunbiz) · ${p}`;
  const en = p.match(/^(\d{4})-(\d)$/);
  if (o.type === 'EST_TAX' && en) return `1040-ES payment · ${['1st', '2nd', '3rd', '4th'][Number(en[2]) - 1]} for ${en[1]}`;
  return `${E.OBLIGATION_TYPES[o.type] || o.type} · ${p}`;
}
function depositTier(c) {
  const y = summaryYear(c);
  if (!E.TAX_TABLES[y]) return ['unknown', 'Not known yet', `No ${y} tax tables loaded.`];
  if (!E.PERIODS_PER_YEAR[c.payFrequency]) return ['unknown', 'Not known yet', 'Needs a pay schedule.'];
  if (c.depositSchedule === 'monthly' && (c.lookbackTotal || 0) <= 50000) return ['monthly', 'Monthly', 'Each month\'s payroll taxes are due by the 15th of the next month.'];
  const { plan, yearRuns } = planFor(c, y);
  const annual = sum(yearRuns, 'liability941');
  if (!(plan.projectedProfit > 0) || !(annual > 0)) return ['unknown', 'Not known yet', 'Needs a profit estimate (Calculator) or bank statements to project wages.'];
  if ((c.lookbackTotal || 0) > 50000) return ['semi', 'Semiweekly', 'Over $50,000 in the lookback period: deposit within days of each payday.'];
  const monthly = obligationsFor(c).some((o) => o.type === 'FED_DEPOSIT' && String(o.period).startsWith(String(y)) && /^\d{4}-\d{2}$/.test(String(o.period)));
  if (annual <= 1000) return ['annual', 'Annual (Form 944)', `About ${money0(annual)} for the year, under $1,000: can file one Form 944 instead of four 941s. Ask the IRS by April 1.`];
  if (monthly) return ['monthly', 'Monthly', `About ${money0(annual)} for the year: deposit by the 15th of the next month.`];
  return ['quarterly', 'Quarterly (with Form 941)', `About ${money0(annual)} for the year, under $2,500 a quarter: pay with each 941.`];
}
function depositLine(c) {
  if (c.status !== 'active') return '';
  const [k, name, why] = depositTier(c);
  return `<div class="tier ${k}"><span>Payroll tax deposits <button class="info" data-info aria-label="What is this?">i</button></span><b>${h(name)}</b><small>${h(why)}</small></div>
<dialog id="tierInfo" class="infobox"><h3>How often payroll taxes are paid</h3>
<p>Every paycheck has federal tax withheld plus Social Security and Medicare. The IRS sets how often the company sends that money in, based on how much it is:</p>
<ul>
<li><b>Annual (Form 944):</b> under $1,000 for the whole year (roughly under $5,000 in wages). Paid once a year. The IRS has to approve it.</li>
<li><b>Quarterly:</b> under $2,500 a quarter. Paid with each quarterly Form 941.</li>
<li><b>Monthly:</b> most S-corps. Each month's taxes are due by the 15th of the next month.</li>
<li><b>Semiweekly:</b> only for big payrolls (over $50,000 a year). Paid within days of each payday.</li>
</ul>
<p class="muted small">Florida RT-6 is separate and always paid every quarter.</p>
<form method="dialog"><button class="pri">Got it</button></form></dialog>`;
}
const dmy = (iso) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
function filingsChecklist(c) {
  if (!yearsFor(c).length) return '';
  const t = todayISO();
  const types = ['FED_DEPOSIT', 'F941', 'RT6', 'FUTA_DEPOSIT', 'F940', 'W2W3', 'F1099', 'F1120S', 'EST_TAX', 'F1040', 'FL_ANNUAL'];
  const obs = obligationsFor(c).filter((o) => types.includes(o.type) && !(o.type === 'FED_DEPOSIT' && /Q/.test(String(o.period))) && (o.status !== 'done' || o.completedAt >= E.addDays(t, -45)))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || types.indexOf(a.type) - types.indexOf(b.type));
  const shown = obs.filter((o) => o.status === 'done' || o.dueDate <= E.addDays(t, 410));
  const files = (list) => (list || []).map((f) => `<a href="#" data-file="${h(f.id)}">View</a>`).join(' ');
  const row = (o, n) => {
    const sub = o.status === 'done', acc = !!o.acceptedAt, hasProof = (o.proof || []).length > 0;
    const late = sub && o.completedAt > o.dueDate;
    const follow = sub && hasProof && !acc && o.completedAt <= E.addDays(t, -14);
    const cls = acc || (sub && !hasProof) ? 'ok' : follow || (!sub && o.dueDate < t) ? 'bad' : sub ? 'wait' : 'na';
    let state = '';
    if (sub) {
      state = `<span class="st ${late ? 'late' : 'good'}">Done ${dmy(o.completedAt)} · ${late ? 'Late' : 'On time'}</span> ${files(o.proof)}`;
      if (acc) state += `<br><span class="st good">Accepted ${dmy(o.acceptedAt)} ✓</span> ${files(o.acceptProof)}`;
      else if (hasProof) state += `<br><span class="st ${follow ? 'late' : 'wait'}">${follow ? 'Follow up: no acceptance yet' : 'Waiting for acceptance'}</span>`;
    }
    return `<tr class="sched ${cls}"><td class="n">${n}</td><td class="d">${dmy(o.dueDate)}</td><td>${h(scheduleLabel(o))}${/ADP/.test(o.note || '') ? ' <span class="muted small">(ADP files)</span>' : ''}${state ? `<div class="why">${state}</div>` : ''}</td><td class="t"><form data-act="toggleDone" data-k="${h(o.key)}"><button class="tog${sub ? ' on' : ''}" aria-pressed="${sub}">${sub ? 'Done' : 'Open'}</button></form></td></tr>`;
  };
  return `<section class="card"><h2>Tax schedule</h2>
${depositLine(c)}
${shown.length ? `<p class="count"><b>${shown.length}</b> deadlines · <b>${shown.filter((o) => o.status === 'done').length}</b> done</p><table class="schedtab"><thead><tr><th>#</th><th>Date</th><th>Form</th><th></th></tr></thead><tbody>${shown.map((o, i) => row(o, i + 1)).join('')}</tbody></table>` : '<p class="muted">Nothing scheduled yet. Set the pay schedule in Settings.</p>'}
</section>`;
}

// ---------- issues (only Bryce sees these) ----------
function issuesFor(c) {
  return memo(`issues:${c.slug}`, () => {
    const out = [];
    const t = todayISO();
    if (c.status !== 'active') return out;
    const add = (lvl, text, tag) => out.push(tag ? [lvl, text, tag] : [lvl, text]);
    if (!c.startDate) { add('bad', 'No first payroll date, so nothing can be scheduled or projected.'); return out; }
    if (!E.PERIODS_PER_YEAR[c.payFrequency]) add('bad', 'No pay schedule, so paychecks, taxes and the projection can\'t be calculated.');
    if (!rt6Known(c)) out.push(['warn', `RT-6 rate not confirmed. Using ${(Number(c.rt6Rate || 0.027) * 100).toFixed(2).replace(/\.?0+$/, '')}% (the new-employer rate). This client had payroll before, so Florida may have assigned its own rate: check the RT-20 rate notice and enter it here.`, 'rt6']);
    // bank statements: every month from the start through last month needs one
    const lastMonth = (() => { const d = new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 2, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; })();
    const have = new Set(Object.values(S.data.transactions).filter((x) => x.client === c.slug).map((x) => x.month));
    const missing = [];
    for (let ym = c.startDate.slice(0, 7); ym <= lastMonth; ) { if (!have.has(ym)) missing.push(ym); const [y, m] = ym.split('-').map(Number); ym = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`; }
    const mname = (ym) => `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
    if (missing.length) add('bad', `Missing bank statement${missing.length > 1 ? 's' : ''}: ${missing.map(mname).join(', ')}. Business income, expenses and the projection are incomplete.`);
    const y = summaryYear(c);
    const closed = Object.values(monthsFor(c.slug, y)).filter((m) => m.closed).length;
    if (!closed && (c.manualProfit === null || c.manualProfit === undefined || c.manualProfit === '')) add('bad', `No profit estimate for ${y} and no bank statements yet, so projected income and tax are guesses. Enter the expected profit on the Calculator.`);
    const qs = Object.values(S.data.transactions).filter((x) => x.client === c.slug && x.question && !x.answer).length;
    if (qs) add('warn', `${qs} bank transaction${qs > 1 ? 's' : ''} waiting on an answer from the client.`);
    const unc = Object.values(S.data.transactions).filter((x) => x.client === c.slug && (!x.category || x.category === 'uncategorized')).length;
    if (unc) add('warn', `${unc} bank transaction${unc > 1 ? 's' : ''} not categorized yet. Pick a category below; they count toward profit once labeled.`, 'unc');
    const est = c.est || {};
    const open = setupFor(c).filter((x) => x.status !== 'done' && x.status !== 'not_needed');
    if (open.length && c.startDate <= E.addDays(t, 30)) add(c.startDate <= t ? 'bad' : 'warn', `${open.length} setup step${open.length > 1 ? 's' : ''} still open and payroll starts ${fmtDate(c.startDate)}: ${open.map((x) => x.label).join(', ')}.`);
    for (const o of obligationsFor(c)) {
      if (!['FED_DEPOSIT', 'F941', 'RT6', 'F940', 'W2W3', 'FUTA_DEPOSIT', 'EST_TAX', 'F1120S', 'F1040', 'F1099', 'FL_ANNUAL'].includes(o.type) || /ADP/.test(o.note || '')) continue;
      if (o.status !== 'done' && o.dueDate < t) add('bad', `Overdue: ${scheduleLabel(o)} was due ${fmtDate(o.dueDate)}.`);
      else if (o.status === 'done' && (o.proof || []).length && !o.acceptedAt && o.completedAt <= E.addDays(t, -14) && o.type !== 'EST_TAX') add('bad', `Follow up: ${scheduleLabel(o)} submitted ${fmtDate(o.completedAt)}, no acceptance yet.`);
      else if (o.status !== 'done' && o.dueDate <= E.addDays(t, 7)) add('warn', `Due this week: ${scheduleLabel(o)} by ${fmtDate(o.dueDate)}.`);
    }
    if (E.TAX_TABLES[y] && !E.TAX_TABLES[y].withholdingOfficial) add('warn', `${y} withholding uses provisional tables until the IRS releases the official ones.`);
    return out.sort((a, b) => (a[0] === b[0] ? 0 : a[0] === 'bad' ? -1 : 1));
  });
}
// 2.7% is right for new payroll; anyone who had payroll before needs the rate from their RT-20 notice.
function rt6Known(c) {
  if (c.rt6Known === true) return true;
  const prior = c.priorPayroll ?? !!c.adp2026;
  return !prior;
}
const dmyFmt = (iso) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
function uncList(c) {
  const rows = Object.values(S.data.transactions).filter((x) => x.client === c.slug && (!x.category || x.category === 'uncategorized')).sort(byDate).slice(0, 60);
  return `<div class="unclist">${rows.map((t) => `<form data-act="txedit" data-id="${h(t._id)}" class="uncrow">
  <span class="ud">${h(dmyFmt(t.date))}</span><b class="ua">${money(t.amount)}</b><span class="ux">${h(t.description)}</span>
  <select name="category" data-autosave aria-label="Category for ${h(t.description)}">${E.CATEGORIES.map((k) => `<option value="${k.code}"${k.code === 'uncategorized' ? ' selected' : ''}>${h(k.name)}</option>`).join('')}</select></form>`).join('')}</div>`;
}
function issuesTab(c) {
  const list = issuesFor(c);
  return `<section class="card"><h2>Issues <span class="muted small">only you see this</span></h2>
${list.length ? `<ul class="plain">${list.map((x) => `<li class="chk ${x[0] === 'bad' ? 'bad' : 'wait'}"><span class="dot" aria-hidden="true"></span><span>${h(x[1])}${x[2] === 'unc' ? uncList(c) : ''}${x[2] === 'rt6' ? `<form data-act="rt6rate" class="inline"><input name="rt6Pct" inputmode="decimal" value="${(Number(c.rt6Rate || 0.027) * 100).toFixed(2).replace(/\.?0+$/, '')}" aria-label="RT-6 rate in percent"><span>%</span><button class="pri">Save rate</button></form>` : ''}</span></li>`).join('')}</ul>` : '<p class="big">Nothing missing. ✓</p>'}
</section>`;
}

function setupTab(c) {
  return `<section class="card"><h2>Setup checklist</h2>
<ol class="steps">${setupFor(c).map((s, i) => { const done = s.status === 'done'; return `<li class="step ${done ? 'done' : 'open'}">
  <span><span class="num">${i + 1}.</span> ${h(s.label)}</span>
  <form data-act="toggleStep" data-step="${h(s.step)}"><button class="tog${done ? ' on' : ''}" aria-pressed="${done}">${done ? 'Done' : 'Open'}</button></form>
</li>`; }).join('')}</ol></section>`;
}

function paycheckTable(p, c, withSave) {
  return `<div class="preview">
<h3>Paycheck ${h(fmtDate(p.payDate))}${p.periodStart ? ` <span class="muted small">(pay period ${h(fmtDate(p.periodStart))} to ${h(fmtDate(p.periodEnd))})</span>` : ''}</h3>
${p.provisionalTables ? '<p class="flash warn small">Uses the provisional 2027 withholding tables.</p>' : ''}
<div class="grid2">
<table class="kv"><tbody>
<tr><th>Gross wages</th><td>${money(p.gross)}</td></tr>
<tr><th>Federal income tax</th><td>−${money(p.fit)}</td></tr>
<tr><th>Social Security (6.2%)</th><td>−${money(p.ssEe)}</td></tr>
<tr><th>Medicare (1.45%)</th><td>−${money(p.medEe)}</td></tr>
${p.addlMed ? `<tr><th>Additional Medicare (0.9%)</th><td>−${money(p.addlMed)}</td></tr>` : ''}
<tr class="total"><th>Net pay</th><td>${money(p.net)}</td></tr>
${p.healthInsurance ? `<tr><th>Health insurance (W-2 box 1 only)</th><td>${money(p.healthInsurance)}</td></tr>` : ''}
</tbody></table>
<table class="kv"><tbody>
<tr><th>Employer Social Security</th><td>${money(p.ssEr)}</td></tr>
<tr><th>Employer Medicare</th><td>${money(p.medEr)}</td></tr>
<tr><th>FUTA (0.6%)</th><td>${money(p.futa)}</td></tr>
<tr><th>Florida RT-6 (${h((p.rt6Rate * 100).toFixed(2))}%)</th><td>${money(p.rt6)}</td></tr>
<tr class="total"><th>Total cost to company</th><td>${money(p.totalCost)}</td></tr>
<tr><th>Federal deposit liability (941)</th><td>${money(p.liability941)}</td></tr>
</tbody></table></div>
${withSave ? `<form data-act="savepay" data-pd="${h(p.payDate)}" data-g="${h(p.gross)}" class="row"><button class="pri">Save paycheck</button><span class="muted small">Saving updates deposits and deadlines.</span></form>` : ''}
</div>`;
}

function payrollTab(c, year, years) {
  if (!c.payFrequency) return `<section class="card"><h2>Payroll</h2><p>Choose a pay schedule on the Settings tab first.</p><button data-tab="settings">Open settings</button></section>`;
  if (!years.length) return `<section class="card"><h2>Payroll</h2><p class="muted">Set the client to active with a first payroll date on the Settings tab.</p></section>`;
  const { plan, saved, nextDate, books } = planFor(c, year);
  const t = E.TAX_TABLES[year];
  let preview = '';
  if (S.preview && S.preview.slug === c.slug) {
    try { preview = paycheckTable(previewPaycheck(c, S.preview.payDate, S.preview.gross), c, true); } catch (e) { preview = `<p class="flash err">${h(e.message)}</p>`; }
  }
  const pct = Math.round(plan.wagePct * 100);
  return `${!t.withholdingOfficial ? `<div class="flash warn">${year} withholding tables are provisional. They're built from the ${year} brackets the way the IRS builds them; swap in the official ${year} Pub 15-T when it comes out.</div>` : ''}
${yearBar(years, year)}
<section class="card"><h2>Wage plan ${year}</h2>
<div class="grid2">
  <div><div class="muted small">Projected profit (${h(books.projection.basis)})</div><div class="big">${money0(plan.projectedProfit)}</div></div>
  <div><div class="muted small">Wages ${pct}% / distributions ${100 - pct}%</div><div class="big">${money0(plan.annualTarget)} / ${money0(plan.distributions)}</div></div>
  <div><div class="muted small">Paid so far</div><div class="big">${money0(plan.ytdWages)}</div></div>
  <div><div class="muted small">Each paycheck (${plan.paychecksLeft} left)</div><div class="big">${money(plan.perPaycheck)}</div></div>
</div>
${plan.warnings.map((w) => `<p class="flash warn">${h(w)}</p>`).join('')}
<form data-act="wage" class="row">
  <label>Wage % of profit <input type="number" name="wagePct" min="0" max="100" step="1" value="${pct}" class="short"></label>
  <label>Profit estimate for the year <input type="number" name="manualProfit" step="100" value="${h(c.manualProfit ?? '')}" placeholder="From the books" class="short"></label>
  <button>Update plan</button>
</form>
<p class="muted small">Employer taxes on the planned wages: ${money(plan.employerTaxes)}. ${h(FREQ[c.payFrequency])}.</p>
</section>
<section class="card"><h2>Run payroll</h2>
${nextDate ? `<form data-act="preview" class="row">
  <label>Pay date <input type="date" name="payDate" value="${h(S.preview?.slug === c.slug ? S.preview.payDate : nextDate.payDate)}" required></label>
  <label>Gross pay <input type="number" step="0.01" name="gross" value="${h(S.preview?.slug === c.slug ? S.preview.gross : plan.perPaycheck)}" class="short"></label>
  <button class="pri">Preview</button>
</form>` : '<p class="muted">Every paycheck for this year is saved.</p>'}
${preview}
</section>
<section class="card"><h2>Paychecks ${year}</h2>
${saved.length ? `<div class="scroll"><table class="stacked"><thead><tr><th>Pay date</th><th>Gross</th><th>Federal tax</th><th>Social Security</th><th>Medicare</th><th>Net</th><th>941 liability</th><th></th></tr></thead><tbody>
${saved.map((p) => `<tr><td data-l="Pay date">${h(fmtDate(p.payDate))}</td><td data-l="Gross">${money(p.gross)}</td><td data-l="Federal tax">${money(p.fit)}</td><td data-l="Social Security">${money(p.ssEe)}</td><td data-l="Medicare">${money(r2(p.medEe + p.addlMed))}</td><td data-l="Net"><strong>${money(p.net)}</strong></td><td data-l="941 liability">${money(p.liability941)}</td><td><button class="link small" data-stub="${h(p.payDate)}">Pay stub</button> <button class="link small" data-delpay="${h(p.payDate)}">Delete</button></td></tr>`).join('')}
</tbody></table></div>` : '<p class="muted">No paychecks saved yet.</p>'}
${S.stub && S.stub.slug === c.slug ? stubView(c, S.stub.payDate) : ''}
</section>`;
}

function stubView(c, payDate) {
  const year = Number(payDate.slice(0, 4));
  const runs = payrunsFor(c.slug, year).filter((p) => p.payDate <= payDate);
  const p = runs.find((x) => x.payDate === payDate);
  if (!p) return '';
  const ytd = { gross: sum(runs, 'gross'), fit: sum(runs, 'fit'), ss: sum(runs, 'ssEe'), med: r2(sum(runs, 'medEe') + sum(runs, 'addlMed')), net: sum(runs, 'net') };
  return `<div class="stub" id="stub"><h3>${h(c.entity || c.name)}</h3>
<p class="small">Employee: <strong>${h(c.name)}</strong> · Pay date ${h(fmtDate(p.payDate))}${p.periodStart ? ` · Period ${h(fmtDate(p.periodStart))} to ${h(fmtDate(p.periodEnd))}` : ''}</p>
<table class="kv"><thead><tr><th></th><th>This check</th><th>Year to date</th></tr></thead><tbody>
<tr><th>Gross wages</th><td>${money(p.gross)}</td><td>${money(ytd.gross)}</td></tr>
<tr><th>Federal income tax</th><td>${money(p.fit)}</td><td>${money(ytd.fit)}</td></tr>
<tr><th>Social Security</th><td>${money(p.ssEe)}</td><td>${money(ytd.ss)}</td></tr>
<tr><th>Medicare</th><td>${money(r2(p.medEe + p.addlMed))}</td><td>${money(ytd.med)}</td></tr>
<tr class="total"><th>Net pay</th><td>${money(p.net)}</td><td>${money(ytd.net)}</td></tr>
</tbody></table>
<p class="muted small">Take a screenshot to send this stub to the client.</p>
<button class="link" data-stub="">Close</button></div>`;
}

function deadlinesTab(c) {
  const rows = obligationsFor(c).filter((o) => (S.show === 'open' ? o.status !== 'done' : S.show === 'done' ? o.status === 'done' : true));
  const b = (k, l) => `<button data-show="${k}"${S.show === k ? ' aria-current="page"' : ''}>${l}</button>`;
  return `<nav class="sub">${b('open', 'Open')}${b('done', 'Done')}${b('all', 'All')}</nav>
<ul class="obs">${rows.map((o) => obRow(o, false)).join('') || '<li class="muted">Nothing here.</li>'}</ul>`;
}

function booksTab(c, year, years) {
  const books = booksSummary(c, year);
  const tx = txFor(c.slug, year);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);
  const catOpts = (cur) => E.CATEGORIES.map((k) => `<option value="${k.code}"${k.code === cur ? ' selected' : ''}>${h(k.name)}</option>`).join('');
  const shown = S.txMonth && S.txMonth.startsWith(String(year)) ? tx.filter((t) => t.month === S.txMonth) : tx;
  const first = h(c.name.split(' ')[0]);
  const qText = books.openQuestions.length ? `Hi ${c.name.split(' ')[0]}, a few quick questions about recent transactions:\n${books.openQuestions.map((q) => `- ${q.date} ${q.description} (${money(q.amount)}): ${q.question}`).join('\n')}` : '';
  return `${yearBar(years, year)}
<section class="card"><h2>Months</h2>
<div class="months">${months.map((m) => {
    const r = books.months[m] || {};
    return `<div class="mon ${r.closed ? 'closed' : r.statementReceived ? 'received' : ''}">
  <button class="link" data-month="${m}"><strong>${new Date(year, Number(m.slice(5)) - 1, 1).toLocaleDateString('en-US', { month: 'short' })}</strong></button>
  <div class="small">${r.closed ? 'Closed' : r.statementReceived ? 'Statement in' : 'No statement'}</div>
  <form data-act="month" data-m="${m}">
    ${!r.statementReceived ? '<button class="link small" name="a" value="received">Statement in</button>' : ''}
    ${r.closed ? '<button class="link small" name="a" value="reopen">Reopen</button>' : '<button class="link small" name="a" value="close">Close month</button>'}
  </form></div>`;
  }).join('')}</div>
<p class="muted small">Closing a month counts its transactions toward the projected profit used by the wage plan and estimated tax.</p>
</section>
<section class="card"><h2>Profit and loss ${year}</h2>
<div class="grid2">
  <div><div class="muted small">Income</div><div class="big">${money0(books.pl.income)}</div></div>
  <div><div class="muted small">Expenses</div><div class="big">${money0(books.pl.expense)}</div></div>
  <div><div class="muted small">Net before owner pay</div><div class="big">${money0(books.pl.net)}</div></div>
  <div><div class="muted small">Projected full year</div><div class="big">${money0(books.projection.projected)}</div><div class="muted small">${h(books.projection.basis)}</div></div>
</div>
${books.pl.uncategorized ? `<p class="flash warn">${books.pl.uncategorized} transaction(s) still need a category.</p>` : ''}
</section>
${qText ? `<section class="card"><h2>Questions for ${first}</h2><textarea readonly rows="${Math.min(10, books.openQuestions.length + 2)}" id="qtext">${h(qText)}</textarea><div class="row"><button data-copy="qtext">Copy</button><span class="muted small">Paste into a text or email, then record answers below.</span></div></section>` : ''}
<section class="card"><h2>Transactions${S.txMonth && S.txMonth.startsWith(String(year)) ? ` · ${h(S.txMonth)} <button class="link small" data-month="">Show all</button>` : ''}</h2>
<details><summary>Import a bank CSV or add a transaction</summary>
<form data-act="csv" class="row"><label>Bank CSV <input type="file" name="csv" accept=".csv,text/csv" required></label><button>Import</button></form>
<form data-act="tx" class="row">
  <label>Date <input type="date" name="date" required></label>
  <label>Description <input name="description" required></label>
  <label>Amount (+ in, − out) <input type="number" step="0.01" name="amount" required class="short"></label>
  <label>Category <select name="category">${catOpts('uncategorized')}</select></label>
  <button>Add</button>
</form></details>
<div class="scroll"><table class="stacked"><thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Category and question</th></tr></thead><tbody>
${shown.map((t) => `<tr${t.category === 'uncategorized' ? ' class="needs"' : ''}><td data-l="Date">${h(t.date)}</td><td data-l="Description">${h(t.description)}</td><td data-l="Amount" class="num">${money(t.amount)}</td>
<td data-l="Category"><form data-act="txedit" data-id="${h(t._id)}" class="stack">
  <select name="category" data-autosave aria-label="Category">${catOpts(t.category)}</select>
  <input name="question" value="${h(t.question || '')}" placeholder="Question for the client" aria-label="Question">
  ${t.question ? `<input name="answer" value="${h(t.answer || '')}" placeholder="Client's answer" aria-label="Answer">` : ''}
  <button class="link small">Save</button></form></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No transactions.</td></tr>'}
</tbody></table></div>
</section>`;
}

function estimatesTab(c, year, years) {
  const est = years.length ? estimatedTax(c, year) : null;
  if (!est) return `<section class="card"><h2>Estimated tax</h2><p class="muted">Set the client to active with a first payroll date on the Settings tab.</p></section>`;
  const e = c.est || {};
  const payments = estPaymentsFor(c.slug, year);
  return `${yearBar(years, year)}
<section class="card"><h2>${year} estimated tax: ${h(est.label)}</h2>
<div class="grid2">
  <div><div class="muted small">Projected tax</div><div class="big">${money0(est.projectedTax)}</div><div class="muted small">AGI ${money0(est.projection.agi)} · taxable ${money0(est.projection.taxable)} · QBI deduction ${money0(est.projection.qbiDeduction)}</div></div>
  <div><div class="muted small">Required for the year (${h(est.method)})</div><div class="big">${money0(est.requiredAnnual)}</div></div>
  <div><div class="muted small">Withholding for the full year</div><div class="big">${money0(est.withholding)}</div></div>
  <div><div class="muted small">1040-ES paid</div><div class="big">${money0(est.totalPaid)}</div></div>
</div>
${est.nextDue ? `<p class="big">Recommended payment by ${h(fmtDate(est.nextDue.dueDate))}: ${money0(est.recommendedNext)}</p>` : ''}
${est.extraWithholdingPerPaycheck ? `<p class="muted">Or add ${money(est.extraWithholdingPerPaycheck)} of extra withholding to each paycheck (W-4 Step 4c) to cover the rest of the year.</p>` : ''}
${est.flags.map((f) => `<p class="flash warn">${h(f)}</p>`).join('')}
<div class="scroll"><table class="stacked"><thead><tr><th>Due</th><th>Required by then</th><th>Withholding credit</th><th>1040-ES paid</th><th>Ahead or behind</th></tr></thead><tbody>
${est.installments.map((i) => `<tr><td data-l="Due">${h(fmtDate(i.dueDate))}</td><td data-l="Required">${money0(i.required)}</td><td data-l="Withholding">${money0(i.withheldCredit)}</td><td data-l="Paid">${money0(i.estPaid)}</td><td data-l="Position" class="${i.position < 0 ? 'neg' : 'pos'}">${i.position < 0 ? 'Behind ' : 'Ahead '}${money0(Math.abs(i.position))}</td></tr>`).join('')}
</tbody></table></div>
<p class="muted small">Withholding counts as paid evenly through the year. Wages ${money0(est.wages)} and K-1 income ${money0(est.k1)} come from the wage plan and the books.</p>
</section>
<section class="card"><h2>Record a 1040-ES payment</h2>
<form data-act="estpay" data-y="${year}" class="row">
  <label>Date <input type="date" name="date" required></label>
  <label>Amount <input type="number" step="0.01" name="amount" required class="short"></label>
  <label>Confirmation <input name="confirmation"></label>
  <label>Proof <input type="file" name="proof" accept=".pdf,image/*"></label>
  <button class="pri">Save</button>
</form>
${payments.length ? `<ul class="plain">${payments.map((p) => `<li>${h(fmtDate(p.date))} · ${money(p.amount)}${p.confirmation ? ` · ${h(p.confirmation)}` : ''}${proofList(p.proof)}</li>`).join('')}</ul>` : ''}
</section>
<section class="card"><h2>Owner's tax details</h2>
<form data-act="estset" class="gform">
  <label>Filing status <select name="filingStatus">${[['single', 'Single'], ['mfj', 'Married filing jointly'], ['hoh', 'Head of household'], ['mfs', 'Married filing separately']].map(([v, l]) => `<option value="${v}"${(e.filingStatus || 'single') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
  <label>Last year's total tax <input type="number" step="1" name="priorYearTax" value="${h(e.priorYearTax ?? '')}"></label>
  <label>Last year's AGI <input type="number" step="1" name="priorYearAgi" value="${h(e.priorYearAgi ?? '')}"></label>
  <label>Other household income <input type="number" step="1" name="otherIncome" value="${h(e.otherIncome ?? '')}"></label>
  <label>Other withholding <input type="number" step="1" name="otherWithholding" value="${h(e.otherWithholding ?? '')}"></label>
  <label>Credits (child tax credit and similar) <input type="number" step="1" name="credits" value="${h(e.credits ?? '')}"></label>
  <button>Save</button>
</form></section>`;
}

// ---------- calculator ----------
function calcTab(c, year, years) {
  if (!years.length) return `<section class="card"><h2>Payroll calculator</h2><p class="muted">This client needs to be active with a first payroll date.</p></section>`;
  const { plan, saved, nextDate, dates } = planFor(c, year);
  const periods = E.PERIODS_PER_YEAR[c.payFrequency];
  const profitSaved = c.manualProfit ?? plan.projectedProfit ?? null;
  const cs = S.calc && S.calc.slug === c.slug ? S.calc : { slug: c.slug, mode: 'total', amount: '' };
  const mode = cs.mode === 'gross' ? 'gross' : 'total';
  const payDate = nextDate?.payDate || dates[dates.length - 1]?.payDate || `${year}-12-31`;
  const left = Math.max(1, dates.filter((d) => d.payDate >= payDate).length);
  const rt6pct = (Number(c.rt6Rate ?? 0.027) * 100).toFixed(2).replace(/\.?0+$/, '');
  const FS = { single: 'single', mfj: 'married filing jointly', hoh: 'head of household', mfs: 'married filing separately' };
  const fs = c.est?.filingStatus || (c.w4?.filingStatus === 'mfj' ? 'mfj' : c.w4?.filingStatus === 'hoh' ? 'hoh' : 'single');
  const amountLabel = mode === 'total' ? 'Total cash needed for this paycheck' : 'Gross wages for this paycheck';
  const amountHelp = mode === 'total' ? 'Everything coming out of the business account: net pay plus every tax.' : "The owner's pay before any taxes come out.";
  const head = `${yearBar(years, year)}<section class="card"><h2>Payroll calculator <span class="muted small">only you see this</span></h2>
<p class="calcctx">${periods ? `<b>${h(FREQ[c.payFrequency] || '')}</b> · next paycheck ${h(fmtDate(payDate))} · ${left} left in ${year}` : 'No pay schedule yet'}</p>
<form data-act="calc" id="calcf" class="calcform">
  <div class="calcmodes" role="radiogroup" aria-label="What are you entering?">${[['total', 'Total cash needed'], ['gross', 'Gross wages']].map(([k, l]) => `<label class="mode"><input type="radio" name="mode" value="${k}" data-resubmit${mode === k ? ' checked' : ''}> ${l}</label>`).join('')}</div>
  <label class="amt"><span>${amountLabel}</span><span class="moneyin"><span aria-hidden="true">$</span><input type="number" step="0.01" min="0" name="gross" value="${h(cs.amount ?? '')}" inputmode="decimal" placeholder="0.00"></span><small>${amountHelp}</small></label>
  <label class="amt"><span>Federal income tax to withhold <em class="muted small">optional</em></span><span class="moneyin"><span aria-hidden="true">$</span><input type="number" step="0.01" min="0" name="fit" value="${h(cs.fit ?? '')}" inputmode="decimal" placeholder="Automatic"></span><small>Leave blank to use the projection (the year's tax + 5%). Enter an amount to withhold exactly that instead.</small></label>
  <button class="pri">Calculate</button>
</form>`;
  if (!periods) return `${head}<p class="flash warn">This client needs a pay schedule first.</p></section>`;
  const savedBox = `<section class="card"><h2>Saved paychecks ${year}</h2>
${saved.length ? `<table class="kv calcres"><tbody>
${krow(`Paychecks saved`, String(saved.length))}
${krow('Wages paid so far', money(sum(saved, 'gross')))}
${krow('Federal income tax withheld so far', money(sum(saved, 'fit')))}
${krow('Wages counted toward the $7,000 FUTA / RT-6 limit', money(Math.min(7000, sum(saved, 'futaWages'))))}
</tbody></table>
<div class="scroll"><table class="stacked"><thead><tr><th>Pay date</th><th>Gross</th><th>Federal tax</th><th>Net</th><th>Total cash</th><th></th></tr></thead><tbody>
${saved.slice().reverse().map((q) => `<tr><td data-l="Pay date">${h(fmtDate(q.payDate))}</td><td data-l="Gross">${money(q.gross)}</td><td data-l="Federal tax">${money(q.fit)}</td><td data-l="Net"><strong>${money(q.net)}</strong></td><td data-l="Total cash">${money(q.totalCost)}</td><td><button class="link small" data-delpay="${h(q.payDate)}">Delete</button></td></tr>`).join('')}
</tbody></table></div>` : `<p class="muted">None yet. After you run a paycheck, tap <b>Save this paycheck</b> so the next one knows what's already been paid and withheld this year.</p>`}
</section>`;
  const profitBox = (yr) => savedBox + `<section class="card"><h2>Yearly picture <span class="muted small">sets the withholding</span></h2>
<p class="muted small">Federal withholding is sized so the owner's whole federal income tax for ${year} is covered by payroll. That tax depends on what the business makes over the full year, so it uses this estimate. You only need to update it when the estimate changes.</p>
<div class="calcform"><label class="amt"><span>Expected business profit for ${year}</span><span class="moneyin"><span aria-hidden="true">$</span><input type="number" step="100" min="0" name="profit" form="calcf" value="${h(cs.profit ?? profitSaved ?? '')}" inputmode="decimal" placeholder="0"></span><small>Income minus expenses for the whole year, before the owner's wages. Press Calculate to apply.</small></label></div>
${yr ? `<table class="kv"><tbody>
${krow(`Wages for the year (this paycheck × ${left}${yr.wages > yr.gross * left + 0.01 ? ' + paid so far' : ''})`, money0(yr.wages))}
${krow('Distributions (profit after wages and company payroll taxes)', money0(yr.k1))}
${krow('Total income (AGI)', money0(yr.agi))}
${krow('Standard deduction', `−${money0(yr.standardDeduction)}`)}
${krow('QBI deduction (20% of distributions)', `−${money0(yr.qbi)}`)}
${krow('Taxable income', money0(yr.taxable))}
${bracketRows(year, yr.taxable, fs)}
${krow('Federal income tax for the year', money0(yr.tax), 'total')}
${krow(`Withholding target (tax + ${Math.round(yr.cushion * 100)}% so they get a small refund)`, money0(yr.goal))}
${krow('Already withheld this year', money0(yr.withheldBefore))}
${krow(`Still to withhold, over ${left} paycheck${left > 1 ? 's' : ''}`, money0(yr.stillOwed))}
</tbody></table>
${yr.flags.map((f) => `<p class="flash warn small">${h(f)}</p>`).join('')}
<p class="muted small">Assumes this paycheck repeats for the rest of the year, ${h(FS[fs])} filing status, the standard deduction, no credits and no income besides this S-corp.${yr.provisional ? ' The IRS table amount uses provisional 2027 tables until the official Pub 15-T is out.' : ''}</p>` : ''}
</section>`;
  if (cs.amount === '' || cs.amount === undefined || cs.amount === null || !(Number(cs.amount) > 0)) {
    return `${head}<p class="muted">${mode === 'total' ? 'Enter the total cash needed to see where every dollar goes.' : 'Enter the gross wages to see every tax and the total cash needed.'}</p></section>${profitBox(null)}`;
  }
  let r;
  try {
    const before = saved.filter((p) => p.payDate < payDate);
    r = E.payrollCalc({
      year, mode, amount: Number(cs.amount) || 0, periodsPerYear: periods, w4: c.w4,
      ytd: E.ytdFrom(saved, year, payDate), fitWithheldYtd: before.reduce((a, p) => a + (Number(p.fit) || 0), 0),
      paychecksLeft: left, profit: Number(cs.profit ?? profitSaved) || 0,
      rt6Rate: c.rt6Rate, filingStatus: fs, otherIncome: Number(c.est?.otherIncome) || 0, credits: Number(c.est?.credits) || 0,
      fitOverride: cs.fit === '' || cs.fit === undefined || cs.fit === null ? null : Number(cs.fit),
    });
  } catch (e) { return `${head}<p class="flash err">${h(e.message)}</p></section>${profitBox(null)}`; }
  const e = r.employee, er = r.employer, p = r.pay, yr = { ...r.year_, gross: r.gross, provisional: r.provisionalTables };
  {
    const { ytdAfter, ...pcRec } = E.computePaycheck({ year, gross: r.gross, periodsPerYear: periods, w4: c.w4, ytd: E.ytdFrom(saved, year, payDate), rt6Rate: c.rt6Rate });
    const dd = dates.find((d) => d.payDate === payDate) || {};
    const diff = r2(e.fit - pcRec.fit); // the calculator's withholding (automatic or yours) replaces the table amount
    S.calcSave = { slug: c.slug, year, rec: { ...pcRec, fit: e.fit, fitTable: pcRec.fit, fitManual: !!e.fitManual, employeeTaxes: r2(pcRec.employeeTaxes + diff), net: r2(pcRec.net - diff), liability941: r2(pcRec.liability941 + diff), payDate, periodStart: dd.periodStart || null, periodEnd: dd.periodEnd || null } };
  }
  const noProfit = !(Number(cs.profit ?? profitSaved) > 0);
  return `${head}
<div class="hcards three big">
  <div class="hc out"><span>${mode === 'total' ? 'Gross wages for this paycheck' : 'Total cash needed'}</span><b>${money(mode === 'total' ? r.gross : p.total)}</b><small>${mode === 'total' ? `From ${money(p.total)} total cash` : `Out of the business account for ${money(r.gross)} of wages`}</small></div>
</div>
<table class="kv calcres"><caption>Where the cash goes</caption><tbody>
${krow("Owner's bank account (net pay)", money(p.toOwner))}
${krow('IRS through EFTPS', money(p.toIrs))}
${krow('Florida RT-6 (with the quarterly report)', money(p.toFlorida))}
${krow('FUTA (with the 940)', money(p.futa))}
${krow('Total cash needed', money(p.total), 'total')}
</tbody></table>
${r.leftover > 0 ? `<p class="muted small">${money(r.leftover)} of the amount entered is left over because taxes round to the cent.</p>` : ''}
<div class="grid2">
<table class="kv calcres"><caption>Owner's paycheck</caption><tbody>
${krow('Gross wages', money(r.gross))}
${krow('Federal income tax withheld', `−${money(e.fit)}`)}
${krow('Social Security (6.2%)', `−${money(e.ssEe)}`)}
${krow('Medicare (1.45%)', `−${money(e.medEe)}`)}
${e.addlMed ? krow('Additional Medicare (0.9%)', `−${money(e.addlMed)}`) : ''}
${krow('Net pay', money(e.net), 'total')}
</tbody></table>
<table class="kv calcres"><caption>Company's share of taxes</caption><tbody>
${krow('Social Security (6.2%)', money(er.ssEr))}
${krow('Medicare (1.45%)', money(er.medEr))}
${krow('FUTA (0.6%, first $7,000)', money(er.futa))}
${krow(`RT-6 (${rt6pct}%, first $7,000)${rt6Known(c) ? '' : ' · rate not confirmed'}`, money(er.rt6))}
${krow('Total', money(er.total), 'total')}
</tbody></table>
</div>
${(() => {
  const actualCheck = r2(Math.max(0, yr.tax - yr.withheldBefore) / left);
  const pct = Math.round(yr.cushion * 100);
  return `<table class="taxcomp"><caption>Owner's federal income tax</caption>
<thead><tr><th></th><th>Actual tax</th><th>With ${pct}% cushion</th></tr></thead><tbody>
<tr><th>For the year</th><td>${money(yr.tax)}</td><td>${money(yr.goal)}</td></tr>
<tr><th>Per paycheck (${left} left${yr.withheldBefore > 0 ? ', after what\'s already withheld' : ''})</th><td>${money(actualCheck)}</td><td>${money(yr.perCheckTarget)}</td></tr>
<tr class="cush"><th>The ${pct}% cushion</th><td></td><td>+${money(r2(yr.goal - yr.tax))} a year · +${money(r2(yr.perCheckTarget - actualCheck))} a check</td></tr>
</tbody></table>
<p class="muted small">Actual tax is the projected federal income tax on the owner's 1040 for ${year} (wages + distributions; breakdown under Yearly picture). The cushion is extra so they get a small refund instead of owing.</p>`;
})()}
<div class="callout"><span>Federal income tax withholding${e.fitManual ? ' · your amount' : ''}</span><b>${money(e.fit)} this paycheck</b><small>${e.fitManual ? `You set this amount. The projection would withhold ${money(e.fitAuto)}.${e.fitBelowTable > 0 ? ` That's ${money(e.fitBelowTable)} below the IRS table amount for the owner's W-4 (${money(e.fitTable)}), so update the W-4 to match.` : e.fit > e.fitTable ? ` Put the extra ${money(r2(e.fit - e.fitTable))} on the owner's W-4, Step 4(c).` : ''}${Number(cs.fit) > e.fit ? ` Capped at ${money(e.fit)}, which is what's left of the paycheck after Social Security and Medicare.` : ''}</small></div>` : `${noProfit ? 'No profit estimate for the year yet, so this only covers tax on the wages. Add the estimate under Yearly picture. ' : ''}${e.fitExtra > 0 ? `The IRS table amount for the W-4 is ${money(e.fitTable)}. Put an extra <b>${money(e.fitExtra)}</b> per paycheck on the owner's W-4, Step 4(c), so the year's tax plus a 5% cushion is covered through payroll.` : "This is the IRS table amount for the owner's W-4, and it already covers the projected tax."}${yr.shortThisCheck > 0 ? ` This paycheck is too small to withhold the full ${money(yr.perCheckTarget)}; ${money(yr.shortThisCheck)} still needs to be covered.` : ''}</small></div>`}
${nextDate ? `<form data-act="savecalc" class="savecalc"><button class="pri">Save this paycheck (${h(fmtDate(payDate))})</button><small class="muted">Once it's paid, save it. The next paycheck then counts what's already been paid and withheld this year.</small></form>` : `<p class="muted small">Every ${year} pay date is saved.</p>`}
</section>
${profitBox(yr)}`;
}
const krow = (l, v, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><th>${l}</th><td>${v}</td></tr>`;
function bracketRows(year, taxable, fs) {
  const t = E.TAX_TABLES[year];
  const starts = t?.brackets?.[t.brackets[fs] ? fs : 'single'];
  if (!Array.isArray(starts)) return '';
  const rates = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];
  const rows = [];
  for (let i = 0; i < starts.length; i++) {
    const lo = starts[i], hi = i + 1 < starts.length ? starts[i + 1] : Infinity;
    if (taxable <= lo) continue;
    const amt = Math.min(taxable, hi) - lo;
    rows.push(`<tr><th class="small">&nbsp;&nbsp;${Math.round(rates[i] * 100)}% bracket on ${money0(amt)}</th><td class="small">${money0(amt * rates[i])}</td></tr>`);
  }
  return rows.join('');
}

// ---------- monthly check ----------
function monthlyCheck(c, ym) {
  const year = Number(ym.slice(0, 4));
  const rows = [];
  const add = (st, label, v, why) => rows.push({ st, label, v, why });
  if (!E.TAX_TABLES[year] || c.status !== 'active' || !c.startDate || ym < c.startDate.slice(0, 7)) return { rows, result: 'na' };
  const all = payrunsFor(c.slug, year);
  const runs = all.filter((r) => r.payDate.startsWith(ym));
  const sched = E.clientPayDates(c, year).filter((d) => d.payDate.startsWith(ym));
  if (!c.payFrequency) add('bad', 'Pay schedule', 'Not set', 'Choose a pay schedule in Settings.');
  else add(runs.length >= sched.length ? 'ok' : (ym < todayISO().slice(0, 7) ? 'bad' : 'na'), 'Paychecks run', `${runs.length} of ${sched.length}`, runs.length >= sched.length ? '' : 'Run the missing paychecks on Run payroll.');
  // recompute each paycheck from the IRS tables
  const periods = E.PERIODS_PER_YEAR[c.payFrequency];
  let mism = [];
  if (periods) for (const r of runs) {
    const re = E.computePaycheck({ year, gross: r.gross, periodsPerYear: periods, w4: c.w4, ytd: E.ytdFrom(all, year, r.payDate), rt6Rate: c.rt6Rate, healthInsurance: r.healthInsurance || 0 });
    const d = Math.max(Math.abs(re.fit - r.fit), Math.abs(re.ssEe - r.ssEe), Math.abs(re.medEe + re.addlMed - r.medEe - r.addlMed));
    if (d > 0.01) mism.push(`${r.payDate}: saved federal ${money(r.fit)}, recalculated ${money(re.fit)}`);
  }
  if (runs.length) add(mism.length ? 'bad' : 'ok', 'Withholding matches the IRS tables', mism.length ? `${mism.length} off` : 'Yes', mism.join('; ') + (mism.length ? '. If the W-4 changed after these checks, that explains it.' : ''));
  const liability = sum(runs, 'liability941');
  const net = sum(runs, 'net');
  // paid with proof
  const obs = obligationsFor(c);
  const payOb = runs.map((r) => obs.find((o) => o.type === 'PAYROLL_RUN' && o.period === r.payDate));
  const unpaid = payOb.filter((o) => !o || o.status !== 'done').length;
  if (runs.length) add(unpaid ? (ym < todayISO().slice(0, 7) ? 'bad' : 'na') : 'ok', 'Owner paid, with proof', unpaid ? `${unpaid} not marked` : 'Yes', unpaid ? 'Mark each paycheck done with the bank transfer as proof.' : '');
  // deposit
  const dep = obs.find((o) => o.type === 'FED_DEPOSIT' && o.period === ym);
  const q = Math.ceil(Number(ym.slice(5)) / 3);
  const qDep = obs.find((o) => o.type === 'FED_DEPOSIT' && o.period === `${year}-Q${q}`);
  if (liability > 0) {
    if (dep) {
      const paid = dep.status === 'done' ? Number(dep.paidAmount ?? dep.amount) : 0;
      const diff = r2(paid - liability);
      add(dep.status !== 'done' ? (dep.dueDate < todayISO() ? 'bad' : 'na') : Math.abs(diff) <= 0.01 ? 'ok' : 'bad', 'EFTPS deposit equals tax owed', `${money(paid)} of ${money(liability)}`,
        dep.status !== 'done' ? `Due ${fmtDate(dep.dueDate)}.` : Math.abs(diff) <= 0.01 ? '' : `${diff < 0 ? 'Short' : 'Over'} by ${money(Math.abs(diff))}.`);
    } else if (qDep) add('ok', 'EFTPS deposit', 'With the 941', `Quarter's tax is under $2,500, so ${money(liability)} for this month is paid with the Q${q} 941 (due ${fmtDate(qDep.dueDate)}).`);
  }
  // bank statement checks
  const nm = Number(ym.slice(5)) === 12 ? `${year + 1}-01` : `${year}-${pad(Number(ym.slice(5)) + 1)}`;
  const tx = Object.values(S.data.transactions).filter((t) => t.client === c.slug);
  const haveStmt = tx.some((t) => t.month === ym);
  if (runs.length) {
    if (!haveStmt) add('na', 'Bank statement check', 'No statement yet', 'Import the bank statement on Books to check the transfers to the penny.');
    else {
      const bankNet = r2(-tx.filter((t) => t.month === ym && t.category === 'payroll_wages').reduce((a, t) => a + t.amount, 0));
      add(Math.abs(bankNet - net) <= 0.01 ? 'ok' : 'bad', 'Bank: net pay sent to owner', `${money(bankNet)} vs ${money(net)}`, Math.abs(bankNet - net) <= 0.01 ? '' : 'Categorize the owner pay transfers as "Owner payroll (net pay)", or fix the amount sent.');
      if (dep) {
        const irs = r2(-tx.filter((t) => (t.month === ym || t.month === nm) && t.category === 'payroll_taxes' && /irs|usataxpymt|eftps|treas/i.test(t.description)).reduce((a, t) => a + t.amount, 0));
        const have = tx.some((t) => t.month === nm);
        add(Math.abs(irs - liability) <= 0.01 ? 'ok' : have ? 'bad' : 'na', 'Bank: IRS deposit cleared', `${money(irs)} vs ${money(liability)}`, Math.abs(irs - liability) <= 0.01 ? '' : have ? 'The EFTPS debit in the bank does not match. Check EFTPS history.' : "Waiting on next month's statement, when the deposit clears.");
      }
    }
  }
  // wage pace
  if (c.payFrequency && E.TAX_TABLES[year]) {
    const { plan, dates } = planFor(c, year);
    const through = dates.filter((d) => d.payDate.slice(0, 7) <= ym).length;
    const expected = r2((plan.annualTarget / (dates.length || 1)) * through);
    const ytd = sum(all.filter((r) => r.payDate.slice(0, 7) <= ym), 'gross');
    if (expected > 0) {
      const off = r2(ytd - expected);
      add(Math.abs(off) <= expected * 0.1 ? 'ok' : 'bad', `Wages on pace for ${Math.round(plan.wagePct * 100)}% of profit`, `${money0(ytd)} vs ${money0(expected)}`, Math.abs(off) <= expected * 0.1 ? '' : `${off < 0 ? 'Behind' : 'Ahead'} by ${money0(Math.abs(off))}; the next paychecks adjust automatically.`);
    }
  }
  const m = S.data.months[`${c.slug}:${ym}`];
  add(m?.closed ? 'ok' : 'na', 'Books closed', m?.closed ? 'Yes' : 'Not yet', '');
  const result = rows.some((r) => r.st === 'bad') ? 'bad' : rows.some((r) => r.st === 'ok') ? 'ok' : 'na';
  return { rows, result };
}
function checkTab(c) {
  const t = todayISO();
  const ym = S.checkMonth && S.checkMonth.length === 7 ? S.checkMonth : t.slice(0, 7);
  const opts = [];
  const y0 = Number((c.startDate || t).slice(0, 4));
  for (let y = y0; y <= Number(t.slice(0, 4)) + 1; y++) for (let m = 1; m <= 12; m++) {
    const v = `${y}-${pad(m)}`;
    if (c.startDate && v < c.startDate.slice(0, 7)) continue;
    opts.push(`<option value="${v}"${v === ym ? ' selected' : ''}>${new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</option>`);
  }
  const r = monthlyCheck(c, ym);
  const label = { ok: 'All checks pass', bad: 'Something is off', na: 'Nothing to check yet' }[r.result];
  return `<section class="card"><h2>Monthly check</h2>
<div class="row"><label>Month <select data-checkmonth>${opts.join('')}</select></label> ${pill(r.result === 'ok' ? 'done' : r.result === 'bad' ? 'overdue' : '', label)}</div>
${r.rows.length ? r.rows.map((x) => `<div class="chk ${x.st}"><span class="dot" aria-hidden="true"></span><span>${h(x.label)}</span><span class="v">${h(x.v)}</span>${x.why ? `<span class="why">${h(x.why)}</span>` : ''}</div>`).join('') : '<p class="muted">This client has not started payroll in this system for this month.</p>'}
<p class="muted small">When you mark an EFTPS deposit done, enter the amount you actually paid so this check can compare it.</p>
</section>`;
}

// ---------- client year summary (also the page clients open from a shared link) ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function summaryYear(c) {
  const years = yearsFor(c);
  const ty = Number(todayISO().slice(0, 4));
  return years.includes(ty) ? ty : years.find((y) => y > ty) || years[years.length - 1] || ty;
}
// Years the Financials tab can show: payroll years plus any year with bank transactions.
function finYears(c) {
  const ys = new Set(yearsFor(c));
  for (const t of Object.values(S.data.transactions)) if (t.client === c.slug && t.month) ys.add(Number(String(t.month).slice(0, 4)));
  return [...ys].filter(Boolean).sort((a, b) => a - b);
}
function finDefault(c, fy) {
  const y = summaryYear(c);
  if (txFor(c.slug, y).length || !fy.some((x) => txFor(c.slug, x).length)) return y;
  return [...fy].reverse().find((x) => txFor(c.slug, x).length);
}
function buildSummary(c, year) {
  const runs = payrunsFor(c.slug, year);
  const tx = txFor(c.slug, year);
  const books = E.profitAndLoss(tx);
  let est = null, yearRuns = null, plan = null;
  try { if (E.TAX_TABLES[year] && E.PERIODS_PER_YEAR[c.payFrequency]) { est = estimatedTax(c, year); ({ yearRuns, plan } = planFor(c, year)); } } catch { est = null; }
  const estPays = estPaymentsFor(c.slug, year);
  const estPaid = sum(estPays, 'amount');
  const t = todayISO();
  const cats = Object.entries(books.byCategory).filter(([k]) => KINDS[k] === 'expense').map(([k, v]) => [CATNAME[k] || k, r2(-v)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const sched = obligationsFor(c).filter((o) => ['FED_DEPOSIT', 'F941', 'RT6', 'F940', 'W2W3', 'EST_TAX', 'F1120S', 'F1040', 'F1099', 'FL_ANNUAL'].includes(o.type) && !(o.type === 'FED_DEPOSIT' && /Q/.test(String(o.period))))
    .filter((o) => o.status !== 'done' || o.completedAt >= E.addDays(t, -60)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 6)
    .map((o) => [scheduleLabel(o), o.dueDate, o.status === 'done' ? 1 : 0]);
  const S2 = (rows, k) => sum(rows || [], k);
  // each tax: [label, plain-English line, projected for the year, paid so far]
  const taxes = [
    ['Federal income tax', 'Your personal tax on everything you earn: wages and distributions.', est ? est.projectedTax : null, r2(S2(runs, 'fit') + estPaid)],
    ['Social Security & Medicare', '15.3% of your wages: half comes out of your paycheck, half is paid by the company. Sent to the IRS together in one payment.', yearRuns ? r2(S2(yearRuns, 'ssEe') + S2(yearRuns, 'ssEr') + S2(yearRuns, 'medEe') + S2(yearRuns, 'medEr') + S2(yearRuns, 'addlMed')) : null, r2(S2(runs, 'ssEe') + S2(runs, 'ssEr') + S2(runs, 'medEe') + S2(runs, 'medEr') + S2(runs, 'addlMed'))],
    ['Federal unemployment (FUTA)', 'Paid by the company on the first $7,000 of wages.', yearRuns ? S2(yearRuns, 'futa') : null, S2(runs, 'futa')],
    ['Florida reemployment tax (RT-6)', "Florida's S-corp payroll tax, on the first $7,000 of wages.", yearRuns ? S2(yearRuns, 'rt6') : null, S2(runs, 'rt6')],
  ];
  const lastByDate = t.slice(0, 4) > String(year) ? 12 : t.slice(0, 4) < String(year) ? 1 : Math.max(1, Number(t.slice(5, 7)) - 1);
  // With bank statements loaded, count only the months the statements cover, so "on pace for" isn't diluted by months not in yet.
  const lastTx = tx.reduce((m, x) => Math.max(m, Number(String(x.month).slice(5, 7)) || 0), 0);
  const lastDone = lastTx ? Math.min(lastByDate, lastTx) : lastByDate;
  const months = [];
  const depositsMonthly = new Set(obligationsFor(c).filter((o) => o.type === 'FED_DEPOSIT' && /^\d{4}-\d{2}$/.test(String(o.period))).map((o) => o.period));
  for (let i = 1; i <= 12; i++) {
    const ym = `${year}-${pad(i)}`;
    const mt = tx.filter((x) => x.month === ym);
    const inc = {}, exp = {};
    for (const x of mt) { const k = KINDS[x.category]; if (k === 'income') inc[x.category] = r2((inc[x.category] || 0) + x.amount); else if (k === 'expense') exp[x.category] = r2((exp[x.category] || 0) - x.amount * (x.category === 'meals' ? 0.5 : 1)); }
    const mr = runs.filter((r) => r.payDate.startsWith(ym));
    const q = Math.ceil(i / 3);
    const qtd = runs.filter((r) => { const mm = Number(r.payDate.slice(5, 7)); return Math.ceil(mm / 3) === q && mm <= i; });
    const fedOwed = depositsMonthly.has(ym) ? S2(mr, 'liability941') : S2(qtd, 'liability941');
    const owed = r2(fedOwed + S2(qtd, 'rt6') + S2(runs.filter((r) => Number(r.payDate.slice(5, 7)) <= i), 'futa'));
    const bal = S.data.months[`${c.slug}:${ym}`]?.endingBalance;
    months.push([i, inc, exp, S2(mr, 'gross'), r2(S2(mr, 'ssEr') + S2(mr, 'medEr') + S2(mr, 'futa') + S2(mr, 'rt6')),
      r2(mt.filter((x) => x.category === 'owner_contribution').reduce((a, x) => a + x.amount, 0)), r2(-mt.filter((x) => x.category === 'distribution').reduce((a, x) => a + x.amount, 0)),
      bal === undefined || bal === null || bal === '' ? null : Number(bal), owed]);
  }
  return {
    v: 4, name: c.name, entity: c.entity || '', year, asOf: t, lastDone,
    assume: { fs: c.est?.filingStatus || (c.w4?.filingStatus === 'mfj' ? 'mfj' : c.w4?.filingStatus === 'hoh' ? 'hoh' : 'single'), pct: Math.round((Number(c.wagePct) || 0.4) * 100), other: Number(c.est?.otherIncome) || 0, credits: Number(c.est?.credits) || 0 },
    income: est ? { total: r2(est.wages + Math.max(0, est.k1)), wages: est.wages, k1: est.k1, profit: plan?.projectedProfit ?? null } : null,
    earned: { wages: S2(runs, 'gross'), dist: r2(-tx.filter((x) => x.category === 'distribution').reduce((a, x) => a + x.amount, 0)), net: S2(runs, 'net'), checks: runs.length },
    taxes, est: est ? { left: r2(Math.max(0, est.projectedTax - est.withholding - est.totalPaid)), next: est.nextDue ? [est.nextDue.dueDate, est.recommendedNext] : null } : null,
    payroll: yearsFor(c).includes(year), unc: [tx.filter((x) => x.category === 'uncategorized').length, r2(tx.filter((x) => x.category === 'uncategorized').reduce((a, x) => a + Math.abs(x.amount), 0))],
    months, setup: setupFor(c).map((s) => [s.label, s.status === 'done' ? 1 : 0]), sched,
    books: { income: books.income, expense: books.expense, net: books.net, cats, q: booksSummary(c, year).openQuestions.slice(0, 10).map((q) => [q.date, q.description, q.amount, q.question]) },
  };
}
const bar = (a, b, cls = '') => { const p = b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0; return `<div class="bar2 ${cls}" role="img" aria-label="${Math.round(p)}% done"><i style="width:${p.toFixed(1)}%"></i></div>`; };
// ---------- financial analysis (charts) ----------
function analysisPanel(s) {
  const m = (v) => money0(Number(v) || 0);
  const ms = s.months || [];
  const sumO = (o) => Object.values(o || {}).reduce((a, v) => a + Number(v), 0);
  const rows = ms.map((x) => { const inc = sumO(x[1]); const exp = sumO(x[2]) + (Number(x[3]) || 0) + (Number(x[4]) || 0); return { mo: x[0], inc: r2(inc), exp: r2(exp), net: r2(inc - exp) }; });
  const done = Math.max(1, Number(s.lastDone) || 1);
  const past = rows.filter((r) => r.mo <= done);
  const hasBooks = past.some((r) => r.inc || r.exp);
  const ytd = past.reduce((a, r) => ({ inc: a.inc + r.inc, exp: a.exp + r.exp, net: a.net + r.net }), { inc: 0, exp: 0, net: 0 });
  const cats = {};
  for (const x of ms.filter((x) => x[0] <= done)) {
    for (const [k, v] of Object.entries(x[2] || {})) cats[CATNAME[k] || k] = (cats[CATNAME[k] || k] || 0) + Number(v);
    if (x[3]) cats["Owner's wages (payroll)"] = (cats["Owner's wages (payroll)"] || 0) + Number(x[3]);
    if (x[4]) cats['Payroll taxes (company share)'] = (cats['Payroll taxes (company share)'] || 0) + Number(x[4]);
  }
  const catList = Object.entries(cats).filter((c) => c[1] > 0).sort((a, b) => b[1] - a[1]);
  const out = [];

  // 1. conclusions
  if (hasBooks) {
    const best = past.reduce((a, r) => (r.net > a.net ? r : a), past[0]);
    const pace = (ytd.net / past.length) * 12;
    const facts = [
      ['On pace for', m(pace), `profit this year, at ${m(ytd.net / past.length)} a month`],
      ['Best month', MON[best.mo - 1], `${m(best.net)} profit`],
      ['Profit margin', ytd.inc ? `${Math.round((ytd.net / ytd.inc) * 100)}%` : '—', 'of every dollar earned is kept'],
      ...(catList[0] ? [['Biggest expense', catList[0][0], `${m(catList[0][1])}, ${Math.round((catList[0][1] / ytd.exp) * 100)}% of expenses`]] : []),
    ];
    out.push(`<div class="facts">${facts.map((f) => `<div class="fact"><span>${h(f[0])}</span><b>${h(f[1])}</b><small>${h(f[2])}</small></div>`).join('')}</div>`);
  }

  // 2. income vs expenses by month (grouped bars)
  if (hasBooks) {
    const W = 340, H = 170, L = 38, B = 22, T = 8, pw = W - L - 6, ph = H - B - T;
    const max = niceMax(Math.max(...rows.map((r) => Math.max(r.inc, r.exp)), 1));
    const y = (v) => T + ph - (v / max) * ph;
    const gw = pw / 12, bw = Math.max(3, (gw - 6) / 2);
    let g = gridY(max, L, W - 6, y, m);
    rows.forEach((r, i) => {
      const x0 = L + i * gw + 3;
      g += `<g class="hit" data-tip="${h(`${MON[r.mo - 1]}: income ${m(r.inc)}, expenses ${m(r.exp)}, profit ${m(r.net)}`)}"><rect x="${L + i * gw}" y="${T}" width="${gw}" height="${ph}" fill="transparent"/>`
        + barPath(x0, y(r.inc), bw, T + ph, 'var(--s1)') + barPath(x0 + bw + 2, y(r.exp), bw, T + ph, 'var(--s2)') + '</g>'
        + `<text x="${L + i * gw + gw / 2}" y="${H - 6}" text-anchor="middle" class="ax">${MON[r.mo - 1][0]}</text>`;
    });
    out.push(chartBox('Income vs expenses by month', legend([['Income', 'var(--s1)'], ['Expenses', 'var(--s2)']]), `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Income and expenses by month">${g}</svg>`,
      table(['Month', 'Income', 'Expenses', 'Profit'], rows.map((r) => [MON[r.mo - 1], m(r.inc), m(r.exp), m(r.net)]))));
  }

  // 3. profit so far this year (cumulative line)
  if (hasBooks) {
    const W = 340, H = 160, L = 38, B = 22, T = 10, pw = W - L - 12, ph = H - B - T;
    let run = 0; const pts = past.map((r) => { run += r.net; return { mo: r.mo, v: r2(run) }; });
    const lo = Math.min(0, ...pts.map((p) => p.v)), hi = niceMax(Math.max(1, ...pts.map((p) => p.v)));
    const y = (v) => T + ph - ((v - lo) / (hi - lo)) * ph, x = (mo) => L + ((mo - 1) / 11) * pw;
    let g = gridY(hi, L, W - 6, y, m, lo);
    g += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.mo).toFixed(1)},${y(p.v).toFixed(1)}`).join('')}" fill="none" stroke="var(--s3)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach((p) => { g += `<g class="hit" data-tip="${h(`End of ${MON[p.mo - 1]}: ${m(p.v)} profit so far`)}"><rect x="${x(p.mo) - pw / 22}" y="${T}" width="${pw / 11}" height="${ph}" fill="transparent"/><circle cx="${x(p.mo)}" cy="${y(p.v)}" r="4" fill="var(--s3)" stroke="var(--card)" stroke-width="2"/></g>`; });
    const last = pts[pts.length - 1];
    g += `<text x="${Math.min(x(last.mo), W - 40)}" y="${y(last.v) - 9}" text-anchor="middle" class="lbl">${h(m(last.v))}</text>`;
    for (let i = 1; i <= 12; i++) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" class="ax">${MON[i - 1][0]}</text>`;
    out.push(chartBox('Profit so far this year', '', `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit so far this year, by month">${g}</svg>`,
      table(['Month', 'Profit so far'], pts.map((p) => [MON[p.mo - 1], m(p.v)]))));
  }

  // 4. where the profit goes (projection)
  if (s.income && s.income.profit > 0) {
    const wages = Number(s.income.wages) || 0, dist = Math.max(0, Number(s.income.k1) || 0);
    const er = Math.max(0, r2(Number(s.income.profit) - wages - dist));
    const parts = [['Wages', wages, 'var(--s1)'], ['Company payroll taxes', er, 'var(--s2)'], ['Distributions', dist, 'var(--s3)']].filter((p) => p[1] > 0);
    const tot = parts.reduce((a, p) => a + p[1], 0);
    out.push(chartBox(`Where ${m(tot)} of projected profit goes`, legend(parts.map((p) => [`${p[0]} ${Math.round((p[1] / tot) * 100)}%`, p[2]])),
      `<div class="stack">${parts.map((p) => `<span class="hit" data-tip="${h(`${p[0]}: ${m(p[1])} (${Math.round((p[1] / tot) * 100)}%)`)}" style="flex:${p[1]};background:${p[2]}"></span>`).join('')}</div>`,
      table(['Part', 'Amount', 'Share'], parts.map((p) => [p[0], m(p[1]), `${Math.round((p[1] / tot) * 100)}%`]))));
  }

  // 5. where the money goes (expenses by category, year)
  if (catList.length) {
    const max = catList[0][1];
    out.push(chartBox('Where the money goes this year', '', catList.slice(0, 8).map((c) => `<div class="hbar2 hit" data-tip="${h(`${c[0]}: ${m(c[1])}`)}"><span>${h(c[0])}</span><b>${m(c[1])} · ${Math.round((c[1] / ytd.exp) * 100)}%</b><i><em style="width:${Math.max(1, (c[1] / max) * 100)}%"></em></i></div>`).join(''), ''));
  }

  if (!out.length) return '<p class="muted">Charts fill in once the bank statements or a profit estimate are in.</p>';
  if (!hasBooks) out.push('<p class="muted small">More charts appear once the monthly bank statements are in.</p>');
  return out.join('');

  function chartBox(title, leg, body, tbl) { return `<div class="chart"><h3>${h(title)}</h3>${leg}<div class="vtip" aria-live="polite">Tap a bar or point for details</div>${body}${tbl ? `<details class="numbers"><summary>See the numbers</summary>${tbl}</details>` : ''}</div>`; }
  function legend(items) { return `<div class="legend">${items.map((i) => `<span><i style="background:${i[1]}"></i>${h(i[0])}</span>`).join('')}</div>`; }
  function table(head, body) { return `<table class="kv"><thead><tr>${head.map((x) => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((x, i) => i ? `<td>${h(x)}</td>` : `<th>${h(x)}</th>`).join('')}</tr>`).join('')}</tbody></table>`; }
}
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
function gridY(max, x1, x2, y, fmt, lo = 0) {
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = lo + ((max - lo) * i) / 4; g += `<line x1="${x1}" x2="${x2}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${x1 - 4}" y="${y(v) + 3}" text-anchor="end" class="ax">${h(short$(v))}</text>`; }
  return g;
}
function short$(v) { const a = Math.abs(v); const s = a >= 1e6 ? `${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(0)}k` : `${Math.round(a)}`; return `${v < 0 ? '−' : ''}$${s}`; }
function barPath(x, yTop, w, base, fill) {
  const hgt = base - yTop; if (hgt <= 0.5) return '';
  const r = Math.min(4, w / 2, hgt);
  return `<path d="M${x},${base}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${base}Z" fill="${fill}"/>`;
}
function booksPanels(s) {
  const m = (v) => money0(Number(v) || 0);
  const ms = s.months || [];
  const finished = Math.max(1, Number(s.lastDone) || 1);
  const addMap = (a, b) => { for (const [k, v] of Object.entries(b || {})) a[k] = r2((a[k] || 0) + Number(v)); return a; };
  // month row: [m, incomeByCat, expenseByCat, ownerWages, employerPayrollTax, contributions, distributions, endingCash, taxesOwed]
  const agg = (rows) => {
    const inc = {}, exp = {};
    let wages = 0, er = 0, contrib = 0, dist = 0;
    for (const x of rows) { addMap(inc, x[1]); addMap(exp, x[2]); wages += Number(x[3]) || 0; er += Number(x[4]) || 0; contrib += Number(x[5]) || 0; dist += Number(x[6]) || 0; }
    const income = Object.values(inc).reduce((a, v) => a + v, 0);
    const expenses = Object.values(exp).reduce((a, v) => a + v, 0) + wages + er;
    const last = rows[rows.length - 1];
    return { inc, exp, wages: r2(wages), er: r2(er), contrib: r2(contrib), dist: r2(dist), income: r2(income), expenses: r2(expenses), profit: r2(income - expenses), cash: last ? last[7] : null, owed: last ? Number(last[8]) || 0 : 0, endM: last ? last[0] : 0 };
  };
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const details = (p, prev) => {
    const ytd = agg(ms.filter((x) => x[0] <= p.endM));
    const expRows = [...Object.entries(p.exp).map(([k, v]) => [CATNAME[k] || k, v]), ...(p.wages ? [["Owner's wages (payroll)", p.wages]] : []), ...(p.er ? [['Payroll taxes (company share)', p.er]] : [])].filter((x) => x[1]).sort((a, b) => b[1] - a[1]);
    const incRows = Object.entries(p.inc).map(([k, v]) => [CATNAME[k] || k, v]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...expRows.map((x) => x[1]));
    const equity = p.cash == null ? null : r2(p.cash - p.owed);
    const change = (a, b) => { if (!prev || !b) return ''; const d = a - b; return `<span class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${m(Math.abs(d))}</span>`; };
    return `<details class="more"><summary>Full details</summary>
<h3>Income statement</h3>
<table class="kv"><tbody>
${incRows.map((x) => `<tr><th>${h(x[0])}</th><td>${m(x[1])}</td></tr>`).join('') || '<tr><th>Income</th><td>$0</td></tr>'}
<tr class="total"><th>Total income</th><td>${m(p.income)}</td></tr>
${expRows.map((x) => `<tr><th>${h(x[0])}</th><td>${m(x[1])}</td></tr>`).join('')}
<tr class="total"><th>Total expenses</th><td>${m(p.expenses)}</td></tr>
<tr class="total"><th>Net profit</th><td>${m(p.profit)}</td></tr>
</tbody></table>
<h3>Balance sheet <span class="muted small">end of period</span></h3>
<table class="kv"><tbody>
<tr><th>Cash in the bank</th><td>${p.cash == null ? '—' : m(p.cash)}</td></tr>
<tr class="total"><th>Total assets</th><td>${p.cash == null ? '—' : m(p.cash)}</td></tr>
<tr><th>Payroll taxes owed, not yet paid</th><td>${m(p.owed)}</td></tr>
<tr class="total"><th>Total liabilities</th><td>${m(p.owed)}</td></tr>
<tr><th>Profit this year</th><td>${m(ytd.profit)}</td></tr>
<tr><th>Distributions taken this year</th><td>${ytd.dist ? `−${m(ytd.dist)}` : '$0'}</td></tr>
${ytd.contrib ? `<tr><th>Money you put in this year</th><td>${m(ytd.contrib)}</td></tr>` : ''}
<tr><th>Equity from before this year</th><td>${equity == null ? '—' : m(r2(equity - ytd.profit + ytd.dist - ytd.contrib))}</td></tr>
<tr class="total"><th>Total equity</th><td>${equity == null ? '—' : m(equity)}</td></tr>
</tbody></table>
<h3>Breakdown</h3>
<div class="hcards three">
  <div class="hc"><span>Profit margin</span><b>${pct(p.profit, p.income)}</b></div>
  <div class="hc"><span>Income vs last period</span><b>${change(p.income, prev?.income) || '—'}</b></div>
  <div class="hc"><span>Expenses vs last period</span><b>${change(-p.expenses, -(prev?.expenses || 0)) && prev?.expenses ? `<span class="${p.expenses <= prev.expenses ? 'up' : 'down'}">${p.expenses <= prev.expenses ? '▼' : '▲'} ${m(Math.abs(p.expenses - prev.expenses))}</span>` : '—'}</b></div>
</div>
${expRows.length ? `<h3 class="small muted">Where the money went</h3>${expRows.map((x) => `<div class="hbar"><span>${h(x[0])}</span><b>${m(x[1])} · ${pct(x[1], p.expenses)}</b>${bar(x[1], max, 'warm')}</div>`).join('')}` : ''}
</details>`;
  };
  const cards = (p) => `<div class="hcards three"><div class="hc in"><span>Income</span><b>${m(p.income)}</b></div><div class="hc out"><span>Expenses</span><b>${m(p.expenses)}</b></div><div class="hc ${p.profit >= 0 ? 'in' : 'out'}"><span>Profit</span><b>${m(p.profit)}</b></div></div>`;
  const qOf = (mm) => Math.ceil(mm / 3);
  const groups = {
    month: ms.map((x, i) => [`m${x[0]}`, MON[x[0] - 1], agg([x]), i ? agg([ms[i - 1]]) : null, x[0] === finished]),
    quarter: [1, 2, 3, 4].map((q) => [`q${q}`, `Q${q}`, agg(ms.filter((x) => qOf(x[0]) === q)), q > 1 ? agg(ms.filter((x) => qOf(x[0]) === q - 1)) : null, q === qOf(finished)]),
    year: [[`y`, String(s.year), agg(ms), null, true]],
  };
  const mode = 'year';
  return `<div class="modes">${[['year', 'Annual'], ['quarter', 'Quarter'], ['month', 'Month']].map(([k, l]) => `<button data-pmode="${k}"${k === mode ? ' aria-current="true"' : ''}>${l}</button>`).join('')}</div>
${Object.entries(groups).map(([k, list]) => `<div class="mpicks" data-for="${k}"${k === mode && list.length > 1 ? '' : ' hidden'}>${list.length > 1 ? list.map((x) => `<button data-mpick="${x[0]}"${x[4] ? ' aria-current="true"' : ''}>${h(x[1])}</button>`).join('') : ''}</div>
${list.map((x) => `<div class="mpanel" data-mp="${x[0]}" data-g="${k}" data-def="${x[4] ? 1 : 0}"${k === mode && x[4] ? '' : ' hidden'}>${cards(x[2])}${details(x[2], x[3])}</div>`).join('')}`).join('')}`;
}
function summaryView(s, shared) {
  const m = (v) => money0(Number(v) || 0);
  const taxes = s.taxes || [];
  const projTax = taxes.every((x) => x[2] != null) ? taxes.reduce((a, x) => a + Number(x[2]), 0) : null;
  const paidTax = taxes.reduce((a, x) => a + Number(x[3] || 0), 0);
  const noPayroll = s.payroll === false;
  return `<p class="asof">${h(s.year)} · as of ${h(fmtDate(s.asOf))}</p>
${noPayroll ? `<p class="muted small">Payroll for ${h(s.year)} wasn't run here, so this year shows the books from bank statements only.</p>` : `<div class="hcards three big">
  <div class="hc in"><span>Projected income this year</span><b>${s.income ? m(s.income.total) : '—'}</b><small>${s.income ? `Wages ${m(s.income.wages)} + Distributions ${m(Math.max(0, s.income.k1))}` : 'Set the pay schedule to see this'}</small></div>
  <div class="hc tax"><span>Projected tax this year</span><b>${projTax == null ? '—' : m(projTax)}</b><small>All taxes added together</small></div>
  <div class="hc ok"><span>Tax paid so far</span><b>${m(paidTax)}</b>${projTax ? `${bar(paidTax, projTax)}<small>${Math.round((paidTax / projTax) * 100)}% of the year's tax</small>` : '<small>Across all taxes</small>'}</div>
</div>
${s.est?.next && Number(s.est.next[1]) > 0 ? `<div class="callout"><span>Next thing to pay</span><b>${m(s.est.next[1])} estimated tax by ${h(fmtDate(s.est.next[0]))}</b></div>` : ''}
<section class="card"><h2>Tax Paid Reconciliation</h2>
<div class="taxrows">
<div class="taxrow head"><span></span><span>Projected</span><span>Paid so far</span><span>Left (projected)</span></div>
${taxes.map((x) => `<div class="taxrow"><span><b>${h(x[0])}</b><small>${h(x[1])}</small></span><span>${x[2] == null ? '—' : m(x[2])}</span><span class="paid">${m(x[3])}</span><span class="left">${x[2] == null ? '—' : m(Math.max(0, Number(x[2]) - Number(x[3])))}</span></div>`).join('')}
<div class="taxrow total"><span><b>Total</b></span><span>${projTax == null ? '—' : m(projTax)}</span><span class="paid">${m(paidTax)}</span><span class="left">${projTax == null ? '—' : m(Math.max(0, projTax - paidTax))}</span></div>
</div>
${(() => {
  const a = s.assume || { fs: 'single', pct: 40, other: 0, credits: 0 };
  const FS = { single: 'Single', mfj: 'Married filing jointly', hoh: 'Head of household', mfs: 'Married filing separately' };
  return `<div class="disclaimer"><b>Disclaimer</b><p>Projected and Left are estimates, not exact figures. They give you a clear ballpark, but your actual tax will be different. They assume:</p><ul>
<li>This year's projected profit, with ${a.pct}% paid as wages and the rest as Distributions</li>
<li>${h(FS[a.fs] || 'Single')} filing status and the standard deduction</li>
<li>${a.credits ? `${m(a.credits)} of tax credits` : 'No child tax credit or any other credits'}</li>
<li>${a.other ? `${m(a.other)} of other income besides this S-corp` : 'No income besides this S-corp'}</li>
</ul><p>Federal income tax "paid" includes what's withheld from your paychecks plus any estimated payments.</p></div>`;
})()}
</section>`}
<section class="card"><h2>Books</h2>
${s.unc && s.unc[0] ? `<p class="flash warn small">${s.unc[0]} transaction(s) totaling ${m(s.unc[1])} still need a category, so they aren't counted yet. Profit will change once they're sorted (Books, Full details or the Issues tab).</p>` : ''}
${booksPanels(s)}
</section>
<section class="card"><h2>Financial analysis</h2>
${analysisPanel(s)}
</section>`;
}
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (ch) => ch.charCodeAt(0));
async function packSummary(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === 'function') {
    const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    return 'z' + b64u(z);
  }
  return 'j' + b64u(raw);
}
async function unpackSummary(s) {
  const bytes = unb64u(s.slice(1));
  const raw = s[0] === 'z' ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : bytes;
  const o = JSON.parse(new TextDecoder().decode(raw));
  if (!o || o.v !== 4) throw new Error('This link is not a client summary.');
  return o;
}
async function renderShared() {
  document.querySelector('header.top nav')?.remove();
  const brand = document.querySelector('header.top .brand'); if (brand) { brand.removeAttribute('href'); brand.lastChild.textContent = 'Your S-corp dashboard'; }
  try {
    const s = await unpackSummary(location.hash.slice(3));
    document.title = `${s.name} · ${s.year} summary`;
    app.innerHTML = `<div class="hero" style="--mod:var(--s1)"><div class="chead"><div><h1>${h(s.name)}</h1><div class="muted">${h(s.entity)}</div></div></div></div>${summaryView(s, true)}<p class="muted small">Prepared by your accountant. Questions? Just reply to the message this link came in.</p>`;
  } catch (e) { app.innerHTML = `<p class="flash err">This summary link is incomplete or damaged. Ask for a new one.</p>`; }
}

const kv = (obj) => `<table class="kv"><tbody>${Object.entries(obj).map(([k, v]) => `<tr><th>${h(k)}</th><td>${typeof v === 'number' && !/employees|rate/i.test(k) ? money(v) : h(v)}</td></tr>`).join('')}</tbody></table>`;
function formsTab(c, year, years) {
  if (!E.TAX_TABLES[year]) return '<p class="muted">No tax tables for this year.</p>';
  const runs = payrunsFor(c.slug, year);
  const deposits = (q) => r2(obligationsFor(c).filter((o) => o.type === 'FED_DEPOSIT' && o.status === 'done' && (o.period === `${year}-Q${q}` || (o.period.startsWith(`${year}-`) && !o.period.includes('Q') && Math.ceil(Number(o.period.slice(5)) / 3) === q))).reduce((s, o) => s + (o.amount || 0), 0));
  const f941 = [1, 2, 3, 4].map((quarter) => E.form941({ year, quarter, payruns: runs, depositsMade: deposits(quarter) }));
  const rt6 = [1, 2, 3, 4].map((quarter) => E.rt6Report({ year, quarter, payruns: runs, rt6Rate: c.rt6Rate }));
  const f940 = E.form940({ year, payruns: runs });
  const w2 = E.formW2({ year, payruns: runs });
  return `${yearBar(years, year)}
<p class="muted">Numbers come from saved paychecks only. Type them into the e-file service (941 and 940), Florida DOR (RT-6) and SSA Business Services Online (W-2 and W-3).</p>
${f941.map((f) => `<details class="card"><summary>Form 941 · Q${f.quarter} ${year} · due ${h(fmtDate(f.dueDate))} · ${f.paychecks} paycheck(s)</summary>${kv(f.lines)}${kv(f.line16)}</details>`).join('')}
${rt6.map((f) => `<details class="card"><summary>Florida RT-6 · Q${f.quarter} ${year} · due ${h(fmtDate(f.dueDate))}</summary>${kv(f.lines)}</details>`).join('')}
<details class="card"><summary>Form 940 · ${year}</summary>${kv(f940.lines)}${f940.part5 ? kv(f940.part5) : ''}<p class="muted small">${h(f940.note)}</p></details>
<details class="card"><summary>W-2 · ${year}</summary>${kv(w2.boxes)}<p class="muted small">W-3 totals are the same (one employee).</p></details>`;
}

function settingsTab(c) {
  const w = c.w4;
  const sel = (name, opts, cur) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${h(v)}"${String(v) === String(cur ?? '') ? ' selected' : ''}>${h(l)}</option>`).join('')}</select>`;
  return `<section class="card"><h2>Client settings</h2>
<form data-act="settings" class="gform">
  <label>Owner's name <input name="name" value="${h(c.name)}" required></label>
  <label>Business name <input name="entity" value="${h(c.entity || '')}"></label>
  <label>Status ${sel('status', [['active', 'Active'], ['prospect', 'Prospect'], ['inactive', 'Inactive']], c.status)}</label>
  <label>First payroll in this system <input type="date" name="startDate" value="${h(c.startDate || '')}"></label>
  <label>Pay schedule ${sel('payFrequency', [['', 'Choose'], ...Object.entries(FREQ)], c.payFrequency)}</label>
  <label>Weekly or every 2 weeks: one known payday <input type="date" name="payAnchor" value="${h(c.payAnchor || '')}"></label>
  <label>Payday on a weekend or holiday ${sel('payDateRule', [['prev', 'Pay the business day before'], ['next', 'Pay the business day after']], c.payDateRule)}</label>
  <label>Florida RT-6 rate (%) <input type="number" step="0.01" name="rt6Rate" value="${h((c.rt6Rate * 100).toFixed(2))}"></label>
  <label>Owner health insurance paid by the company, per year <input type="number" step="1" name="healthInsuranceAnnual" value="${h(c.healthInsuranceAnnual || 0)}"></label>
  <label>941 tax for the quarter before the start date <input type="number" step="0.01" name="priorQuarterLiability" value="${h(c.priorQuarterLiability ?? '')}"></label>
  <label>Lookback-period tax (monthly depositor up to $50,000) <input type="number" step="1" name="lookbackTotal" value="${h(c.lookbackTotal || 0)}"></label>
  <label>EIN, last 4 digits only <input name="einLast4" inputmode="numeric" maxlength="4" pattern="\\d{4}" value="${h(c.einLast4 || '')}"></label>
  <label>Dropbox folder <input name="dropboxPath" value="${h(c.dropboxPath || '')}" placeholder="/Client Name"></label>
  <label>ADP files the 2026 year-end ${sel('adp2026', [['1', 'Yes'], ['0', 'No']], c.adp2026 ? '1' : '0')}</label>
  <fieldset><legend>Owner's Form W-4</legend>
    <label>Filing status ${sel('w4fs', [['single', 'Single or married filing separately'], ['mfj', 'Married filing jointly'], ['hoh', 'Head of household']], w.filingStatus)}</label>
    <label class="check"><input type="checkbox" name="w4step2" value="1"${w.step2 ? ' checked' : ''}> Step 2 box checked</label>
    <label>Step 3 dependents ($ per year) <input type="number" step="1" name="w4step3" value="${h(w.step3 || 0)}"></label>
    <label>Step 4(a) other income <input type="number" step="1" name="w4step4a" value="${h(w.step4a || 0)}"></label>
    <label>Step 4(b) deductions <input type="number" step="1" name="w4step4b" value="${h(w.step4b || 0)}"></label>
    <label>Step 4(c) extra withholding per paycheck <input type="number" step="0.01" name="w4step4c" value="${h(w.step4c || 0)}"></label>
  </fieldset>
  <label class="wide">Notes <textarea name="notes" rows="3">${h(c.notes || '')}</textarea></label>
  <button class="pri">Save settings</button>
</form>
<p class="muted small">Never enter Social Security numbers, full EINs or passwords here.</p>
</section>`;
}

function route() {
  const hash = location.hash.replace(/^#/, '');
  if (hash.startsWith('c-')) return { view: 'client', slug: hash.slice(2) };
  return { view: 'home' };
}
const editing = () => { const a = document.activeElement; return a && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'file'; };
function render(force) {
  if (!force && editing()) { S.pending = true; return; }
  S.pending = false;
  M = new Map();
  const r = route();
  for (const a of nav.querySelectorAll('a')) a.toggleAttribute('aria-current', (a.getAttribute('href') === '#deadlines') === (r.view === 'deadlines') && r.view !== 'client');
    if (S.state === 'loading') { app.innerHTML = '<p class="empty">Loading…</p>'; return; }
  try {
    app.innerHTML = r.view === 'deadlines' ? deadlinesView() : r.view === 'client' ? clientView(r.slug) : homeView();
  } catch (e) {
    app.innerHTML = `<p class="flash err">Something went wrong drawing this page: ${h(e.message)}</p>`;
    console.error(e);
  }
}
app.addEventListener('focusout', () => setTimeout(() => { if (S.pending && !editing()) render(); }, 0));

// ---------------- writes ----------------
const flash = (text, kind = 'ok') => { S.flash = { text, kind }; };
const need = () => { if (!S.db) throw new Error('Saved data is not available in this view.'); };
async function sha256(buf) { const d = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
async function uploadProofs(files) {
  if (!files.length) return [];
  if (!S.assets) throw new Error('File uploads are not available. Enter a confirmation number instead.');
  const out = [];
  for (const f of files) {
    const buf = await f.arrayBuffer();
    const hash = await sha256(buf);
    const res = await S.assets.upload(new Blob([buf], { type: f.type || 'application/octet-stream' }));
    out.push({ id: res.id, name: f.name, size: f.size, type: res.contentType || f.type || '', sha256: hash, at: new Date().toISOString() });
  }
  return out;
}
const findOb = (key) => allObligations().find((o) => o.key === key);
const num = (v, d = null) => (v === undefined || v === '' || v === null ? d : Number(v));
const curSlug = () => route().slug;

const ACT = {
  async rt6rate(fd) {
    const c = client(curSlug());
    const pct = parseFloat(String(fd.rt6Pct || '').replace('%', ''));
    if (!(pct >= 0 && pct <= 5.4)) throw new Error('Enter the RT-6 rate as a percent between 0 and 5.4.');
    await S.db.doc(`clients/${c.slug}`).update({ rt6Rate: pct / 100, rt6Known: true });
    flash(`RT-6 rate set to ${pct}%.`);
  },
  async addclient(fd) {
    const slug = slugify(fd.name);
    if (!slug) throw new Error('Enter a name.');
    if (S.data.clients[slug]) throw new Error('A client with that name already exists.');
    const prior = fd.priorPayroll === 'yes';
    const pct = parseFloat(String(fd.rt6Pct || '').replace('%', ''));
    if (prior && fd.rt6Pct && !(pct >= 0 && pct <= 5.4)) throw new Error('RT-6 rate: enter a percent between 0 and 5.4.');
    const rateGiven = prior && pct >= 0 && pct <= 5.4 && String(fd.rt6Pct).trim() !== '';
    await S.db.doc(`clients/${slug}`).set({ name: fd.name.trim(), entity: fd.entity || null, status: fd.status || 'active', startDate: fd.startDate || null, payFrequency: fd.payFrequency || null, dropboxPath: fd.dropboxPath || null, wagePct: 0.4, rt6Rate: rateGiven ? pct / 100 : 0.027, priorPayroll: prior, rt6Known: !prior || rateGiven, adp2026: false, depositSchedule: 'monthly', setup: {}, est: {} });
    flash(`${fd.name} added.`);
    S.keepFlash = true; S.tab = 'setup';
    location.hash = `c-${slug}`;
  },
  async settings(fd) {
    const slug = curSlug();
    if (fd.einLast4 && !/^\d{4}$/.test(fd.einLast4)) throw new Error('EIN: enter only the last 4 digits.');
    await S.db.doc(`clients/${slug}`).update({
      name: fd.name, entity: fd.entity || null, status: fd.status || 'active', startDate: fd.startDate || null,
      payFrequency: fd.payFrequency || null, payAnchor: fd.payAnchor || null, payDateRule: fd.payDateRule === 'next' ? 'next' : 'prev',
      rt6Rate: num(fd.rt6Rate, 2.7) / 100, healthInsuranceAnnual: num(fd.healthInsuranceAnnual, 0), priorQuarterLiability: num(fd.priorQuarterLiability),
      lookbackTotal: num(fd.lookbackTotal, 0), einLast4: fd.einLast4 || null, dropboxPath: fd.dropboxPath || null, adp2026: fd.adp2026 === '1', notes: fd.notes || '',
      w4: { filingStatus: fd.w4fs || 'single', step2: fd.w4step2 === '1', step3: num(fd.w4step3, 0), step4a: num(fd.w4step4a, 0), step4b: num(fd.w4step4b, 0), step4c: num(fd.w4step4c, 0) },
    });
    flash('Settings saved. Deadlines updated.');
  },
  async wage(fd) {
    const pct = Number(fd.wagePct);
    if (!(pct >= 0 && pct <= 100)) throw new Error('Wage % must be between 0 and 100.');
    await S.db.doc(`clients/${curSlug()}`).update({ wagePct: pct / 100, manualProfit: num(fd.manualProfit) });
    flash('Wage plan updated.');
  },
  async calc(fd) {
    const slug = curSlug();
    S.calc = { slug, mode: fd.mode === 'gross' ? 'gross' : 'total', amount: fd.gross ?? '', profit: fd.profit ?? '', fit: fd.fit ?? '' };
    const c = client(slug);
    const prof = fd.profit === '' || fd.profit === undefined ? null : Number(fd.profit);
    if (prof !== (c.manualProfit ?? null) && Number.isFinite(prof ?? 0)) {
      await S.db.doc(`clients/${slug}`).update({ manualProfit: prof });
      M = new Map();
    }
  },
  async savecalc() {
    const slug = curSlug(), sv = S.calcSave;
    if (!sv || sv.slug !== slug) throw new Error('Press Calculate first.');
    const id = `${slug}:${sv.rec.payDate}`;
    if (S.data.payruns[id]) throw new Error('A paycheck for that date is already saved.');
    await S.db.doc(`payruns/${id}`).set({ ...sv.rec, client: slug, year: sv.year, savedAt: new Date().toISOString() });
    M = new Map(); S.calcSave = null;
    flash(`Saved the ${fmtDate(sv.rec.payDate)} paycheck: ${money(sv.rec.net)} net to the owner. The calculator is now on the next paycheck.`);
  },
  async preview(fd) { S.preview = { slug: curSlug(), payDate: fd.payDate, gross: fd.gross }; },
  async savepay(fd, files, ds) {
    const c = client(curSlug());
    const pc = previewPaycheck(c, ds.pd, ds.g);
    const id = `${c.slug}:${pc.payDate}`;
    if (S.data.payruns[id]) throw new Error('A paycheck for that date is already saved.');
    const { ytdAfter, ...rest } = pc;
    await S.db.doc(`payruns/${id}`).set({ ...rest, client: c.slug, year: pc.year, savedAt: new Date().toISOString() });
    S.preview = null;
    flash(`Paycheck saved: net ${money(pc.net)}. Pay the owner, then mark the paycheck done with proof on the Deadlines tab.`);
  },
  async done(fd, files, ds) {
    const o = findOb(ds.k);
    if (!o) throw new Error('Deadline not found.');
    const prev = S.data.obligations[o.key] || {};
    const conf = (fd.confirmation || '').trim() || prev.confirmation || '';
    if (!files.length && !conf && !(prev.proof || []).length) throw new Error('Proof is required: attach a file (PDF or screenshot) or enter a confirmation number.');
    const proof = [...(prev.proof || []), ...(await uploadProofs(files))];
    const date = fd.completedAt || todayISO();
    await S.db.doc(`obligations/${o.key}`).set({ client: o.clientSlug, type: o.type, period: o.period, dueDate: o.dueDate, title: o.title, amount: o.amount ?? null, status: 'done', completedAt: date, confirmation: conf || null, paidAmount: fd.paidAmount ? Number(fd.paidAmount) : (o.amount ?? null), proof, markedAt: new Date().toISOString() });
    flash(date <= o.dueDate ? 'Marked done, on time.' : 'Marked done. It was filed after the due date, so it shows as late.');
  },
  async obstatus(fd, files, ds) {
    const o = findOb(ds.k);
    if (!o) throw new Error('Deadline not found.');
    const prev = S.data.obligations[o.key] || {};
    await S.db.doc(`obligations/${o.key}`).set({ client: o.clientSlug, type: o.type, period: o.period, dueDate: o.dueDate, title: o.title, amount: o.amount ?? null, proof: prev.proof || [], confirmation: prev.confirmation || null, status: fd.status === 'in_progress' ? 'in_progress' : 'not_started', completedAt: null });
  },
  async submitted(fd, files, ds) {
    const o = findOb(ds.k);
    if (!o) throw new Error('Item not found.');
    if (!files.length) throw new Error('Attach the screenshot or confirmation email.');
    const prev = S.data.obligations[o.key] || {};
    const date = todayISO();
    await S.db.doc(`obligations/${o.key}`).set({ ...prev, client: o.clientSlug, type: o.type, period: o.period, dueDate: o.dueDate, title: o.title, amount: o.amount ?? null, status: 'done', completedAt: date, proof: [...(prev.proof || []), ...(await uploadProofs(files))], markedAt: new Date().toISOString() });
    flash(date <= o.dueDate ? 'Submitted on time. Next: attach the acceptance when it comes in.' : 'Submitted, but after the due date, so it shows as late.');
  },
  async accepted(fd, files, ds) {
    const o = findOb(ds.k);
    if (!o) throw new Error('Item not found.');
    if (!files.length) throw new Error('Attach the acceptance screenshot or email.');
    const prev = S.data.obligations[o.key] || {};
    await S.db.doc(`obligations/${o.key}`).set({ ...prev, acceptedAt: todayISO(), acceptProof: [...(prev.acceptProof || []), ...(await uploadProofs(files))] });
    flash('Acceptance saved.');
  },
  async toggleDone(fd, files, ds) {
    const o = findOb(ds.k);
    if (!o) throw new Error('Item not found.');
    const prev = S.data.obligations[o.key] || {};
    const done = prev.status === 'done';
    await S.db.doc(`obligations/${o.key}`).set({ ...prev, client: o.clientSlug, type: o.type, period: o.period, dueDate: o.dueDate, title: o.title, amount: o.amount ?? null, status: done ? 'not_started' : 'done', completedAt: done ? null : todayISO() });
  },
  async toggleStep(fd, files, ds) {
    const c = client(curSlug());
    const prev = c.setup?.[ds.step] || {};
    const done = prev.status === 'done';
    await S.db.doc(`clients/${c.slug}`).update({ setup: { [ds.step]: { ...prev, status: done ? 'open' : 'done', date: done ? null : todayISO() } } });
  },
  async setup(fd, files, ds) {
    const c = client(curSlug());
    const prev = c.setup?.[ds.step] || {};
    const proof = [...(prev.proof || []), ...(await uploadProofs(files))];
    const ref = (fd.ref || '').trim();
    const conf = (fd.confirmation || '').trim();
    if (fd.status === 'done' && !proof.length && !conf && !ref) throw new Error('Proof is required to mark a setup step done: attach a file, enter a confirmation number, or give the Dropbox path of the document.');
    await S.db.doc(`clients/${c.slug}`).update({ setup: { [ds.step]: { status: fd.status, date: fd.date || (fd.status === 'done' ? todayISO() : null), confirmation: conf || null, ref: ref || null, note: fd.note || '', proof } } });
    flash('Setup step saved.');
  },
  async estset(fd) {
    const c = client(curSlug());
    const est = { ...c.est };
    for (const k of ['priorYearTax', 'priorYearAgi', 'otherIncome', 'otherWithholding', 'credits']) est[k] = fd[k] === '' ? '' : Number(fd[k]);
    est.filingStatus = fd.filingStatus;
    await S.db.doc(`clients/${c.slug}`).update({ est });
    flash('Saved.');
  },
  async estpay(fd, files, ds) {
    const amount = Number(fd.amount);
    if (!fd.date || !(amount > 0)) throw new Error('Enter a date and an amount.');
    const proof = await uploadProofs(files);
    await S.db.collection('estpayments').add({ client: curSlug(), taxYear: Number(ds.y), date: fd.date, amount, confirmation: fd.confirmation || null, proof });
    flash('Payment recorded.');
  },
  async tx(fd) {
    const amount = Number(fd.amount);
    if (!fd.date || !fd.description || !Number.isFinite(amount)) throw new Error('Enter a date, description and amount.');
    await S.db.collection('transactions').add({ client: curSlug(), date: fd.date, description: fd.description.slice(0, 300), amount, category: fd.category || 'uncategorized', month: fd.date.slice(0, 7), source: 'manual', question: null, answer: null });
    flash('Transaction added.');
  },
  async csv(fd, files) {
    if (!files.length) throw new Error('Choose a CSV file.');
    const slug = curSlug();
    const rows = parseCsv(await files[0].text());
    if (rows.length < 2) throw new Error('The CSV has no data rows.');
    const head = rows[0].map((x) => x.trim().toLowerCase());
    const find = (...n) => head.findIndex((x) => n.some((k) => x.includes(k)));
    const iD = find('date'), iDesc = find('description', 'memo', 'payee', 'name', 'details'), iA = find('amount'), iDr = find('debit', 'withdrawal'), iCr = find('credit', 'deposit');
    if (iD < 0 || iDesc < 0 || (iA < 0 && iDr < 0 && iCr < 0)) throw new Error('Could not find Date, Description and Amount (or Debit and Credit) columns in the CSV.');
    const seen = new Set(Object.values(S.data.transactions).filter((t) => t.client === slug).map((t) => `${t.date}|${t.amount}|${t.description}`));
    let added = 0, skipped = 0;
    for (const r of rows.slice(1)) {
      const date = normDate(r[iD]);
      let amount = iA >= 0 ? cash(r[iA]) : null;
      if (amount === null) amount = (cash(r[iCr]) || 0) - Math.abs(cash(r[iDr]) || 0);
      const description = String(r[iDesc] || '').trim().slice(0, 300);
      const key = `${date}|${amount}|${description}`;
      if (!date || !amount || seen.has(key)) { skipped++; continue; }
      seen.add(key);
      await S.db.collection('transactions').add({ client: slug, date, description, amount, category: 'uncategorized', month: date.slice(0, 7), source: files[0].name, question: null, answer: null });
      added++;
    }
    flash(`Imported ${added} transaction(s); skipped ${skipped} blank or duplicate row(s).`);
  },
  async txedit(fd, files, ds) {
    const t = S.data.transactions[ds.id];
    if (!t) return;
    const patch = {};
    if (fd.category && fd.category !== t.category) patch.category = fd.category;
    if ((fd.question || '') !== (t.question || '')) patch.question = fd.question || null;
    if ('answer' in fd && (fd.answer || '') !== (t.answer || '')) patch.answer = fd.answer || null;
    if (Object.keys(patch).length) await S.db.doc(`transactions/${ds.id}`).update(patch);
  },
  async firm(fd) {
    await S.db.doc('months/__firm:eftps_batch').set({ client: '__firm', month: 'eftps_batch', closed: fd.a === 'done', closedAt: fd.a === 'done' ? new Date().toISOString() : null });
  },
  async restore(fd, files) {
    if (!files.length) throw new Error('Choose a backup file.');
    const r = await store.restore(await files[0].text());
    M = new Map();
    flash(r?.merged ? `Bank data loaded: ${r.added} new transaction(s) added. Nothing else was changed.` : 'Restored.');
  },
  async month(fd, files, ds) {
    const slug = curSlug(), m = ds.m, id = `${slug}:${m}`;
    const prev = S.data.months[id] || { client: slug, month: m, statementReceived: false, closed: false };
    const next = { client: slug, month: m, statementReceived: !!prev.statementReceived, closed: !!prev.closed, closedAt: prev.closedAt || null };
    if (fd.a === 'received') next.statementReceived = true;
    if (fd.a === 'close') {
      const unc = Object.values(S.data.transactions).filter((t) => t.client === slug && t.month === m && t.category === 'uncategorized').length;
      if (unc) { S.txMonth = m; throw new Error(`${unc} transaction(s) in ${m} still need a category.`); }
      Object.assign(next, { closed: true, statementReceived: true, closedAt: new Date().toISOString() });
    }
    if (fd.a === 'reopen') Object.assign(next, { closed: false, closedAt: null });
    await S.db.doc(`months/${id}`).set(next);
    flash(`${m} updated.`);
  },
};

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
function normDate(s) {
  s = String(s ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(m[1])}-${pad(m[2])}`;
  return null;
}
function cash(s) { const t = String(s ?? '').replace(/[$,\s]/g, ''); if (!t) return null; const neg = /^\(.*\)$/.test(t); const n = Number(t.replace(/[()]/g, '')); return Number.isFinite(n) ? (neg ? -n : n) : null; }

// ---------------- events ----------------
app.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-act]');
  if (!f) return;
  e.preventDefault();
  if (S.busy) return;
  const fd = {};
  for (const [k, v] of new FormData(f)) if (typeof v === 'string') fd[k] = v;
  if (e.submitter?.name) fd[e.submitter.name] = e.submitter.value;
  const files = [...f.querySelectorAll('input[type=file]')].flatMap((i) => [...i.files]);
  const btns = f.querySelectorAll('button');
  S.busy = true; btns.forEach((b) => { b.disabled = true; });
  try { need(); S.flash = null; await ACT[f.dataset.act](fd, files, f.dataset); }
  catch (err) { flash(err?.message || String(err), 'err'); }
  finally { S.busy = false; document.activeElement?.blur?.(); render(true); if (S.flash) app.querySelector('.flash')?.scrollIntoView({ block: 'nearest' }); }
});
app.addEventListener('click', (e) => {
  const md = e.target.closest('[data-pmode]');
  const mp = e.target.closest('[data-mpick]');
  if (!md && !mp) return;
  const sec = (md || mp).closest('section');
  if (md) {
    const g = md.dataset.pmode;
    sec.querySelectorAll('[data-pmode]').forEach((x) => x.toggleAttribute('aria-current', x === md));
    sec.querySelectorAll('.mpicks').forEach((x) => { x.hidden = x.dataset.for !== g || !x.children.length; });
    const panel = sec.querySelector(`.mpanel[data-g="${g}"][data-def="1"]`) || sec.querySelector(`.mpanel[data-g="${g}"]`);
    sec.querySelectorAll('.mpanel').forEach((x) => { x.hidden = x !== panel; });
    sec.querySelectorAll(`.mpicks[data-for="${g}"] [data-mpick]`).forEach((x) => x.toggleAttribute('aria-current', x.dataset.mpick === panel.dataset.mp));
    return;
  }
  const row = mp.closest('.mpicks');
  row.querySelectorAll('[data-mpick]').forEach((x) => x.toggleAttribute('aria-current', x === mp));
  sec.querySelectorAll('.mpanel').forEach((x) => { x.hidden = x.dataset.mp !== mp.dataset.mpick; });
});
const showTip = (e) => { const t = e.target.closest('.hit[data-tip]'); if (!t) return; const box = t.closest('.chart')?.querySelector('.vtip'); if (box) { box.textContent = t.dataset.tip; box.classList.add('on'); } };
app.addEventListener('pointerover', showTip);
app.addEventListener('click', (e) => {
  showTip(e);
  if (e.target.closest('[data-info]')) { app.querySelector('#tierInfo')?.showModal(); return; }
  const d = e.target.closest('dialog.infobox');
  if (d && e.target === d) d.close();
});
app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-share-summary]');
  if (!b) return;
  const c = client(curSlug());
  const url = `${location.origin}${location.pathname}#r=${await packSummary(buildSummary(c, summaryYear(c)))}`;
  const out = app.querySelector('#shareOut');
  if (navigator.share) { try { await navigator.share({ title: `${c.name}: your ${summaryYear(c)} summary`, url }); return; } catch (err) { if (err?.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); if (out) out.innerHTML = '<p class="flash ok">Link copied. Paste it into a text or email to your client.</p>'; }
  catch { if (out) { out.innerHTML = `<textarea readonly rows="4" style="width:100%">${h(url)}</textarea>`; out.querySelector('textarea').select(); } }
});
app.addEventListener('change', (e) => {
  const el = e.target;
  if (el.matches('select[data-autosave]')) el.form.requestSubmit();
  if (el.matches('input[data-resubmit]')) el.form.requestSubmit();
  if (el.matches('input[data-autofile]') && el.files.length) el.form.requestSubmit();
  if (el.matches('select[data-checkmonth]')) { S.checkMonth = el.value; render(true); return; }
  if (el.matches('select[data-filter]')) { S.filter[el.dataset.filter] = el.value; render(true); }
});
app.addEventListener('click', async (e) => {
  const fa = e.target.closest('a[data-file]');
  if (fa) {
    e.preventDefault();
    const w = window.open('', '_blank');
    try { const url = await store.assets.open(fa.dataset.file); if (w) w.location = url; else location.href = url; }
    catch (err) { w?.close(); flash(err.message, 'err'); render(true); }
    return;
  }
  const bk = e.target.closest('button[data-backup]');
  if (bk) {
    const blob = await store.backup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `payroll-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    return;
  }
  const b = e.target.closest('button');
  if (!b || b.closest('form')) return;
  if (b.dataset.tab) { S.tab = b.dataset.tab; S.flash = null; try { localStorage.setItem('payroll.tab2', S.tab); } catch { /* ignore */ } render(true); scrollTo({ top: 0 }); }
  else if (b.dataset.year) { S.year = Number(b.dataset.year); render(true); }
  else if (b.dataset.show) { S.show = b.dataset.show; render(true); }
  else if ('month' in b.dataset) { S.txMonth = b.dataset.month || null; render(true); }
  else if ('stub' in b.dataset) { S.stub = b.dataset.stub ? { slug: curSlug(), payDate: b.dataset.stub } : null; render(true); if (S.stub) document.getElementById('stub')?.scrollIntoView({ block: 'nearest' }); }
  else if (b.dataset.delpay) {
    const id = `${curSlug()}:${b.dataset.delpay}`;
    const ob = S.data.obligations[`${curSlug()}:PAYROLL_RUN:${b.dataset.delpay}`];
    if (ob?.status === 'done') { flash('This paycheck is marked done with proof. Reopen it on the Tax schedule first.', 'err'); render(true); return; }
    if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Tap again to delete'; return; }
    try { await S.db.doc(`payruns/${id}`).delete(); flash('Paycheck deleted.'); } catch (err) { flash(err?.message || String(err), 'err'); }
    render(true);
  } else if (b.dataset.copy) {
    const t = document.getElementById(b.dataset.copy);
    try { await navigator.clipboard.writeText(t.value); b.textContent = 'Copied'; } catch { t.select(); b.textContent = 'Select and copy'; }
  }
});
addEventListener('hashchange', () => { if (location.hash.startsWith('#r=')) { location.reload(); return; } S.calc = null; S.checkMonth = null; if (!S.keepFlash) S.flash = null; S.keepFlash = false; S.preview = null; S.stub = null; S.txMonth = null; S.year = null; scrollTo({ top: 0 }); render(true); });

// ---------------- data ----------------
function connect() {
  S.db = store.db; S.assets = store.assets;
  navigator.storage?.persist?.().catch(() => {});
  for (const col of COLLECTIONS) {
    store.db.collection(col).onSnapshot((snap) => {
      const m = {};
      for (const d of snap.docs) m[d.id] = { ...d.data(), _id: d.id };
      S.data[col] = m;
      S.answered.add(col);
      if (S.state === 'loading' && S.answered.size === COLLECTIONS.length) S.state = 'ready';
      if (S.state === 'ready') render();
    });
  }
}

function start(saved) {
  if (saved?.tab) S.tab = saved.tab;
  if (saved?.filter) S.filter = saved.filter;
  render(true);
  connect();
}
if (location.hash.startsWith('#r=')) renderShared(); else start({});
}
