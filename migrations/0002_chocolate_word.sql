-- Databases created before the seed word changed get the new one too. Existing words are left alone.
INSERT OR IGNORE INTO words (word, category) VALUES ('chocolate', 'Snacks');
