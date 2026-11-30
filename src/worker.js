import { parseSpend, categorize } from './parse.js';
import { istMonth, monthRange, istDayStart } from './month.js';

const json = (status, body) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const rupees = (paise) => paise / 100;
const fmt = (r) => '₹' + r.toLocaleString('en-IN', { maximumFractionDigits: 2 });

async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Comparing digests rather than the raw strings keeps the comparison time independent of the key.
async function authorized(request, env) {
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return (await sha256(token)) === (await sha256(env.API_KEY));
}

const toSpend = (row) => ({
  id: row.id,
  amount: rupees(row.amount_paise),
  item: row.item,
  category: row.category,
  source: row.source,
  raw: row.raw,
  createdAt: row.created_at,
});

async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

async function wordMap(db) {
  const { results } = await db.prepare('SELECT word, category FROM words').all();
  return Object.fromEntries(results.map((r) => [r.word, r.category]));
}

async function summary(db, now) {
  const month = istMonth(now);
  const { start, end } = monthRange(month);
  const [cats, sources, today, budgets] = await db.batch([
    db.prepare('SELECT category, SUM(amount_paise) AS p FROM spends WHERE created_at >= ? AND created_at < ? GROUP BY category').bind(start, end),
    db.prepare('SELECT source, SUM(amount_paise) AS p FROM spends WHERE created_at >= ? AND created_at < ? GROUP BY source').bind(start, end),
    db.prepare('SELECT COALESCE(SUM(amount_paise), 0) AS p FROM spends WHERE created_at >= ? AND created_at < ?').bind(istDayStart(now), end),
    db.prepare('SELECT category, amount_paise FROM budgets'),
  ]);

  const budgetOf = Object.fromEntries(budgets.results.map((b) => [b.category, rupees(b.amount_paise)]));
  const spentOf = Object.fromEntries(cats.results.map((c) => [c.category, rupees(c.p)]));
  const names = new Set([...Object.keys(spentOf), ...Object.keys(budgetOf).filter((c) => c !== '')]);
  const byCategory = [...names]
    .map((category) => ({ category, spent: spentOf[category] ?? 0, budget: budgetOf[category] ?? null }))
    .sort((a, b) => b.spent - a.spent || a.category.localeCompare(b.category));

  const spent = rupees(cats.results.reduce((sum, c) => sum + c.p, 0));
  const budget = budgetOf[''] ?? null;
  return {
    month,
    spent,
    budget,
    remaining: budget === null ? null : budget - spent,
    today: rupees(today.results[0].p),
    byCategory,
    bySource: sources.results.map((s) => ({ source: s.source, spent: rupees(s.p) })).sort((a, b) => b.spent - a.spent),
  };
}

function standing(s) {
  if (s.remaining === null) return `${fmt(s.spent)} spent this month.`;
  if (s.remaining < 0) return `Over budget by ${fmt(-s.remaining)}.`;
  return `${fmt(s.remaining)} left this month.`;
}

async function addSpend(request, env, now) {
  const body = await readJson(request);
  if (!body || typeof body.text !== 'string') {
    const error = 'Send the spend as text, like: 400 cigarettes UPI.';
    return json(400, { error, say: error });
  }
  const parsed = parseSpend(body.text);
  if (parsed.error) return json(400, { error: parsed.error, say: parsed.error });

  const category = categorize(parsed.item, await wordMap(env.DB));
  const row = await env.DB
    .prepare('INSERT INTO spends (amount_paise, item, category, source, raw, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
    .bind(Math.round(parsed.amount * 100), parsed.item, category, parsed.source, body.text, now.toISOString())
    .first();
  const spend = toSpend(row);
  const say = `Logged ${fmt(spend.amount)}, ${spend.category}, ${spend.source}. ${standing(await summary(env.DB, now))}`;
  return json(201, { spend, say });
}

const ROUTES = [
  [/^\/api\/spend$/, { POST: (m, request, env, now) => addSpend(request, env, now) }],
  [/^\/api\/summary$/, { GET: async (m, request, env, now) => json(200, await summary(env.DB, now)) }],
];

export async function handle(request, env, now = new Date()) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
  if (!env.API_KEY) return json(500, { error: 'Server is not configured.' });
  if (!(await authorized(request, env))) return json(401, { error: 'Unauthorized' });

  for (const [pattern, methods] of ROUTES) {
    const match = pathname.match(pattern);
    if (!match) continue;
    const handler = methods[request.method];
    return handler ? handler(match, request, env, now) : json(405, { error: 'Method not allowed' });
  }
  return json(404, { error: 'Not found' });
}

export default { fetch: (request, env) => handle(request, env) };
