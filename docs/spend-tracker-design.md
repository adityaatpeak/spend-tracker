# Spend Tracker — Design

Date: 2026-11-30

## Intent

A personal spend tracker for one person on one iPhone. Logging a spend must take one short sentence ("400 cigarettes UPI"), spoken to Siri or typed, so that it actually gets done at the moment of paying. The home view answers two things at a glance: how much is spent this month and how much budget is left.

Why a web app: a native app installed with a free Apple ID expires every 7 days. A hosted web app never expires and needs no Xcode.

Why Cloudflare rather than a VM: the owner had no server or domain yet. Cloudflare Workers gives an HTTPS address with no machine to patch, firewall, or back up.

## Goals

- Log a spend by voice through Siri without opening anything.
- Log a spend by typing or dictating one sentence in the app.
- One-tap logging of repeat purchases from the home screen.
- Every spend has: amount, item, category, source, time.
- Sources: UPI, Credit card on UPI, Credit card, Cash.
- Monthly budget, overall and optionally per category.
- Home view and a home-screen widget show spent and remaining.

## Non-goals

- Multiple users, sign-up, sharing.
- Automatic capture from SMS or bank notifications (iOS does not allow it).
- Income, investments, bank balances, multi-currency (rupees only).
- Offline logging. Logging needs a network connection.
- App Store distribution.

## Anti-goals

- Logging that takes more than one sentence or more than a few seconds.
- Spend data readable by anyone on the internet without the secret key.
- Losing history because the server disk died.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A (picked) | Hosted web app; Siri through an Apple Shortcut; glance widget through the Scriptable app | No expiry, no Xcode, least work. Needs network; widget is a workaround; data is on an internet-facing service |
| B | Native app, paid developer account | Real widgets, offline. US$99/year, Xcode, far more work |
| C | Native app, free Apple ID with an auto re-signing tool | No fee, but breaks often |

A was picked by the owner: the 7-day expiry was the deciding problem, and A removes it.

Hosting for A:

| | Hosting | Trade-off |
|---|---|---|
| Cloudflare Workers + D1 (picked) | No server. Free HTTPS address on `workers.dev`, database with built-in point-in-time restore, one-command deploy | Server code is JavaScript; data sits with Cloudflare |
| Oracle Cloud Always Free VM | A machine the owner controls | Account, VM, two firewalls, hostname, patching, certificates and a backup job to own |

The owner picked Cloudflare.

## How it works

### Pieces

1. **Server** (one Cloudflare Worker, free plan): serves the app page and the API; data lives in one D1 database.
2. **App page**: one page, added to the iPhone home screen, opens full-screen.
3. **Siri Shortcut** "Add spend": dictate → send text to server → Siri speaks the reply.
4. **Preset Shortcuts**: one per repeat purchase, placed on the home screen; each sends a fixed sentence.
5. **Scriptable widget**: a small script that fetches the month summary and draws spent / remaining.

### The sentence parser (server side)

One function used by every way of logging.

- **Amount**: the first number in the sentence. No number → reject with "I didn't catch an amount".
- **Source**: matched by keywords, longest match first.
  - "credit card on upi", "cc on upi", "cc upi" → Credit card on UPI
  - "credit card", "card", "cc" → Credit card
  - "cash" → Cash
  - "upi", "gpay", "phonepe", "paytm" → UPI
  - nothing matched → UPI (the owner's most common source)
- **Item**: whatever words remain after removing the amount, the source words, and filler ("paid", "for", "with", "using", "rupees", "rs", "on").
- **Category**: looked up from a word → category table. Seeded with a few (cigarettes → Smoking; vegetables, fruits, biscuits → Groceries). Unknown item → "Other". Changing an entry's category in the app saves that item word to the table, so the next time it is recognised.

Examples from the owner:

| Sentence | Amount | Item | Category | Source |
|---|---|---|---|---|
| 400 paid for cigarette pack using UPI | 400 | cigarette pack | Smoking | UPI |
| 200 paid with credit card on UPI for vegetables | 200 | vegetables | Groceries | Credit card on UPI |
| 10 paid with cash for biscuits | 10 | biscuits | Groceries | Cash |
| 700 paid cash for fruits | 700 | fruits | Groceries | Cash |

### API

All requests carry the secret key in an `Authorization: Bearer` header. Wrong or missing key → 401.

- `POST /api/spend` body `{text}` → parses, stores, returns the entry plus a spoken-style line: "Logged ₹400, Smoking, UPI. ₹6,200 left this month."
- `GET /api/summary` → month total, budget, remaining, totals by category and by source.
- `GET /api/spends?month=YYYY-MM` → entries for a month.
- `PATCH /api/spends/{id}`, `DELETE /api/spends/{id}` → fix or remove an entry.
- `GET/PUT /api/budgets` → overall monthly budget and optional per-category budgets.

Months and days are counted in India time (IST).

### Home view

```
┌──────────────────────────────┐
│  November                    │
│                              │
│      ₹6,200 left             │
│  ████████████░░░░░░  ₹13,800 │
│  spent of ₹20,000            │
│                              │
│ ┌──────────────────────────┐ │
│ │ 400 cigarettes upi    🎤 │ │
│ └──────────────────────────┘ │
│                              │
│  By category                 │
│  Groceries   ₹4,100 / 6,000  │
│  Smoking     ₹2,400 / 2,000 !│
│  Other       ₹7,300          │
│                              │
│  By source                   │
│  UPI ₹8,900 · Cash ₹3,100    │
│  CC on UPI ₹1,800            │
│                              │
│  Today                       │
│  ₹400  cigarette pack   UPI  │
│  ₹10   biscuits         Cash │
└──────────────────────────────┘
```

- The text box takes the same sentence as Siri; the mic is the iPhone keyboard's own dictation.
- Tapping an entry opens edit (amount, item, category, source) and delete.
- A second screen holds budgets and the category word list.
- First open asks for the secret key once and remembers it on the phone.
- Over-budget categories and an over-budget month are marked clearly.

### Widget (Scriptable)

Small widget: "₹6,200 left" large, "₹13,800 of ₹20,000" below, a thin progress bar. Tapping opens the app page. Refresh timing is controlled by iOS (roughly every 15+ minutes), so it can lag a recent entry.

### Siri Shortcut

Actions: Dictate Text → Get Contents of URL (POST `/api/spend`, key in header) → Speak the returned line. Delivered as step-by-step setup instructions, since shortcuts can't be handed over as a ready file.

## Constraints

- HTTPS is required; the Worker's `workers.dev` address provides it. No custom domain.
- Must fit the Cloudflare free plan.
- Single user.
- The owner creates the Cloudflare account and signs in to the deploy tool themselves. The builder deploys from the owner's Mac after that and tests the live address end to end.
- The secret key is generated at deploy time and stored as a Worker secret, never in the code or the repository. The owner pastes it into the app, the Shortcut and the Scriptable script.

## Decisions made by the designer (not yet confirmed by the owner)

- Budget shape: one overall monthly budget plus optional per-category budgets; no rollover of unspent budget.
- Default source when none is spoken: UPI.
- Server: one Worker in plain JavaScript, no framework. The only tool dependency is Cloudflare's deploy tool (`wrangler`).
- App page: one HTML file, plain JavaScript, no build step, served by the same Worker.
- Backup: rely on D1's built-in point-in-time restore. No export job.
- The parser is its own module with no Cloudflare dependencies, so it can be tested with Node's built-in test runner.
- Presets are Apple Shortcuts only, each sending a fixed sentence to `POST /api/spend`. No preset buttons or preset storage inside the app. Delivered as a template in the setup instructions; the owner makes one per repeat purchase.
- Categories are free text, not a fixed list. A category exists once any entry or word-table row uses it; the edit screen offers existing names and accepts a new one. Any category can have a budget. No rename or delete of categories; re-categorise entries instead.
- Parser check: one small test file covering the four owner examples plus "no amount" and "no source".

## Left to the builder

- Exact visual styling (simple, readable, supports dark mode).
- Table layout inside D1.
- Wording of error replies.
