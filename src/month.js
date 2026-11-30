const IST_MS = 330 * 60 * 1000;

const iso = (ms) => new Date(ms).toISOString();

export function istMonth(date) {
  return iso(date.getTime() + IST_MS).slice(0, 7);
}

export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { start: iso(Date.UTC(y, m - 1, 1) - IST_MS), end: iso(Date.UTC(y, m, 1) - IST_MS) };
}

export function istDayStart(date) {
  const d = new Date(date.getTime() + IST_MS);
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST_MS);
}
