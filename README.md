# Spends

A personal spend tracker for one person on one iPhone. Log a spend with one short sentence, spoken to Siri or typed, and see how much of the month's budget is left.

<img src="docs/screenshot.jpg" alt="Home screen: a blue box showing ₹3,820 left with a ring at 24% of budget, three small boxes for today, per day and pace, the entry box with quick-fill chips, and category boxes" width="320">

## What it does

- **One-sentence logging:** `50 chocolate upi` becomes ₹50, item "chocolate", category Snacks, paid by UPI.
- **Three ways in:** "Hey Siri, add spend", a text box in the app, or one-tap home-screen shortcuts for repeat purchases.
- **Payment sources:** UPI, Credit card on UPI, Credit card, Cash. UPI is assumed when none is said.
- **Budgets:** one monthly budget plus optional budgets per category. Over-budget amounts are highlighted.
- **Tap to explore:** tap a category box or a payment-source chip to see just those entries; tap a quick-fill chip to reuse a recent spend.
- **Pace:** shows how much you can spend per day for the rest of the month, and where the month will end up at the current rate. Siri says the daily figure too.
- **Past months:** each month starts fresh; use the ‹ and › buttons next to the month name to look back at earlier months.
- **Entries page and export:** "All entries" on Home opens the month's full list, with a button that exports the month as a CSV file Excel can open.
- **Learns categories:** an unknown item goes to "Other". Change its category once and that word is remembered.
- **Home-screen widget:** shows what is left this month, through the free Scriptable app.

## What you can say

| Sentence | Logged as |
|---|---|
| `50 chocolate upi` | ₹50, chocolate, UPI |
| `200 paid with credit card on UPI for vegetables` | ₹200, vegetables, Credit card on UPI |
| `10 paid with cash for biscuits` | ₹10, biscuits, Cash |
| `2 samosas 40` | ₹40, 2 samosas, UPI |
| `1.5k trip` | ₹1,500, trip, UPI |

The amount must be a number. When a sentence has several numbers, one marked with "rs" or "rupees" wins; otherwise the largest that isn't a quantity (like "2 kg") is used.

## How it is built

- **Server:** one Cloudflare Worker in plain JavaScript (`src/worker.js`) serving a JSON API under `/api/` and the static page in `public/`. Data is in a Cloudflare D1 database.
- **Parser:** `src/parse.js` turns a sentence into amount, item and source. It has no Cloudflare dependencies.
- **Page:** plain HTML, CSS and JavaScript with no build step. Add it to the iPhone home screen from Safari.
- **iPhone pieces:** an Apple Shortcut for Siri and presets, and `ios/widget.js` for Scriptable.
- **Auth:** every `/api/` request needs `Authorization: Bearer <key>`. The key is a Worker secret and is never in this repository.

Months and days are counted in India time. Amounts are rupees, stored as paise.

## API

| Method and path | Purpose |
|---|---|
| `POST /api/spend` with `{ "text": "50 chocolate upi" }` | Log a spend. The reply includes `say`, a line for Siri to speak |
| `GET /api/summary` | This month's spent, budget, remaining, today, by category, by source |
| `GET /api/spends?month=YYYY-MM` | Entries for a month, newest first |
| `PATCH /api/spends/{id}` | Change amount, item, category or source |
| `DELETE /api/spends/{id}` | Remove an entry |
| `GET /api/budgets`, `PUT /api/budgets` | Read or set budgets; also lists learned words |

## Run it locally

```bash
npm install
```

```bash
npx wrangler d1 migrations apply spend-tracker --local
```

```bash
echo "API_KEY=any-local-test-key" > .dev.vars
```

```bash
npx wrangler dev
```

Open http://localhost:8787 and enter the key from `.dev.vars`.

## Tests

```bash
npm test
```

The tests use their own local database, separate from the one `wrangler dev` uses.

## Deploy your own

You need a free Cloudflare account.

```bash
npx wrangler login
```

```bash
npx wrangler d1 create spend-tracker
```

Put the `database_id` it prints into `wrangler.toml`, then:

```bash
npx wrangler d1 migrations apply spend-tracker --remote
```

```bash
npx wrangler deploy
```

```bash
openssl rand -hex 32 | tr -d '\n' > .api-key
```

```bash
npx wrangler secret put API_KEY < .api-key
```

`.api-key` is git-ignored. Keep it; you paste it into the app, the Shortcut and the widget.

## iPhone setup

See [ios/SETUP.md](ios/SETUP.md) for the home-screen app, the Siri Shortcut, one-tap presets, the widget, and how to replace the key.

## Limits

- Logging needs a network connection.
- iOS does not let apps read SMS or bank notifications, so nothing is captured automatically.
- The widget refreshes when iOS allows, roughly every 15 minutes.
- Single user only: one key, no accounts.
