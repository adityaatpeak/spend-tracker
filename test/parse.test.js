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
  assert.ok(parseSpend('5 ' + 'x'.repeat(200)).error);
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

test('with several numbers, the amount is the price, not the quantity', () => {
  assert.deepEqual(parseSpend('2 samosas 40'), { amount: 40, item: '2 samosas', source: 'UPI' });
  assert.deepEqual(parseSpend('Paid 400 for 2 kg rice'), { amount: 400, item: '2 kg rice', source: 'UPI' });
  assert.equal(parseSpend('100 for 250 gram paneer').amount, 100);
  assert.equal(parseSpend('3 chai rs 30 cash').amount, 30);
});

test('k, thousand and lakh multiply the amount', () => {
  assert.deepEqual(parseSpend('1.5k trip'), { amount: 1500, item: 'trip', source: 'UPI' });
  assert.equal(parseSpend('2 thousand rent').amount, 2000);
  assert.deepEqual(parseSpend('5 lakh car'), { amount: 500000, item: 'car', source: 'UPI' });
});

test('Indian comma grouping', () => {
  assert.deepEqual(parseSpend('₹1,20,000 rent'), { amount: 120000, item: 'rent', source: 'UPI' });
});

test('card and UPI said together in any order mean credit card on UPI', () => {
  assert.deepEqual(parseSpend('400 cigarettes credit card UPI'), { amount: 400, item: 'cigarettes', source: 'Credit card on UPI' });
  assert.deepEqual(parseSpend('400 cigarettes credit card via UPI'), { amount: 400, item: 'cigarettes', source: 'Credit card on UPI' });
  assert.deepEqual(parseSpend('400 cigarettes UPI credit card'), { amount: 400, item: 'cigarettes', source: 'Credit card on UPI' });
});

test('spoken app names count as UPI', () => {
  assert.deepEqual(parseSpend('400 cigarettes Google Pay'), { amount: 400, item: 'cigarettes', source: 'UPI' });
  assert.deepEqual(parseSpend('400 cigarettes G Pay'), { amount: 400, item: 'cigarettes', source: 'UPI' });
});

test('verbs and articles are not part of the item', () => {
  assert.equal(parseSpend('Spent 400 on lunch').item, 'lunch');
  assert.equal(parseSpend('bought a pack of cigarettes 400').item, 'pack cigarettes');
  assert.equal(parseSpend('paid 400 to Rahul.').item, 'rahul');
});

test('keyWord skips numbers and units, and can be empty', () => {
  assert.equal(keyWord('2 kg rice'), 'rice');
  assert.equal(keyWord('pack cigarettes'), 'cigarette');
  assert.equal(keyWord('2 kg'), '');
});

test('over-long text gets its own message', () => {
  assert.match(parseSpend('5 ' + 'x'.repeat(200)).error, /too long/i);
});
