# Spend Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-user spend tracker: log a spend with one sentence (Siri, typed, or one-tap preset), see spent and remaining budget in a home-screen web app and widget.

**Architecture:** One Cloudflare Worker serves a static one-page app and a small JSON API backed by a D1 database. A pure-JavaScript sentence parser is shared by every way of logging. iPhone integration is an Apple Shortcut (Siri and presets) and a Scriptable widget script, both calling the API with a secret key.

**Tech Stack:** Cloudflare Workers (plain JavaScript, ES modules, no framework), D1, Workers static assets, `wrangler` as the only dev dependency, Node's built-in test runner (`node --test`), plain HTML/CSS/JS page, Scriptable (iOS), Apple Shortcuts.

**Spec:** `spend-tracker-design.md` (same folder). Visual reference: https://claude.ai/artifact/5VXBZyafUJSeMgAzJafBSS (Home, Edit, Budgets, Widget).

## Global Constraints

- Single user. No sign-up, no multi-user tables.
- Rupees only. Store amounts as integer paise; the API sends and receives rupees as numbers.
- Sources are exactly: `UPI`, `Credit card on UPI`, `Credit card`, `Cash`. Default when none is spoken: `UPI`.
- Unknown item → category `Other`. Categories are free text; no rename or delete.
- Months and days are counted in IST (UTC+5:30). Timestamps are stored as UTC ISO strings.
- Every `/api/*` request needs `Authorization: Bearer <key>`; wrong or missing → 401 with no detail. The page itself is served without the key and contains no data.
- The key lives only in a Worker secret (`API_KEY`) and a local git-ignored file `.api-key`. Never in code, the repository, logs, or chat output.
- Must fit the Cloudflare free plan. Address is the Worker's `workers.dev` URL; no custom domain.
- No dependencies beyond `wrangler`. No build step for the page.
- The page inserts all user text with `textContent`, never `innerHTML`.
- Before writing the auth code in Task 2, the implementer loads the `security:tribal-knowledge` skill (authentication checklist) as the owner's setup requires.
- Cloudflare config syntax (static assets, D1 bindings, `getPlatformProxy`) must be checked against the current Cloudflare docs before use, not written from memory.

## Review Focus

1. A source keyword inside another word ("cashew", "cardamom", "broccoli") must not be read as Cash / Credit card. → Task 1 test.
2. Amounts written as "1,200", "₹99.50" or "rs 400" must parse to 1200, 99.5 and 400. → Task 1 test.
3. A sentence with no digits ("four hundred cigarettes", empty text) must return a clean spoken error, never a crash or a ₹0 entry. → Task 1 and Task 2 tests.
4. A spend at 00:10 IST on the 1st (18:40 UTC the previous day) must count in the new month. → Task 2 test.
5. With no budget set, summary `remaining` is `null` and the spoken reply reports the amount spent instead of the amount left. → Task 2 test.

## File Structure

| File | Responsibility |
|---|---|
| `package.json` | `"type": "module"`, `test` script (`node --test`), `wrangler` dev dependency |
| `wrangler.toml` | Worker name `spend-tracker`, `main = "src/worker.js"`, static assets from `public/`, D1 binding `DB` |
| `migrations/0001_init.sql` | Tables and seed words |
| `src/parse.js` | Sentence → amount, item, source; item → category |
| `src/month.js` | IST month and day boundaries |
| `src/worker.js` | Auth, routing, D1 queries, reply sentence |
| `public/index.html` | The whole app page (Home, Edit, Budgets views) |
| `public/manifest.json`, `public/icon.png` | Home-screen install |
| `ios/widget.js` | Scriptable widget |
| `ios/SETUP.md` | Step-by-step Siri Shortcut, preset Shortcuts, widget and home-screen install |
| `test/parse.test.js`, `test/month.test.js`, `test/api.test.js` | Checks |
| `.gitignore` | `node_modules`, `.wrangler`, `.api-key`, `.dev.vars` |

---

### Task 1: Project skeleton and sentence parser

**Files:**
- Create: `package.json`, `.gitignore`, `src/parse.js`
- Test: `test/parse.test.js`

**Interfaces:**
- Produces:
  - `parseSpend(text: string): { amount: number, item: string, source: string } | { error: string }` — `amount` in rupees.
  - `categorize(item: string, words: Record<string, string>): string` — returns a category or `"Other"`.
  - `keyWord(item: string): string` — the first word of the item, lower-cased, with one trailing "s" removed ("cigarettes pack" → "cigarette"). Used for learning.
  - `SOURCES: string[]` — the four source names in the order above.

- [ ] **Step 1: `git init`, write `package.json` and `.gitignore`**

- [ ] **Step 2: Write the failing tests in `test/parse.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpend, categorize, keyWord } from '../src/parse.js';

const words = { cigarette: 'Smoking', vegetable: 'Groceries', fruit: 'Groceries', biscuit: 'Groceries' };

test('owner examples', () => {
  assert.deepEqual(parseSpend('400 paid for cigarette pack using UPI'), { amount: 400, item: 'cigarette pack', source: 'UPI' });
  assert.deepEqual(parseSpend('200 paid with credit card on UPI for vegetables'), { amount: 200, item: 'vegetables', source: 'Credit card on UPI' });
  assert.deepEqual(parseSpend('10 paid with cash for biscuits'), { amount: 10, item: 'biscuits', source: 'Cash' });
  assert.deepEqual(parseSpend('700 paid cash for fruits'), { amount: 700, item: 'fruits', source: 'Cash' });
});

test('source defaults to UPI; short forms', () => {
  assert.equal(parseSpend('50 chai').source, 'UPI');
  assert.equal(parseSpend('50 chai gpay').source, 'UPI');
  assert.equal(parseSpend('900 shoes cc').source, 'Credit card');
  assert.equal(parseSpend('900 shoes cc upi').source, 'Credit card on UPI');
});

test('source words inside other words are ignored', () => {
  assert.deepEqual(parseSpend('300 cashew'), { amount: 300, item: 'cashew', source: 'UPI' });
  assert.equal(parseSpend('80 cardamom').item, 'cardamom');
  assert.equal(parseSpend('60 broccoli').item, 'broccoli');
});

test('amount formats', () => {
  assert.equal(parseSpend('1,200 rent share').amount, 1200);
  assert.equal(parseSpend('₹99.50 coffee').amount, 99.5);
  assert.equal(parseSpend('rs 400 petrol').amount, 400);
  assert.equal(parseSpend('petrol 400 rupees cash').item, 'petrol');
});

test('no usable amount is an error', () => {
  assert.ok(parseSpend('four hundred cigarettes').error);
  assert.ok(parseSpend('').error);
  assert.ok(parseSpend('0 nothing').error);
});

test('item with nothing left is "unnamed"', () => {
  assert.equal(parseSpend('250 cash').item, 'unnamed');
});

test('categorize and keyWord', () => {
  assert.equal(categorize('cigarette pack', words), 'Smoking');
  assert.equal(categorize('Vegetables', words), 'Groceries');
  assert.equal(categorize('auto fare', words), 'Other');
  assert.equal(keyWord('Cigarettes pack'), 'cigarette');
});
```

- [ ] **Step 3: Run `npm test`. Expected: FAIL, module not found.**

- [ ] **Step 4: Implement `src/parse.js`**

Rules the tests do not fully pin:
- Amount: first number in the text after removing thousands commas; must be > 0 and ≤ 10,000,000.
- Source: match whole words only, longest phrase first: "credit card on upi" / "cc on upi" / "cc upi" → Credit card on UPI; "credit card" / "card" / "cc" → Credit card; "cash" → Cash; "upi" / "gpay" / "phonepe" / "paytm" → UPI.
- Filler words removed from the item (whole words): paid, for, with, using, rupees, rupee, rs, on, by, in, via, of.
- `categorize` checks each word of the item, lower-cased and with one trailing "s" removed, against `words`; first hit wins.
- Error text is one spoken-style sentence: "I didn't catch an amount. Try: 400 cigarettes UPI."
- Input longer than 200 characters → error.

- [ ] **Step 5: Run `npm test`. Expected: PASS.**

- [ ] **Step 6: Commit** — `feat: sentence parser`

---

### Task 2: Database, auth, logging a spend, month summary

**Files:**
- Create: `wrangler.toml`, `migrations/0001_init.sql`, `src/month.js`, `src/worker.js`
- Test: `test/month.test.js`, `test/api.test.js`

**Interfaces:**
- Consumes: `parseSpend`, `categorize`, `SOURCES` from Task 1.
- Produces:
  - `istMonth(date: Date): string` → `"YYYY-MM"` in IST.
  - `monthRange(ym: string): { start: string, end: string }` → UTC ISO instants of the IST month's first moment and the next month's first moment.
  - `istDayStart(date: Date): string` → UTC ISO instant of that IST day's midnight.
  - Worker default export `{ fetch(request, env) }` with `env.DB` (D1) and `env.API_KEY`.
  - `POST /api/spend` body `{ "text": string }` → 201 `{ "spend": Spend, "say": string }`; parse error → 400 `{ "error": string, "say": string }`.
  - `GET /api/summary` → `{ "month": "YYYY-MM", "spent": number, "budget": number|null, "remaining": number|null, "today": number, "byCategory": [{ "category", "spent", "budget": number|null }], "bySource": [{ "source", "spent" }] }`. `byCategory` sorted by spent, descending; categories with a budget but no spend are included.
  - `Spend = { "id": number, "amount": number, "item": string, "category": string, "source": string, "raw": string, "createdAt": string }`.
- Schema:
  - `spends(id INTEGER PRIMARY KEY, amount_paise INTEGER NOT NULL, item TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, raw TEXT NOT NULL, created_at TEXT NOT NULL)` with an index on `created_at`.
  - `words(word TEXT PRIMARY KEY, category TEXT NOT NULL)` seeded: cigarette → Smoking; vegetable, fruit, biscuit → Groceries.
  - `budgets(category TEXT PRIMARY KEY, amount_paise INTEGER NOT NULL)`; the overall monthly budget is the row with `category = ''`.

- [ ] **Step 1: Write `wrangler.toml` and the migration; apply locally**

Run: `npx wrangler d1 migrations apply spend-tracker --local`
Expected: migration `0001_init.sql` applied.

- [ ] **Step 2: Write the failing tests**

`test/month.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { istMonth, monthRange, istDayStart } from '../src/month.js';

test('IST month boundaries', () => {
  assert.equal(istMonth(new Date('2026-11-30T18:40:00Z')), '2026-12'); // 00:10 IST on 1 Dec
  assert.equal(istMonth(new Date('2026-11-30T18:20:00Z')), '2026-11'); // 23:50 IST on 30 Nov
  assert.deepEqual(monthRange('2026-12'), { start: '2026-11-30T18:30:00.000Z', end: '2026-12-31T18:30:00.000Z' });
  assert.equal(istDayStart(new Date('2026-11-30T20:00:00Z')), '2026-11-30T18:30:00.000Z');
});
```

`test/api.test.js` uses wrangler's `getPlatformProxy()` for a local `env.DB`, calls `worker.fetch(new Request(...), { ...env, API_KEY: 'test-key' })` directly, and empties `spends` and `budgets` before each test. Cases and assertions:

| Test | Assert |
|---|---|
| no header / wrong key | `GET /api/summary` → 401 for both; body has no hint which |
| log a spend | `POST /api/spend {text:'400 paid for cigarette pack using UPI'}` → 201; `spend.amount === 400`, `category === 'Smoking'`, `source === 'UPI'`, `raw` is the sentence |
| reply with budget | budget row `''` = 20000 rupees, then log 400 → `say === 'Logged ₹400, Smoking, UPI. ₹19,600 left this month.'` |
| reply without budget | log 400 → `say === 'Logged ₹400, Smoking, UPI. ₹400 spent this month.'`; summary `budget === null`, `remaining === null` |
| reply over budget | budget 300, log 400 → `say === 'Logged ₹400, Smoking, UPI. Over budget by ₹100.'` |
| bad sentence | `{text:'four hundred cigarettes'}` → 400, `say` is a non-empty string, `spends` still empty |
| bad body | non-JSON body and missing `text` → 400 |
| summary totals | log the four owner examples → `spent === 1310`, `today === 1310`, `bySource` has UPI 400, Credit card on UPI 200, Cash 710; `byCategory[0]` is `{category:'Groceries', spent:910, budget:null}` |
| month boundary | insert a row with `created_at = '2026-10-31T18:40:00.000Z'` and one at `'2026-10-31T18:20:00.000Z'`; summary for a `now` of 2026-11-15 counts only the first |

The handler takes "now" from an optional third argument or `new Date()` so the month-boundary test can fix the date.

- [ ] **Step 3: Run `npm test`. Expected: FAIL.**

- [ ] **Step 4: Implement `src/month.js` and `src/worker.js`**

- Auth: compare SHA-256 digests of the presented key and `env.API_KEY` (works in both the Worker and Node; avoids early-exit string comparison). Missing `env.API_KEY` → 500, never "open".
- Rupee formatting in `say`: Indian digit grouping via `toLocaleString('en-IN')`, no decimals unless the amount has paise.
- All SQL uses bound parameters.
- Unknown path under `/api/` → 404 JSON. Wrong method → 405.

- [ ] **Step 5: Run `npm test`. Expected: PASS.**

- [ ] **Step 6: Commit** — `feat: API for logging and month summary`

---

### Task 3: History, edit, delete, budgets, learning words

**Files:**
- Modify: `src/worker.js`
- Test: `test/api.test.js`

**Interfaces:**
- Consumes: `keyWord`, `SOURCES`; `Spend` shape from Task 2.
- Produces:
  - `GET /api/spends?month=YYYY-MM` (default: current IST month) → `{ "spends": Spend[] }`, newest first.
  - `PATCH /api/spends/{id}` body with any of `amount`, `item`, `category`, `source` → 200 `{ "spend": Spend }`; unknown id → 404.
  - `DELETE /api/spends/{id}` → 204; unknown id → 404.
  - `GET /api/budgets` → `{ "overall": number|null, "categories": [{ "category", "budget" }], "words": [{ "word", "category" }], "knownCategories": string[] }`.
  - `PUT /api/budgets` body `{ "overall": number|null, "categories": { [category]: number|null } }` → 200 with the same shape as GET. `null` removes that budget.

- [ ] **Step 1: Write the failing tests**

| Test | Assert |
|---|---|
| list | log two spends → `GET /api/spends` returns both, newest first |
| edit amount and source | PATCH `{amount: 450, source: 'Cash'}` → returned spend has both; summary `spent` reflects 450 |
| learning | log `'120 auto fare'` (category Other); PATCH `{category:'Travel'}`; then log `'90 auto'` → its category is `'Travel'`; `GET /api/budgets` `words` includes `{word:'auto', category:'Travel'}` |
| validation | PATCH `{source:'Bitcoin'}` → 400; `{amount: -5}` → 400; `{amount:'abc'}` → 400; `{category:''}` → 400; category longer than 40 characters → 400 |
| delete | DELETE → 204; second DELETE → 404; summary `spent` drops |
| budgets | PUT `{overall: 20000, categories: {Smoking: 2000}}` → GET returns them; summary `byCategory` has Smoking with `budget: 2000` even with no Smoking spend; PUT `{overall: null, categories: {Smoking: null}}` clears both |
| budget validation | PUT `{overall: -1}` → 400 |

- [ ] **Step 2: Run `npm test`. Expected: FAIL.**

- [ ] **Step 3: Implement the routes**

- Learning: when a PATCH changes `category`, upsert `keyWord(item)` → new category into `words`. Skip if the item is `unnamed`.
- `knownCategories`: distinct categories across `spends`, `words` and `budgets`, sorted.

- [ ] **Step 4: Run `npm test`. Expected: PASS.**

- [ ] **Step 5: Commit** — `feat: edit, delete, budgets and learned words`

---

### Task 4: The app page

**Files:**
- Create: `public/index.html`, `public/manifest.json`, `public/icon.png`

**Interfaces:**
- Consumes: every route from Tasks 2 and 3.

Match the mockup's four artboards for layout, colours and copy (ground `#F6F7F9`, cards `#FFFFFF`, text `#14181F`, muted `#5B6472`, accent `#1F5FD1`, over-budget `#B4520A`, track `#E3E7ED`; Inter with a system fallback). Add a dark colour scheme with `prefers-color-scheme`.

- [ ] **Step 1: Build the page**

One file, three views switched in place (Home, Edit, Budgets):
- First open, or any 401: ask for the key, store it in `localStorage`, retry.
- Home: month name, "₹X left" (or "₹X spent" when no budget; "Over by ₹X" in the over-budget colour), progress bar, entry box, by category, by source, today's entries.
- Entry box: submit on Return; show the server's `say` line for a few seconds; on a 400 show the error and keep the text.
- Tap an entry → Edit view: amount, item, category (text field plus buttons for `knownCategories`), four source buttons, Delete with a confirm.
- Budgets view: overall budget, one row per known category, read-only word list.
- Home shows today's entries plus a "This month" list below them, so older entries can be edited.
- Reload data when the page becomes visible again.
- Meta tags for full-screen home-screen use (`apple-mobile-web-app-capable`, viewport with `viewport-fit=cover`), `manifest.json` with name "Spends", `display: standalone`.
- All inputs have labels; buttons are real `<button>`s; touch targets at least 44 px.

- [ ] **Step 2: Check it locally**

Run: `npx wrangler dev` with a local `.dev.vars` containing a test `API_KEY`.
In a browser at phone width, verify: key prompt appears once; logging the four owner examples updates the totals to ₹1,310; editing a category updates the list; setting a budget of 2000 shows "₹690 left"; deleting works; a wrong key returns to the prompt; dark mode is readable.

- [ ] **Step 3: Commit** — `feat: app page`

---

### Task 5: Deploy and live check

**Files:**
- Modify: `wrangler.toml` (real `database_id`)

Owner actions (cannot be done for them): create the free Cloudflare account; approve the sign-in when `npx wrangler login` opens the browser.

- [ ] **Step 1:** `npx wrangler login` (owner approves in browser).
- [ ] **Step 2:** `npx wrangler d1 create spend-tracker`; put the returned `database_id` in `wrangler.toml`.
- [ ] **Step 3:** `npx wrangler d1 migrations apply spend-tracker --remote`.
- [ ] **Step 4:** Generate the key into `.api-key` (32 random bytes, hex; file mode 600) and load it as the `API_KEY` secret from that file, without printing it.
- [ ] **Step 5:** `npx wrangler deploy`. Record the `workers.dev` URL in `ios/SETUP.md`.
- [ ] **Step 6: Live check** with `curl` against the deployed URL, reading the key from `.api-key`:
  - no key → 401
  - `POST /api/spend` with `'1 test spend cash'` → 201 and a `say` line
  - `GET /api/summary` → `spent` is 1
  - `DELETE` that spend → 204; summary back to 0
- [ ] **Step 7: Commit** — `chore: deploy config`

---

### Task 6: iPhone pieces

**Files:**
- Create: `ios/widget.js`, `ios/SETUP.md`

**Interfaces:**
- Consumes: `POST /api/spend` (`say`), `GET /api/summary`.

- [ ] **Step 1: Write `ios/widget.js`** (Scriptable)

Small widget matching the mockup: "November · left", the remaining amount (or spent when no budget), a progress bar, "₹X of ₹Y", "Today ₹Z". Dark background `#14181F`, bar `#6FA3FF`. The URL and key are two constants at the top of the script. Tapping opens the app URL. On a failed fetch, show "Can't reach server" instead of stale or blank numbers.

- [ ] **Step 2: Write `ios/SETUP.md`**

Numbered, click-by-click instructions for:
1. Adding the app to the home screen from Safari and pasting the key.
2. The "Add spend" Shortcut: Dictate Text → Get Contents of URL (POST, JSON body `text`, `Authorization` header) → Get Dictionary Value `say` → Speak Text. Then "Hey Siri, add spend".
3. A preset Shortcut template: same as above with a fixed Text action (example: `10 biscuits cash`) in place of Dictate; add to the home screen.
4. Installing Scriptable, pasting `widget.js`, setting the two constants, adding the widget.
5. Where the key is (`.api-key` on the Mac) and how to replace it if it leaks (regenerate, reload the secret, update the three places).

- [ ] **Step 3: Owner walkthrough**

With the owner on their iPhone: say "Hey Siri, add spend" → "400 cigarettes UPI" and confirm Siri speaks the reply and the entry shows in the app; run one preset; confirm the widget shows the numbers.

- [ ] **Step 4: Commit** — `feat: iPhone shortcut guide and widget`
