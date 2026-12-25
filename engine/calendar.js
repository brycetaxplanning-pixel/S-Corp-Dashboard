// Date helpers. All dates are ISO strings 'YYYY-MM-DD' and are handled in UTC so that
// time zones never shift a deadline.

// 'adhoc' (paid when needed) is planned and withheld as monthly.
export const PERIODS_PER_YEAR = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, adhoc: 12 };

export function toDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function iso(date) {
  return date.toISOString().slice(0, 10);
}
export function ymd(y, m, d) {
  return iso(new Date(Date.UTC(y, m - 1, d)));
}
export function addDays(isoDate, n) {
  const d = toDate(isoDate);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export function lastDayOfMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function dayOfWeek(isoDate) {
  return toDate(isoDate).getUTCDay(); // 0 Sun .. 6 Sat
}
export function quarterOf(isoDate) {
  return Math.floor((Number(isoDate.slice(5, 7)) - 1) / 3) + 1;
}
export function monthOf(isoDate) {
  return Number(isoDate.slice(5, 7));
}
export function yearOf(isoDate) {
  return Number(isoDate.slice(0, 4));
}

function nthWeekday(y, m, weekday, n) {
  // n >= 1: nth weekday of month; n = -1: last
  if (n > 0) {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
    return ymd(y, m, day);
  }
  const last = lastDayOfMonth(y, m);
  const lastDow = new Date(Date.UTC(y, m - 1, last)).getUTCDay();
  return ymd(y, m, last - ((lastDow - weekday + 7) % 7));
}

function observed(isoDate) {
  const dow = dayOfWeek(isoDate);
  if (dow === 6) return addDays(isoDate, -1);
  if (dow === 0) return addDays(isoDate, 1);
  return isoDate;
}

const holidayCache = new Map();

/** Legal holidays that move IRS / Florida DOR due dates (observed dates). */
export function holidays(y) {
  if (holidayCache.has(y)) return holidayCache.get(y);
  const list = [
    observed(ymd(y, 1, 1)), // New Year's Day
    nthWeekday(y, 1, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(y, 2, 1, 3), // Washington's Birthday
    observed(ymd(y, 4, 16)), // DC Emancipation Day (moves IRS deadlines)
    nthWeekday(y, 5, 1, -1), // Memorial Day
    observed(ymd(y, 6, 19)), // Juneteenth
    observed(ymd(y, 7, 4)), // Independence Day
    nthWeekday(y, 9, 1, 1), // Labor Day
    nthWeekday(y, 10, 1, 2), // Columbus Day
    observed(ymd(y, 11, 11)), // Veterans Day
    nthWeekday(y, 11, 4, 4), // Thanksgiving
    observed(ymd(y, 12, 25)), // Christmas
  ];
  // Inauguration Day (Jan 20 every 4 years after 1965) is a DC legal holiday.
  if ((y - 1965) % 4 === 0) list.push(observed(ymd(y, 1, 20)));
  // New Year's Day of next year observed on Dec 31 of this year when Jan 1 is a Saturday.
  const nextNy = observed(ymd(y + 1, 1, 1));
  if (nextNy.startsWith(String(y))) list.push(nextNy);
  const set = new Set(list);
  holidayCache.set(y, set);
  return set;
}

export function isBusinessDay(isoDate) {
  const dow = dayOfWeek(isoDate);
  if (dow === 0 || dow === 6) return false;
  return !holidays(yearOf(isoDate)).has(isoDate);
}

/** A due date falling on a weekend or legal holiday moves to the next business day. */
export function rollForward(isoDate) {
  let d = isoDate;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return d;
}
export function rollBack(isoDate) {
  let d = isoDate;
  while (!isBusinessDay(d)) d = addDays(d, -1);
  return d;
}

/**
 * Pay dates for a year.
 *  weekly / biweekly: every 7 / 14 days from `anchor` (a pay date, any year), default the first Friday of the year.
 *  semimonthly: the 15th and the last day of each month.
 *  monthly: the last day of each month.
 * Dates that land on a weekend or holiday move to the previous business day (rule 'prev', the default)
 * or the next one ('next').
 */
export function payDates(year, frequency, { anchor, rule = 'prev' } = {}) {
  const adjust = (d) => (rule === 'next' ? rollForward(d) : rollBack(d));
  const out = [];
  if (frequency === 'semimonthly') {
    for (let m = 1; m <= 12; m++) {
      out.push({ nominal: ymd(year, m, 15), periodStart: ymd(year, m, 1), periodEnd: ymd(year, m, 15) });
      out.push({ nominal: ymd(year, m, lastDayOfMonth(year, m)), periodStart: ymd(year, m, 16), periodEnd: ymd(year, m, lastDayOfMonth(year, m)) });
    }
  } else if (frequency === 'monthly' || frequency === 'adhoc') {
    for (let m = 1; m <= 12; m++) {
      out.push({ nominal: ymd(year, m, lastDayOfMonth(year, m)), periodStart: ymd(year, m, 1), periodEnd: ymd(year, m, lastDayOfMonth(year, m)) });
    }
  } else if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = frequency === 'weekly' ? 7 : 14;
    const a = anchor || nthWeekday(year, 1, 5, 1);
    // first date on the anchor's cycle that falls on or after Jan 1 of `year`
    const daysFromAnchor = (toDate(ymd(year, 1, 1)) - toDate(a)) / 86400000;
    const first = addDays(a, Math.ceil(daysFromAnchor / step) * step);
    for (let d = first; yearOf(d) === year; d = addDays(d, step)) {
      out.push({ nominal: d, periodStart: addDays(d, -step + 1), periodEnd: d });
    }
  } else {
    throw new Error(`Unknown pay frequency: ${frequency}`);
  }
  // Wages are taxed in the year they are paid; adjusted date can't leave the year.
  return out.map((p) => {
    let payDate = adjust(p.nominal);
    if (yearOf(payDate) !== year) payDate = rule === 'next' ? rollBack(p.nominal) : rollForward(p.nominal);
    return { ...p, payDate };
  });
}
