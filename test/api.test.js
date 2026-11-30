import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getPlatformProxy } from 'wrangler';
import { handle } from '../src/worker.js';

const proxy = await getPlatformProxy();
const env = { ...proxy.env, API_KEY: 'test-key' };
const NOW = new Date('2026-11-15T06:00:00Z');
after(() => proxy.dispose());

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM spends'),
    env.DB.prepare('DELETE FROM budgets'),
    env.DB.prepare("DELETE FROM words WHERE word NOT IN ('cigarette','vegetable','fruit','biscuit')"),
  ]);
});

async function call(method, path, body, { key = 'test-key', raw } = {}) {
  const headers = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  const init = { method, headers };
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handle(new Request(`http://test${path}`, init), env, NOW);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const log = (text) => call('POST', '/api/spend', { text });
const setBudget = (category, rupees) =>
  env.DB.prepare('INSERT INTO budgets (category, amount_paise) VALUES (?, ?)').bind(category, rupees * 100).run();

const EXAMPLES = [
  '400 paid for cigarette pack using UPI',
  '200 paid with credit card on UPI for vegetables',
  '10 paid with cash for biscuits',
  '700 paid cash for fruits',
];

test('missing or wrong key is rejected identically', async () => {
  const none = await call('GET', '/api/summary', undefined, { key: null });
  const wrong = await call('GET', '/api/summary', undefined, { key: 'nope' });
  assert.equal(none.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(none.body, wrong.body);
});

test('unset server key never means open access', async () => {
  const res = await handle(new Request('http://test/api/summary', { headers: { Authorization: 'Bearer ' } }), { DB: env.DB }, NOW);
  assert.equal(res.status, 500);
});

test('logging a spend stores the parsed parts', async () => {
  const { status, body } = await log(EXAMPLES[0]);
  assert.equal(status, 201);
  assert.equal(body.spend.amount, 400);
  assert.equal(body.spend.item, 'cigarette pack');
  assert.equal(body.spend.category, 'Smoking');
  assert.equal(body.spend.source, 'UPI');
  assert.equal(body.spend.raw, EXAMPLES[0]);
  assert.equal(body.spend.createdAt, NOW.toISOString());
});

test('reply says what is left when a budget is set', async () => {
  await setBudget('', 20000);
  assert.equal((await log(EXAMPLES[0])).body.say, 'Logged ₹400, Smoking, UPI. ₹19,600 left this month.');
});

test('reply says what is spent when no budget is set', async () => {
  assert.equal((await log(EXAMPLES[0])).body.say, 'Logged ₹400, Smoking, UPI. ₹400 spent this month.');
  const { body } = await call('GET', '/api/summary');
  assert.equal(body.budget, null);
  assert.equal(body.remaining, null);
});

test('reply says how far over budget', async () => {
  await setBudget('', 300);
  assert.equal((await log(EXAMPLES[0])).body.say, 'Logged ₹400, Smoking, UPI. Over budget by ₹100.');
});

test('a sentence without an amount stores nothing', async () => {
  const { status, body } = await log('four hundred cigarettes');
  assert.equal(status, 400);
  assert.ok(body.say.length > 0);
  assert.equal((await call('GET', '/api/summary')).body.spent, 0);
});

test('malformed bodies are rejected', async () => {
  assert.equal((await call('POST', '/api/spend', undefined, { raw: 'not json' })).status, 400);
  assert.equal((await call('POST', '/api/spend', {})).status, 400);
  assert.equal((await call('POST', '/api/spend', { text: 42 })).status, 400);
});

test('summary totals by category and source', async () => {
  for (const t of EXAMPLES) await log(t);
  const { body } = await call('GET', '/api/summary');
  assert.equal(body.month, '2026-11');
  assert.equal(body.spent, 1310);
  assert.equal(body.today, 1310);
  assert.deepEqual(body.byCategory[0], { category: 'Groceries', spent: 910, budget: null });
  const bySource = Object.fromEntries(body.bySource.map((s) => [s.source, s.spent]));
  assert.deepEqual(bySource, { UPI: 400, 'Credit card on UPI': 200, Cash: 710 });
});

test('month is counted in IST', async () => {
  const insert = (at) =>
    env.DB.prepare("INSERT INTO spends (amount_paise, item, category, source, raw, created_at) VALUES (10000, 'x', 'Other', 'UPI', 'x', ?)").bind(at).run();
  await insert('2026-10-31T18:40:00.000Z'); // 00:10 IST, 1 Nov
  await insert('2026-10-31T18:20:00.000Z'); // 23:50 IST, 31 Oct
  const { body } = await call('GET', '/api/summary');
  assert.equal(body.spent, 100);
  assert.equal(body.today, 0);
});

test('unknown API paths and methods', async () => {
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('DELETE', '/api/summary')).status, 405);
});
