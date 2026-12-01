const IST_MS = 330 * 60 * 1000;

const iso = (ms) => new Date(ms).toISOString();

export function istMonth(date) {
  return iso(date.getTime() + IST_MS).slice(0, 7);
}

export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { start: iso(Date.UTC(y, m - 1, 1) - IST_MS), end: iso(Date.UTC(y, m, 1) - IST_MS) };
}

// Day of the month (1-based) and how many days that month has, in IST.
export function istMonthDays(date) {
  const d = new Date(date.getTime() + IST_MS);
  return { day: d.getUTCDate(), daysInMonth: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() };
}

export function istDayStart(date) {
  const d = new Date(date.getTime() + IST_MS);
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST_MS);
}
