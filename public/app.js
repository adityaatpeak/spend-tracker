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

let listView = 'home'; // the list screen to return to after an edit: 'home' or 'entries'

function show(name) {
  if (name === 'home' || name === 'entries') listView = name;
  for (const v of ['key', 'home', 'entries', 'edit', 'budgets']) $('view-' + v).hidden = v !== name;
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

function bar(spent, budget) {
  const over = budget !== null && spent > budget;
  const inner = el('div', { class: 'fill' + (over ? ' over' : '') });
  inner.style.width = (budget ? Math.min(100, (spent / budget) * 100) : 0) + '%';
  return el('div', { class: 'track', 'aria-hidden': 'true' }, inner);
}

function spendRow(s, withDate) {
  const date = new Date(new Date(s.createdAt).getTime() + IST_MS);
  const day = withDate ? `${date.getUTCDate()} ${date.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' })} · ` : '';
  return el('button', { class: 'spend', type: 'button', onclick: () => openEdit(s) },
    el('span', { class: 'avatar', 'aria-hidden': 'true', text: (s.category[0] || '?').toUpperCase() }),
    el('span', { class: 'what' },
      el('span', { class: 'item', text: s.item }),
      el('span', { class: 'meta', text: `${day}${s.category} · ${s.source}` })),
    el('span', { class: 'amt', text: inr(s.amount) }));
}

let data = null; // the last loaded { summary, spends }
let filter = null; // { kind: 'category' | 'source', value }: narrows the entry list
const RING = 2 * Math.PI * 27;
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

const matches = (s) => !filter || (filter.kind === 'category' ? s.category : s.source) === filter.value;

function setFilter(kind, value) {
  filter = { kind, value };
  render(false);
  show('entries');
}

// Count the big number up from zero on a fresh load.
function countUp(node, to, animate) {
  if (!animate || calm.matches || to === 0) {
    node.textContent = inr(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 500);
    node.textContent = inr(Math.round(to * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
    else node.textContent = inr(to);
  };
  requestAnimationFrame(step);
}

function statTile(label, value, sub, over) {
  return el('div', { class: 'tile' },
    el('div', { class: 'tile-label', text: label }),
    el('div', { class: 'tile-value' + (over ? ' over' : ''), text: value }),
    el('div', { class: 'tile-sub', text: sub || '' }));
}

// The sentences logged most often this month, offered as one-tap fills for the entry box.
function quickFills(spends) {
  const groups = new Map();
  for (const s of spends) {
    if (s.item === 'unnamed') continue;
    const text = `${s.amount} ${s.item} ${s.source.toLowerCase()}`;
    const g = groups.get(text) || { text, label: `${s.item} ${inr(s.amount)}`, count: 0 };
    g.count += 1;
    groups.set(text, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 5);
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
  data = { summary, spends };
  if (filter && !spends.some(matches)) filter = null;
  show(listView);
  render(true);
}

function render(animate) {
  const { summary, spends } = data;
  shownMonth = summary.month;
  const isCurrent = shownMonth === currentMonth();
  if (isCurrent) viewMonth = null;
  const monthDate = new Date(shownMonth + '-01T00:00:00Z');
  const monthName = monthDate.toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
  $('month').textContent = isCurrent ? monthName : `${monthName} ${monthDate.getUTCFullYear()}`;
  $('month-next').disabled = isCurrent;
  $('add-form').hidden = !isCurrent; // a new spend is always logged now, in the current month

  // Hero box: the headline number and a ring showing how much of the budget is used.
  const { spent, budget, remaining } = summary;
  const over = remaining !== null && remaining < 0;
  const when = isCurrent ? 'this month' : `in ${monthName}`;
  $('hero-label').textContent = budget === null ? `Spent ${when}` : over ? 'Over budget by' : isCurrent ? 'Left this month' : `Left unspent ${when}`;
  countUp($('hero-amount'), budget === null ? spent : Math.abs(remaining), animate);
  $('hero-sub').textContent = budget === null ? 'No budget set' : `${inr(spent)} spent of ${inr(budget)}`;
  const used = budget ? spent / budget : 0;
  $('hero-ring').hidden = budget === null;
  $('hero-ring').classList.toggle('over', over);
  $('hero-ring').setAttribute('aria-label', `${Math.round(used * 100)} percent of budget spent`);
  $('ring-fill').style.strokeDashoffset = String(RING * (1 - Math.min(1, used)));
  $('ring-text').textContent = Math.round(used * 100) + '%';

  // Three small boxes under the hero.
  const paceOver = budget !== null && summary.projected !== null && spent > 0 && summary.projected > budget;
  const biggest = spends.reduce((top, s) => (!top || s.amount > top.amount ? s : top), null);
  const daysInMonth = new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 0)).getUTCDate();
  fill($('stat-tiles'), isCurrent ? [
    statTile('Today', inr(summary.today)),
    summary.perDay !== null
      ? statTile('Per day', inr(summary.perDay), `${summary.daysLeft} ${summary.daysLeft === 1 ? 'day' : 'days'} left`)
      : statTile('Entries', String(spends.length)),
    statTile('On pace for', spent > 0 ? inr(summary.projected) : '—', paceOver ? 'over budget' : '', paceOver),
  ] : [
    statTile('Entries', String(spends.length)),
    statTile('Daily average', inr(Math.round(spent / daysInMonth))),
    statTile('Biggest', biggest ? inr(biggest.amount) : '—', biggest ? biggest.item : ''),
  ]);

  const quick = isCurrent ? quickFills(spends) : [];
  $('quick').hidden = quick.length === 0;
  fill($('quick'), quick.map((q) => el('button', {
    class: 'chip', type: 'button', text: q.label,
    onclick: () => { $('add-input').value = q.text; $('add-input').focus(); },
  })));

  // Category boxes and source chips: tap one to narrow the list below.
  const picked = (kind, value) => String(Boolean(filter && filter.kind === kind && filter.value === value));
  $('category-section').hidden = summary.byCategory.length === 0;
  fill($('by-category'), summary.byCategory.map((c) => {
    const catOver = c.budget !== null && c.spent > c.budget;
    const sub = c.budget === null ? 'no budget' : catOver ? `over by ${inr(c.spent - c.budget)}` : `of ${inr(c.budget)}`;
    return el('button', { class: 'tile tap', type: 'button', 'aria-pressed': picked('category', c.category), onclick: () => setFilter('category', c.category) },
      el('div', { class: 'tile-label', text: c.category }),
      el('div', { class: 'tile-value' + (catOver ? ' over' : ''), text: inr(c.spent) }),
      el('div', { class: 'tile-sub' + (catOver ? ' over' : ''), text: sub }),
      ...(c.budget === null ? [] : [bar(c.spent, c.budget)]));
  }));

  $('source-section').hidden = summary.bySource.length === 0;
  fill($('by-source'), summary.bySource.map((s) => el('button', {
    class: 'chip', type: 'button', 'aria-pressed': picked('source', s.source), onclick: () => setFilter('source', s.source),
  }, el('span', { text: s.source + ' ' }), el('strong', { text: inr(s.spent) }))));

  // Entries: today and earlier, or one filtered list.
  const shown = spends.filter(matches);
  const today = istDay(Date.now());
  const todays = spends.filter((s) => istDay(s.createdAt) === today);
  $('today-total').textContent = inr(summary.today);
  fill($('today-list'), todays.length ? todays.map((s) => spendRow(s, false)) : [el('div', { class: 'empty', text: 'Nothing logged today.' })]);
  $('today-section').hidden = !isCurrent;
  $('open-entries').hidden = spends.length === 0;
  fill($('open-entries'), [el('span', { text: `All entries (${spends.length})` }), el('span', { 'aria-hidden': 'true', text: '›' })]);

  // The Entries page: the whole month, or just the tapped category or payment source.
  $('earlier-title').textContent = filter
    ? `${filter.value} · ${inr(shown.reduce((sum, s) => sum + s.amount, 0))}`
    : `${monthName} entries`;
  $('clear-filter').hidden = !filter;
  $('export').hidden = spends.length === 0;
  fill($('earlier-list'), shown.length ? shown.map((s) => spendRow(s, true)) : [el('div', { class: 'empty', text: 'Nothing was logged this month.' })]);
}

$('clear-filter').addEventListener('click', () => { filter = null; render(false); });

// A leading quote stops Excel from running a cell that starts like a formula.
function csvCell(value) {
  let t = String(value);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

async function exportMonth() {
  const rows = [['Date', 'Item', 'Category', 'Paid with', 'Amount (INR)'],
    ...data.spends.map((s) => [istDay(s.createdAt), s.item, s.category, s.source, s.amount])];
  const csv = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const file = new File([csv], `spends-${shownMonth}.csv`, { type: 'text/csv' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* share sheet closed */ }
    return;
  }
  const link = el('a', { href: URL.createObjectURL(file), download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$('export').addEventListener('click', exportMonth);
$('open-entries').addEventListener('click', () => { filter = null; render(false); show('entries'); });
$('entries-back').addEventListener('click', () => { filter = null; render(false); show('home'); });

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

$('edit-cancel').addEventListener('click', () => show(listView));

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
  if (!document.hidden && !($('view-home').hidden && $('view-entries').hidden)) loadHome();
});

if (key) loadHome();
else show('key');
