import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getPlatformProxy } from 'wrangler';
import { handle } from '../src/worker.js';

// A separate local database, so tests never touch the data `wrangler dev` uses.
const proxy = await getPlatformProxy({ persist: { path: '.wrangler/test-state/v3' } });
const env = { ...proxy.env, API_KEY: 'test-key' };
const NOW = new Date('2026-11-15T06:00:00Z');
after(() => proxy.dispose());

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM spends'),
    env.DB.prepare('DELETE FROM budgets'),
    env.DB.prepare("DELETE FROM words WHERE word NOT IN ('chocolate','vegetable','fruit','biscuit')"),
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
  '400 paid for chocolate bar using UPI',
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
  assert.equal(body.spend.item, 'chocolate bar');
  assert.equal(body.spend.category, 'Snacks');
  assert.equal(body.spend.source, 'UPI');
  assert.equal(body.spend.raw, EXAMPLES[0]);
  assert.equal(body.spend.createdAt, NOW.toISOString());
});

test('reply says what is left when a budget is set', async () => {
  await setBudget('', 20000);
  assert.equal((await log(EXAMPLES[0])).body.say, 'Logged ₹400, Snacks, UPI. ₹19,600 left this month, ₹1,225 a day.');
});

test('reply says what is spent when no budget is set', async () => {
  assert.equal((await log(EXAMPLES[0])).body.say, 'Logged ₹400, Snacks, UPI. ₹400 spent this month.');
  const { body } = await call('GET', '/api/summary');
  assert.equal(body.budget, null);
  assert.equal(body.remaining, null);
});

test('reply says how far over budget', async () => {
  await setBudget('', 300);
  assert.equal((await log(EXAMPLES[0])).body.say, 'Logged ₹400, Snacks, UPI. Over budget by ₹100.');
});

test('a sentence without an amount stores nothing', async () => {
  const { status, body } = await log('four hundred chocolates');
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

test('history lists the month newest first', async () => {
  await log('10 biscuits cash');
  await env.DB.prepare("UPDATE spends SET created_at = '2026-11-14T06:00:00.000Z'").run();
  await log('700 fruits cash');
  const { body } = await call('GET', '/api/spends');
  assert.deepEqual(body.spends.map((s) => s.item), ['fruits', 'biscuits']);
  assert.deepEqual((await call('GET', '/api/spends?month=2026-10')).body.spends, []);
  assert.equal((await call('GET', '/api/spends?month=garbage')).status, 400);
});

test('editing amount and source changes the totals', async () => {
  const { body } = await log(EXAMPLES[0]);
  const edited = await call('PATCH', `/api/spends/${body.spend.id}`, { amount: 450, source: 'Cash' });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.spend.amount, 450);
  assert.equal(edited.body.spend.source, 'Cash');
  assert.equal((await call('GET', '/api/summary')).body.spent, 450);
  assert.equal((await call('PATCH', '/api/spends/999999', { amount: 1 })).status, 404);
});

test('changing a category teaches the app that word', async () => {
  const first = await log('120 auto fare');
  assert.equal(first.body.spend.category, 'Other');
  await call('PATCH', `/api/spends/${first.body.spend.id}`, { category: 'Travel' });
  assert.equal((await log('90 auto')).body.spend.category, 'Travel');
  const { body } = await call('GET', '/api/budgets');
  assert.ok(body.words.some((w) => w.word === 'auto' && w.category === 'Travel'));
  assert.ok(body.knownCategories.includes('Travel'));
});

test('invalid edits are rejected', async () => {
  const { body } = await log(EXAMPLES[0]);
  const patch = (b) => call('PATCH', `/api/spends/${body.spend.id}`, b).then((r) => r.status);
  assert.equal(await patch({ source: 'Bitcoin' }), 400);
  assert.equal(await patch({ amount: -5 }), 400);
  assert.equal(await patch({ amount: 'abc' }), 400);
  assert.equal(await patch({ category: '' }), 400);
  assert.equal(await patch({ category: 'x'.repeat(41) }), 400);
  assert.equal(await patch({ item: '' }), 400);
  assert.equal(await patch({}), 400);
  assert.equal((await call('GET', '/api/summary')).body.spent, 400);
});

test('deleting a spend removes it from the totals', async () => {
  const { body } = await log(EXAMPLES[0]);
  assert.equal((await call('DELETE', `/api/spends/${body.spend.id}`)).status, 204);
  assert.equal((await call('DELETE', `/api/spends/${body.spend.id}`)).status, 404);
  assert.equal((await call('GET', '/api/summary')).body.spent, 0);
});

test('budgets can be set and cleared', async () => {
  const put = await call('PUT', '/api/budgets', { overall: 20000, categories: { Snacks: 2000 } });
  assert.equal(put.status, 200);
  assert.equal(put.body.overall, 20000);
  assert.deepEqual(put.body.categories, [{ category: 'Snacks', budget: 2000 }]);
  const summary = (await call('GET', '/api/summary')).body;
  assert.equal(summary.remaining, 20000);
  assert.deepEqual(summary.byCategory, [{ category: 'Snacks', spent: 0, budget: 2000 }]);

  const cleared = await call('PUT', '/api/budgets', { overall: null, categories: { Snacks: null } });
  assert.equal(cleared.body.overall, null);
  assert.deepEqual(cleared.body.categories, []);
});

test('invalid budgets are rejected', async () => {
  assert.equal((await call('PUT', '/api/budgets', { overall: -1 })).status, 400);
  assert.equal((await call('PUT', '/api/budgets', { categories: { Snacks: 'lots' } })).status, 400);
  assert.equal((await call('PUT', '/api/budgets', { categories: { '': 5 } })).status, 400);
});

test('every error reply carries a line Siri can speak', async () => {
  assert.ok((await call('GET', '/api/summary', undefined, { key: 'nope' })).body.say);
  assert.ok((await call('GET', '/api/nope')).body.say);
  assert.ok((await call('DELETE', '/api/summary')).body.say);
});

test('a stray newline around the key does not lock the owner out', async () => {
  const res = await handle(
    new Request('http://test/api/summary', { headers: { Authorization: 'Bearer test-key ' } }),
    { DB: env.DB, API_KEY: 'test-key\n' }, NOW);
  assert.equal(res.status, 200);
});

test('re-categorising an item with no real word teaches nothing', async () => {
  const { body } = await log('400 for 2 kg');
  await call('PATCH', `/api/spends/${body.spend.id}`, { category: 'Groceries' });
  const words = (await call('GET', '/api/budgets')).body.words.map((w) => w.word);
  assert.deepEqual(words, ['biscuit', 'chocolate', 'fruit', 'vegetable']);
});

test('summary can be asked for an earlier month', async () => {
  const insert = (at, paise) =>
    env.DB.prepare("INSERT INTO spends (amount_paise, item, category, source, raw, created_at) VALUES (?, 'x', 'Other', 'UPI', 'x', ?)").bind(paise, at).run();
  await insert('2026-10-10T06:00:00.000Z', 8900);
  await log('200 lunch');
  await setBudget('', 20000);

  const past = (await call('GET', '/api/summary?month=2026-10')).body;
  assert.equal(past.month, '2026-10');
  assert.equal(past.spent, 89);
  assert.equal(past.remaining, 19911);
  assert.equal(past.today, 0);

  assert.equal((await call('GET', '/api/summary')).body.spent, 200);
  assert.equal((await call('GET', '/api/summary?month=nope')).status, 400);
});

test('summary gives a daily allowance and a month-end projection', async () => {
  await setBudget('', 20000);
  await log('400 chocolate');
  const { body } = await call('GET', '/api/summary'); // NOW is 15 Nov IST: 16 days left counting today, 15 elapsed of 30
  assert.equal(body.daysLeft, 16);
  assert.equal(body.perDay, 1225);
  assert.equal(body.projected, 800);
});

test('no budget means no daily allowance, but still a projection', async () => {
  await log('400 chocolate');
  const { body } = await call('GET', '/api/summary');
  assert.equal(body.perDay, null);
  assert.equal(body.projected, 800);
});

test('an overspent budget leaves nothing per day', async () => {
  await setBudget('', 300);
  await log('400 chocolate');
  assert.equal((await call('GET', '/api/summary')).body.perDay, 0);
});

test('a past month has no allowance or projection', async () => {
  await setBudget('', 20000);
  const { body } = await call('GET', '/api/summary?month=2026-10');
  assert.equal(body.daysLeft, 0);
  assert.equal(body.perDay, null);
  assert.equal(body.projected, null);
});
