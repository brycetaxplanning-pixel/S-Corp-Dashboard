// Tax tables by year. Every figure cites its source.
//
// 2026 withholding tables: IRS Publication 15-T (2026), "2026 Percentage Method Tables for
//   Automated Payroll Systems" (annual tables, Worksheet 1A). Copied verbatim.
// 2026 brackets / standard deduction: IRS IR-2025-103 / Rev. Proc. 2025-32.
// 2026 Social Security wage base: SSA, $184,500.
// 2027 brackets / standard deduction: IRS IR-2026-133 / Rev. Proc. 2026-35.
// 2027 Social Security wage base: SSA 2027 COLA fact sheet / Federal Register 2026-21796, $192,300.
// 2027 withholding tables: PROVISIONAL. Built from the 2027 brackets with the exact
//   method that reproduces the official 2026 Pub 15-T tables (see deriveWithholdingTables
//   and the test that checks it against 2026). Replace with the official 2027 Pub 15-T
//   when the IRS publishes it (normally in December) and set `withholdingOfficial: true`.

export const RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];

// Step 1g amounts on Worksheet 1A (unchanged since 2020; confirmed in 2026 Pub 15-T).
export const W4_STEP1G = { mfj: 12900, single: 8600, hoh: 8600 };

/** Row = [atLeast, base, rate]. Applies to amount >= atLeast (until next row). */
function rows(list) {
  return list.map(([atLeast, base, rate]) => ({ atLeast, base, rate }));
}

const WH_2026 = {
  standard: {
    mfj: rows([[0, 0, 0], [19300, 0, 0.10], [44100, 2480, 0.12], [120100, 11600, 0.22], [230700, 35932, 0.24], [422850, 82048, 0.32], [531750, 116896, 0.35], [788000, 206583.5, 0.37]]),
    single: rows([[0, 0, 0], [7500, 0, 0.10], [19900, 1240, 0.12], [57900, 5800, 0.22], [113200, 17966, 0.24], [209275, 41024, 0.32], [263725, 58448, 0.35], [648100, 192979.25, 0.37]]),
    hoh: rows([[0, 0, 0], [15550, 0, 0.10], [33250, 1770, 0.12], [83000, 7740, 0.22], [121250, 16155, 0.24], [217300, 39207, 0.32], [271750, 56631, 0.35], [656150, 191171, 0.37]]),
  },
  step2: {
    mfj: rows([[0, 0, 0], [16100, 0, 0.10], [28500, 1240, 0.12], [66500, 5800, 0.22], [121800, 17966, 0.24], [217875, 41024, 0.32], [272325, 58448, 0.35], [400450, 103291.75, 0.37]]),
    single: rows([[0, 0, 0], [8050, 0, 0.10], [14250, 620, 0.12], [33250, 2900, 0.22], [60900, 8983, 0.24], [108938, 20512, 0.32], [136163, 29224, 0.35], [328350, 96489.63, 0.37]]),
    hoh: rows([[0, 0, 0], [12075, 0, 0.10], [20925, 885, 0.12], [45800, 3870, 0.22], [64925, 8077.5, 0.24], [112950, 19603.5, 0.32], [140175, 28315.5, 0.35], [332375, 95585.5, 0.37]]),
  },
};

const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Builds the annual percentage-method tables the way the IRS does:
 *  - STANDARD table: brackets shifted by (standard deduction - Step 1g amount).
 *  - Step 2 checkbox table: half the brackets, shifted by half the standard deduction.
 * Thresholds are rounded to whole dollars (half up); base amounts come from the unrounded
 * thresholds and are rounded to cents.
 */
export function deriveWithholdingTables(bracketStarts, stdDeduction) {
  const build = (starts, offset) => {
    const out = [{ atLeast: 0, base: 0, rate: 0 }];
    let base = 0;
    for (let i = 0; i < starts.length; i++) {
      if (i > 0) base += (starts[i] - starts[i - 1]) * RATES[i - 1];
      out.push({ atLeast: Math.round(offset + starts[i] + 1e-9), base: r2(base), rate: RATES[i] });
    }
    return out;
  };
  const standard = {}, step2 = {};
  for (const fs of ['mfj', 'single', 'hoh']) {
    standard[fs] = build(bracketStarts[fs], stdDeduction[fs] - W4_STEP1G[fs]);
    step2[fs] = build(bracketStarts[fs].map((s) => s / 2), stdDeduction[fs] / 2);
  }
  return { standard, step2 };
}

const BRACKETS_2026 = {
  single: [0, 12400, 50400, 105700, 201775, 256225, 640600],
  mfj: [0, 24800, 100800, 211400, 403550, 512450, 768700],
  hoh: [0, 17700, 67450, 105700, 201750, 256200, 640600],
  mfs: [0, 12400, 50400, 105700, 201775, 256225, 384350],
};
const STD_2026 = { single: 16100, mfj: 32200, hoh: 24150, mfs: 16100 };

const BRACKETS_2027 = {
  single: [0, 12800, 52025, 109125, 208325, 264550, 661375],
  mfj: [0, 25600, 104050, 218250, 416650, 529100, 793650],
  hoh: [0, 18250, 69650, 109100, 208300, 264550, 661350],
  mfs: [0, 12800, 52025, 109125, 208325, 264550, 396825],
};
const STD_2027 = { single: 16600, mfj: 33200, hoh: 24925, mfs: 16600 };

const COMMON = {
  ssRate: 0.062,
  medicareRate: 0.0145,
  addlMedicareRate: 0.009,
  addlMedicareThreshold: 200000, // employer withholding threshold, all filing statuses
  futaRate: 0.006, // 6.0% less 5.4% state credit; Florida is not a credit-reduction state
  futaWageBase: 7000,
  flRt6WageBase: 7000,
  flRt6NewEmployerRate: 0.027,
  depositPayWithReturnLimit: 2500,
  monthlyDepositorLookbackLimit: 50000,
  futaDepositThreshold: 500,
  safeHarborHighAgi: 150000, // 75,000 if married filing separately
};

export const TAX_TABLES = {
  2026: {
    year: 2026,
    ...COMMON,
    ssWageBase: 184500,
    withholding: WH_2026,
    withholdingOfficial: true,
    brackets: BRACKETS_2026,
    stdDeduction: STD_2026,
    // Sec. 199A threshold: start of the 32% bracket (Rev. Proc. 2025-32)
    qbiThreshold: { single: 201775, mfj: 403550, hoh: 201775, mfs: 201775 },
    sources: ['IRS Pub 15-T (2026)', 'Rev. Proc. 2025-32', 'SSA 2026 wage base $184,500'],
  },
  2027: {
    year: 2027,
    ...COMMON,
    ssWageBase: 192300,
    withholding: deriveWithholdingTables(BRACKETS_2027, STD_2027),
    withholdingOfficial: false,
    brackets: BRACKETS_2027,
    stdDeduction: STD_2027,
    qbiThreshold: { single: 208325, mfj: 416650, hoh: 208325, mfs: 208325 },
    sources: ['Rev. Proc. 2026-35', 'SSA 2027 wage base $192,300', 'Withholding tables PROVISIONAL until 2027 Pub 15-T is released'],
  },
};

export { BRACKETS_2026, STD_2026, BRACKETS_2027, STD_2027 };

export function getTables(year, overrides = {}) {
  const t = overrides[year] || TAX_TABLES[year];
  if (!t) {
    const err = new Error(`No tax tables loaded for ${year}. Payroll for ${year} is blocked until they are added.`);
    err.code = 'NO_TAX_TABLES';
    throw err;
  }
  return t;
}
