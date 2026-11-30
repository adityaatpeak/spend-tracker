export const SOURCES = ['UPI', 'Credit card on UPI', 'Credit card', 'Cash'];

const NO_AMOUNT = "I didn't catch an amount. Try: 400 cigarettes UPI.";

// Longest phrases first so "credit card on upi" is not read as "credit card".
const SOURCE_PATTERNS = [
  [/\b(credit card on upi|cc on upi|cc upi)\b/, 'Credit card on UPI'],
  [/\b(credit card|card|cc)\b/, 'Credit card'],
  [/\bcash\b/, 'Cash'],
  [/\b(upi|gpay|phonepe|paytm)\b/, 'UPI'],
];

const FILLER = /\b(paid|for|with|using|rupees|rupee|rs|on|by|in|via|of)\b/g;

const singular = (w) => w.toLowerCase().replace(/s$/, '');

export function parseSpend(text) {
  if (typeof text !== 'string' || text.length > 200) return { error: NO_AMOUNT };
  let s = text.toLowerCase().replace(/(\d),(?=\d{3})/g, '$1');

  const m = s.match(/\d+(\.\d+)?/);
  const amount = m ? Math.round(Number(m[0]) * 100) / 100 : 0;
  if (!(amount > 0 && amount <= 10_000_000)) return { error: NO_AMOUNT };
  s = s.replace(m[0], ' ');

  let source = 'UPI';
  for (const [pattern, name] of SOURCE_PATTERNS) {
    if (pattern.test(s)) {
      source = name;
      s = s.replace(pattern, ' ');
      break;
    }
  }

  const item = s.replace(FILLER, ' ').replace(/[^\p{L}\p{N}\s'&-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return { amount, item: item || 'unnamed', source };
}

export function categorize(item, words) {
  for (const w of item.split(/\s+/)) {
    const key = singular(w);
    if (Object.hasOwn(words, key)) return words[key];
  }
  return 'Other';
}

export function keyWord(item) {
  return singular(item.trim().split(/\s+/)[0]);
}
