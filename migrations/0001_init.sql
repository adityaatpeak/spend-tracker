CREATE TABLE spends (
  id INTEGER PRIMARY KEY,
  amount_paise INTEGER NOT NULL,
  item TEXT NOT NULL,
  category TEXT NOT NULL,
  source TEXT NOT NULL,
  raw TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX spends_created_at ON spends (created_at);

CREATE TABLE words (word TEXT PRIMARY KEY, category TEXT NOT NULL);
INSERT INTO words (word, category) VALUES
  ('cigarette', 'Smoking'), ('vegetable', 'Groceries'), ('fruit', 'Groceries'), ('biscuit', 'Groceries');

CREATE TABLE budgets (category TEXT PRIMARY KEY, amount_paise INTEGER NOT NULL);
