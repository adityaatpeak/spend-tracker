import test from 'node:test';
import assert from 'node:assert/strict';
import { istMonth, monthRange, istDayStart, istMonthDays } from '../src/month.js';

test('IST month boundaries', () => {
  assert.equal(istMonth(new Date('2026-11-30T18:40:00Z')), '2026-12'); // 00:10 IST on 1 Dec
  assert.equal(istMonth(new Date('2026-11-30T18:20:00Z')), '2026-11'); // 23:50 IST on 30 Nov
  assert.deepEqual(monthRange('2026-12'), { start: '2026-11-30T18:30:00.000Z', end: '2026-12-31T18:30:00.000Z' });
  assert.equal(istDayStart(new Date('2026-11-30T20:00:00Z')), '2026-11-30T18:30:00.000Z');
});

test('day of month and month length in IST', () => {
  assert.deepEqual(istMonthDays(new Date('2026-11-15T06:00:00Z')), { day: 15, daysInMonth: 30 });
  assert.deepEqual(istMonthDays(new Date('2026-11-30T18:40:00Z')), { day: 1, daysInMonth: 31 }); // 00:10 IST on 1 Dec
  assert.deepEqual(istMonthDays(new Date('2028-02-10T06:00:00Z')), { day: 10, daysInMonth: 29 });
});
