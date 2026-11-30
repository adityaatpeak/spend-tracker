export const SOURCES = ['UPI', 'Credit card on UPI', 'Credit card', 'Cash'];

const NO_AMOUNT = "I didn't catch an amount. Try: 400 cigarettes UPI.";
const TOO_LONG = 'That was too long. Keep it short, like: 400 cigarettes UPI.';

const CARD = /\b(credit card|card|cc)\b/g;
const UPI = /\b(upi|gpay|g pay|google pay|phonepe|phone pe|paytm)\b/g;
const CASH = /\bcash\b/g;

const FILLER = /\b(paid|spent|bought|for|with|using|rupees|rupee|rs|on|by|in|via|of|to|at|a|an|the|my)\b/g;

const UNITS = 'kg|kgs|g|gm|gram|grams|l|litre|litres|liter|liters|ml|pc|pcs|piece|pieces|dozen|pack|packs|packet|packets|bottle|bottles|plate|plates';
const UNIT_AFTER = new RegExp(`^\\s*(${UNITS})\\b`);
const UNIT_WORD = new RegExp(`^(${UNITS})$`);
const MULTIPLIER = { k: 1e3, thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5 };

// "biscuits" -> "biscuit", but leave short words and "-ss" words alone ("gas", "glass").
const singular = (w) => {
  const s = w.toLowerCase();
  return s.length > 3 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s;
};

// A sentence can hold a quantity as well as a price ("2 samosas 40", "400 for 2 kg rice").
// Prefer a number marked as money, then ignore numbers followed by a unit, then take the largest.
function findAmount(s) {
  const found = [];
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(?:\s*(k|thousand|lakhs?|lac)\b)?/g)) {
    const before = s.slice(0, m.index);
    const after = s.slice(m.index + m[0].length);
    found.push({
      value: Number(m[1]) * (MULTIPLIER[m[2]] ?? 1),
      start: m.index,
      end: m.index + m[0].length,
      money: /(₹|\brs\.?|\brupees?)\s*$/.test(before) || /^\s*(rs|rupees?)\b/.test(after),
      quantity: UNIT_AFTER.test(after),
    });
  }
  const pool = [found.filter((n) => n.money), found.filter((n) => !n.quantity), found].find((list) => list.length);
  return pool ? pool.reduce((best, n) => (n.value > best.value ? n : best)) : null;
}

export function parseSpend(text) {
  if (typeof text !== 'string') return { error: NO_AMOUNT };
  if (text.length > 200) return { error: TOO_LONG };
  let s = text.toLowerCase().replace(/(\d),(?=\d)/g, '$1');

  const found = findAmount(s);
  const amount = found ? Math.round(found.value * 100) / 100 : 0;
  if (!(amount > 0 && amount <= 10_000_000)) return { error: NO_AMOUNT };
  s = s.slice(0, found.start) + ' ' + s.slice(found.end);

  const has = (pattern) => s.search(pattern) !== -1;
  const card = has(CARD);
  const source = card && has(UPI) ? 'Credit card on UPI' : card ? 'Credit card' : has(CASH) ? 'Cash' : 'UPI';
  s = s.replace(CARD, ' ').replace(UPI, ' ').replace(CASH, ' ');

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

// The word a category correction is remembered under: the first real word, or '' if there is none.
export function keyWord(item) {
  const word = item.trim().toLowerCase().split(/\s+/).find((w) => w && !/^\d/.test(w) && !UNIT_WORD.test(w));
  return word ? singular(word) : '';
}
