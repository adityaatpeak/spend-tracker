import { parseSpend, categorize, keyWord, SOURCES } from './parse.js';
import { istMonth, monthRange, istDayStart, istMonthDays } from './month.js';

const json = (status, body) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

// Every error carries `say`, so the Siri shortcut always has a line to speak.
const fail = (status, error) => json(status, { error, say: error });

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
  return (await sha256(token.trim())) === (await sha256(env.API_KEY.trim()));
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

async function summary(db, now, month = istMonth(now)) {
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
  const remaining = budget === null ? null : budget - spent;

  // Pace only makes sense for the month in progress. Today counts as a day left and as a day elapsed.
  const isCurrent = month === istMonth(now);
  const { day, daysInMonth } = istMonthDays(now);
  const daysLeft = isCurrent ? daysInMonth - day + 1 : 0;
  return {
    month,
    spent,
    budget,
    remaining,
    daysLeft,
    perDay: !isCurrent || remaining === null ? null : Math.max(0, Math.floor(remaining / daysLeft)),
    projected: isCurrent ? Math.round((spent / day) * daysInMonth) : null,
    today: rupees(today.results[0].p),
    byCategory,
    bySource: sources.results.map((s) => ({ source: s.source, spent: rupees(s.p) })).sort((a, b) => b.spent - a.spent),
  };
}

function standing(s) {
  if (s.remaining === null) return `${fmt(s.spent)} spent this month.`;
  if (s.remaining < 0) return `Over budget by ${fmt(-s.remaining)}.`;
  return s.perDay > 0 ? `${fmt(s.remaining)} left this month, ${fmt(s.perDay)} a day.` : `${fmt(s.remaining)} left this month.`;
}

async function addSpend(request, env, now) {
  const body = await readJson(request);
  if (!body || typeof body.text !== 'string') {
    return fail(400, 'Send the spend as text, like: 50 chocolate UPI.');
  }
  const parsed = parseSpend(body.text);
  if (parsed.error) return fail(400, parsed.error);

  const category = categorize(parsed.item, await wordMap(env.DB));
  const row = await env.DB
    .prepare('INSERT INTO spends (amount_paise, item, category, source, raw, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
    .bind(Math.round(parsed.amount * 100), parsed.item, category, parsed.source, body.text, now.toISOString())
    .first();
  const spend = toSpend(row);
  const say = `Logged ${fmt(spend.amount)}, ${spend.category}, ${spend.source}. ${standing(await summary(env.DB, now))}`;
  return json(201, { spend, say });
}

const bad = (error) => fail(400, error);
const isMoney = (v, min) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= 10_000_000;
const cleanName = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);

// The month a request asks for (default: the current IST month), or null if it is malformed.
function monthOf(request, now) {
  const month = new URL(request.url).searchParams.get('month') ?? istMonth(now);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null;
}
const BAD_MONTH = 'month must look like 2026-11.';

async function listSpends(request, env, now) {
  const month = monthOf(request, now);
  if (!month) return bad(BAD_MONTH);
  const { start, end } = monthRange(month);
  const { results } = await env.DB
    .prepare('SELECT * FROM spends WHERE created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC')
    .bind(start, end)
    .all();
  return json(200, { spends: results.map(toSpend) });
}

async function editSpend(id, request, env) {
  const body = await readJson(request);
  if (!body) return bad('Send the changes as JSON.');
  const changes = {};
  if ('amount' in body) {
    if (!isMoney(body.amount, 0.01)) return bad('amount must be a positive number.');
    changes.amount_paise = Math.round(body.amount * 100);
  }
  if ('item' in body) {
    if (!(changes.item = cleanName(body.item, 100))) return bad('item must be 1 to 100 characters.');
  }
  if ('category' in body) {
    if (!(changes.category = cleanName(body.category, 40))) return bad('category must be 1 to 40 characters.');
  }
  if ('source' in body) {
    if (!SOURCES.includes(body.source)) return bad(`source must be one of: ${SOURCES.join(', ')}.`);
    changes.source = body.source;
  }
  const columns = Object.keys(changes); // only the fixed names set above, never caller-supplied
  if (!columns.length) return bad('Nothing to change.');

  const row = await env.DB
    .prepare(`UPDATE spends SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ? RETURNING *`)
    .bind(...columns.map((c) => changes[c]), id)
    .first();
  if (!row) return fail(404, 'That spend no longer exists.');

  const word = keyWord(row.item);
  if (changes.category && word && row.item !== 'unnamed') {
    await env.DB
      .prepare('INSERT INTO words (word, category) VALUES (?, ?) ON CONFLICT (word) DO UPDATE SET category = excluded.category')
      .bind(word, changes.category)
      .run();
  }
  return json(200, { spend: toSpend(row) });
}

async function deleteSpend(id, env) {
  const row = await env.DB.prepare('DELETE FROM spends WHERE id = ? RETURNING id').bind(id).first();
  return row ? json(204, null) : fail(404, 'That spend no longer exists.');
}

async function getBudgets(env) {
  const [budgets, words, known] = await env.DB.batch([
    env.DB.prepare('SELECT category, amount_paise FROM budgets ORDER BY category'),
    env.DB.prepare('SELECT word, category FROM words ORDER BY word'),
    env.DB.prepare("SELECT category FROM spends UNION SELECT category FROM words UNION SELECT category FROM budgets WHERE category != '' ORDER BY category"),
  ]);
  const overall = budgets.results.find((b) => b.category === '');
  return json(200, {
    overall: overall ? rupees(overall.amount_paise) : null,
    categories: budgets.results.filter((b) => b.category !== '').map((b) => ({ category: b.category, budget: rupees(b.amount_paise) })),
    words: words.results,
    knownCategories: known.results.map((r) => r.category),
  });
}

async function putBudgets(request, env) {
  const body = await readJson(request);
  if (!body) return bad('Send the budgets as JSON.');
  const entries = [];
  if ('overall' in body) entries.push(['', body.overall]);
  if ('categories' in body) {
    if (!body.categories || typeof body.categories !== 'object') return bad('categories must be an object.');
    for (const [name, value] of Object.entries(body.categories)) {
      const category = cleanName(name, 40);
      if (!category) return bad('Category names must be 1 to 40 characters.');
      entries.push([category, value]);
    }
  }
  if (entries.some(([, v]) => v !== null && !isMoney(v, 0))) return bad('A budget must be a number, or null to remove it.');
  if (entries.length) {
    await env.DB.batch(
      entries.map(([category, value]) =>
        value === null
          ? env.DB.prepare('DELETE FROM budgets WHERE category = ?').bind(category)
          : env.DB
              .prepare('INSERT INTO budgets (category, amount_paise) VALUES (?, ?) ON CONFLICT (category) DO UPDATE SET amount_paise = excluded.amount_paise')
              .bind(category, Math.round(value * 100)),
      ),
    );
  }
  return getBudgets(env);
}

const ROUTES = [
  [/^\/api\/spend$/, { POST: (m, request, env, now) => addSpend(request, env, now) }],
  [/^\/api\/summary$/, {
    GET: async (m, request, env, now) => {
      const month = monthOf(request, now);
      return month ? json(200, await summary(env.DB, now, month)) : bad(BAD_MONTH);
    },
  }],
  [/^\/api\/spends$/, { GET: (m, request, env, now) => listSpends(request, env, now) }],
  [
    /^\/api\/spends\/(\d{1,15})$/,
    {
      PATCH: (m, request, env) => editSpend(Number(m[1]), request, env),
      DELETE: (m, request, env) => deleteSpend(Number(m[1]), env),
    },
  ],
  [/^\/api\/budgets$/, { GET: (m, request, env) => getBudgets(env), PUT: (m, request, env) => putBudgets(request, env) }],
];

export async function handle(request, env, now = new Date()) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
  if (!env.API_KEY?.trim()) return fail(500, 'The spend tracker is not set up yet.');
  if (!(await authorized(request, env))) return fail(401, 'The secret key was not accepted.');

  for (const [pattern, methods] of ROUTES) {
    const match = pathname.match(pattern);
    if (!match) continue;
    const handler = methods[request.method];
    return handler ? handler(match, request, env, now) : fail(405, 'The spend tracker does not support that request.');
  }
  return fail(404, 'The spend tracker has no such address.');
}

export default { fetch: (request, env) => handle(request, env) };
