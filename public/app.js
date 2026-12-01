'use strict';

const SOURCES = ['UPI', 'Cash', 'Credit card on UPI', 'Credit card'];
const IST_MS = 330 * 60 * 1000;

const $ = (id) => document.getElementById(id);
const inr = (n) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const istDay = (d) => new Date(new Date(d).getTime() + IST_MS).toISOString().slice(0, 10);

// All text reaches the page through textContent, so a spend's item can never run as markup.
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'onclick') node.addEventListener('click', v);
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}
const fill = (node, kids) => node.replaceChildren(...kids);

const store = {
  get() { try { return localStorage.getItem('key') || ''; } catch { return ''; } },
  set(v) { try { localStorage.setItem('key', v); } catch { /* private mode: key lasts until reload */ } },
};
let key = store.get();

function show(name) {
  for (const v of ['key', 'home', 'edit', 'budgets']) $('view-' + v).hidden = v !== name;
  window.scrollTo(0, 0);
}

class Unauthorized extends Error {}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    $('key-error').textContent = key ? 'That key was not accepted.' : '';
    show('key');
    throw new Unauthorized('Wrong key');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data.say || data.error)) || 'Something went wrong.');
  return data;
}

const failText = (err) => (err instanceof TypeError ? "Can't reach the server. Check your connection." : err.message);

function parseAmount(text) {
  const t = text.replace(/[,₹\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

// ---- Home ----

// The month on screen, as 'YYYY-MM'. null means the current month.
let viewMonth = null;
let shownMonth = '';
const currentMonth = () => istDay(Date.now()).slice(0, 7);

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

function goToMonth(delta) {
  const target = shiftMonth(shownMonth || currentMonth(), delta);
  if (target > currentMonth()) return;
  viewMonth = target === currentMonth() ? null : target;
  $('status').textContent = '';
  loadHome();
}

function bar(spent, budget, thin) {
  const over = budget !== null && spent > budget;
  const pct = budget ? Math.min(100, (spent / budget) * 100) : 0;
  const inner = el('div', { class: 'fill' + (over ? ' over' : '') });
  inner.style.width = pct + '%';
  return el('div', { class: 'track' + (thin ? ' thin' : ''), 'aria-hidden': 'true' }, inner);
}

function spendRow(s, withDate) {
  const date = new Date(new Date(s.createdAt).getTime() + IST_MS);
  const meta = withDate ? `${date.getUTCDate()} ${date.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' })} · ${s.source}` : s.source;
  return el('button', { class: 'spend', type: 'button', onclick: () => openEdit(s) },
    el('span', { class: 'amt', text: inr(s.amount) }),
    el('span', { class: 'item', text: s.item }),
    el('span', { class: 'meta', text: meta }));
}

async function loadHome() {
  let summary, spends;
  try {
    const query = viewMonth ? '?month=' + viewMonth : '';
    [summary, { spends }] = await Promise.all([api('GET', '/api/summary' + query), api('GET', '/api/spends' + query)]);
  } catch (err) {
    if (err instanceof Unauthorized) return;
    // Show the home view even with nothing loaded, so the message is visible on a cold start.
    show('home');
    $('status').className = 'status error';
    $('status').textContent = failText(err);
    return;
  }
  store.set(key); // only a key the server accepted is remembered
  show('home');

  shownMonth = summary.month;
  const isCurrent = shownMonth === currentMonth();
  if (isCurrent) viewMonth = null;
  const monthDate = new Date(shownMonth + '-01T00:00:00Z');
  const monthName = monthDate.toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
  $('month').textContent = isCurrent ? monthName : `${monthName} ${monthDate.getUTCFullYear()}`;
  $('month-next').disabled = isCurrent;
  $('add-form').hidden = !isCurrent; // a new spend is always logged now, in the current month

  const { spent, budget, remaining } = summary;
  const over = remaining !== null && remaining < 0;
  const when = isCurrent ? 'this month' : `in ${monthName}`;
  $('hero-label').textContent = budget === null ? `Spent ${when}` : over ? 'Over budget by' : isCurrent ? 'Left this month' : `Left unspent ${when}`;
  $('hero-amount').textContent = inr(budget === null ? spent : Math.abs(remaining));
  $('hero-amount').classList.toggle('over', over);
  $('hero-track').hidden = budget === null;
  $('hero-fill').style.width = (budget ? Math.min(100, (spent / budget) * 100) : 0) + '%';
  $('hero-fill').classList.toggle('over', over);
  if (budget !== null) $('hero-track').setAttribute('aria-label', `${Math.round((spent / (budget || 1)) * 100)} percent of budget spent`);
  $('hero-spent').textContent = budget === null ? 'No budget set' : `${inr(spent)} spent`;
  $('hero-budget').textContent = budget === null ? '' : `of ${inr(budget)}`;

  // Pace: what can be spent per day, and where the month ends up at the current rate.
  const pace = [];
  if (summary.perDay > 0) pace.push(`${inr(summary.perDay)} a day for ${summary.daysLeft === 1 ? 'today' : `the next ${summary.daysLeft} days`}`);
  if (summary.projected !== null && spent > 0) pace.push(`on pace for ${inr(summary.projected)}`);
  const paceOver = budget !== null && summary.projected !== null && spent > 0 && summary.projected > budget;
  const paceText = pace.join(' · ') + (paceOver ? ', over budget' : '');
  $('hero-pace').textContent = paceText.charAt(0).toUpperCase() + paceText.slice(1);
  $('hero-pace').classList.toggle('over', paceOver);
  $('hero-pace').hidden = pace.length === 0;

  fill($('by-category'), summary.byCategory.length ? summary.byCategory.map((c) => {
    const catOver = c.budget !== null && c.spent > c.budget;
    const value = c.budget === null ? `${inr(c.spent)} · no budget`
      : catOver ? `${inr(c.spent)} / ${inr(c.budget)} · over by ${inr(c.spent - c.budget)}`
      : `${inr(c.spent)} / ${inr(c.budget)}`;
    const head = el('div', { class: 'row' },
      el('span', { class: 'cat-name', text: c.category }),
      el('span', { class: 'cat-value' + (catOver ? ' over strong' : ''), text: value }));
    return c.budget === null ? el('div', {}, head) : el('div', { class: 'stack' }, head, bar(c.spent, c.budget, true));
  }) : [el('div', { class: 'empty', text: 'Nothing spent yet this month.' })]);

  $('by-source').parentElement.hidden = summary.bySource.length === 0;
  fill($('by-source'), summary.bySource.map((s) => el('div', { text: s.source }, el('strong', { text: inr(s.spent) }))));

  const today = istDay(Date.now());
  const todays = spends.filter((s) => istDay(s.createdAt) === today);
  const earlier = spends.filter((s) => istDay(s.createdAt) !== today);
  $('today-total').textContent = inr(summary.today);
  fill($('today-list'), todays.length ? todays.map((s) => spendRow(s, false)) : [el('div', { class: 'empty', text: 'Nothing logged today.' })]);
  $('today-section').hidden = !isCurrent;
  $('earlier-title').textContent = isCurrent ? 'Earlier this month' : 'All entries';
  $('earlier-section').hidden = isCurrent && earlier.length === 0;
  fill($('earlier-list'), earlier.length ? earlier.map((s) => spendRow(s, true)) : [el('div', { class: 'empty', text: 'Nothing was logged this month.' })]);
}

$('month-prev').addEventListener('click', () => goToMonth(-1));
$('month-next').addEventListener('click', () => goToMonth(1));

$('add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('add-input');
  const text = input.value.trim();
  if (!text) return;
  const status = $('status');
  status.className = 'status';
  status.textContent = 'Saving…';
  try {
    const { say } = await api('POST', '/api/spend', { text });
    input.value = '';
    await loadHome();
    status.textContent = say;
  } catch (err) {
    status.className = 'status error';
    status.textContent = failText(err);
  }
});

// ---- Edit ----

let editing = null;
let pickedSource = '';

function drawSources() {
  fill($('edit-sources'), SOURCES.map((s) => el('button', {
    class: 'pick', type: 'button', 'aria-pressed': String(s === pickedSource), text: s,
    onclick: () => { pickedSource = s; drawSources(); },
  })));
}

async function openEdit(spend) {
  editing = spend;
  pickedSource = spend.source;
  $('edit-raw').textContent = `You said: “${spend.raw}”`;
  $('edit-amount').value = String(spend.amount);
  $('edit-item').value = spend.item;
  $('edit-category').value = spend.category;
  $('edit-error').textContent = '';
  $('status').textContent = '';
  fill($('edit-chips'), []);
  drawSources();
  show('edit');
  try {
    const { knownCategories } = await api('GET', '/api/budgets');
    fill($('edit-chips'), knownCategories.map((c) => el('button', {
      class: 'chip', type: 'button', text: c, onclick: () => { $('edit-category').value = c; },
    })));
  } catch { /* suggestions are optional */ }
}

$('edit-cancel').addEventListener('click', () => show('home'));

$('edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount = parseAmount($('edit-amount').value);
  if (amount === null || Number.isNaN(amount) || amount <= 0) {
    $('edit-error').textContent = 'Enter an amount above zero.';
    return;
  }
  const changes = { amount, item: $('edit-item').value, source: pickedSource };
  const category = $('edit-category').value.trim();
  if (category !== editing.category) changes.category = category;
  try {
    await api('PATCH', `/api/spends/${editing.id}`, changes);
    await loadHome();
  } catch (err) {
    $('edit-error').textContent = failText(err);
  }
});

$('edit-delete').addEventListener('click', async () => {
  if (!confirm(`Delete ${inr(editing.amount)} ${editing.item}? This can't be undone.`)) return;
  try {
    await api('DELETE', `/api/spends/${editing.id}`);
    await loadHome();
  } catch (err) {
    $('edit-error').textContent = failText(err);
  }
});

// ---- Budgets ----

let budgetInputs = [];

async function openBudgets() {
  let data;
  try {
    data = await api('GET', '/api/budgets');
  } catch (err) {
    if (!(err instanceof Unauthorized)) $('status').textContent = failText(err);
    return;
  }
  $('budgets-error').textContent = '';
  $('status').textContent = '';
  $('budget-overall').value = data.overall === null ? '' : String(data.overall);
  const current = Object.fromEntries(data.categories.map((c) => [c.category, c.budget]));
  budgetInputs = data.knownCategories.map((category, i) => {
    const input = el('input', { id: 'budget-' + i, type: 'text', inputmode: 'decimal', placeholder: 'none' });
    if (category in current) input.value = String(current[category]);
    return { category, input };
  });
  fill($('budget-rows'), budgetInputs.length
    ? budgetInputs.map(({ category, input }) => el('div', { class: 'line' }, el('label', { for: input.id, text: category }), input))
    : [el('div', { class: 'empty', text: 'Categories appear here once you log a spend.' })]);
  fill($('word-rows'), data.words.map((w) => el('div', { class: 'line' },
    el('span', { class: 'word', text: w.word }), el('span', { class: 'muted', text: w.category }))));
  show('budgets');
}

$('open-budgets').addEventListener('click', openBudgets);
$('budgets-back').addEventListener('click', () => show('home'));

$('budgets-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const overall = parseAmount($('budget-overall').value);
  const categories = {};
  for (const { category, input } of budgetInputs) categories[category] = parseAmount(input.value);
  if ([overall, ...Object.values(categories)].some((v) => Number.isNaN(v) || (v !== null && v < 0))) {
    $('budgets-error').textContent = 'Budgets must be numbers. Leave a box empty for no budget.';
    return;
  }
  try {
    await api('PUT', '/api/budgets', { overall, categories });
    await loadHome();
  } catch (err) {
    $('budgets-error').textContent = failText(err);
  }
});

// ---- Key and start-up ----

$('key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const typed = $('key-input').value.trim();
  if (!/^[\x21-\x7e]+$/.test(typed)) {
    $('key-error').textContent = 'That does not look like the key. Paste it again.';
    return;
  }
  key = typed;
  $('key-error').textContent = '';
  $('key-input').value = '';
  loadHome();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('view-home').hidden) loadHome();
});

if (key) loadHome();
else show('key');
