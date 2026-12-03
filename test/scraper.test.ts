import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClock, startOf, wallClockToUtc } from '../src/scraper.js';

test('calendar clock labels become 24-hour time', () => {
  assert.deepEqual(parseClock('8:30a'), { hour: 8, minute: 30 });
  assert.deepEqual(parseClock('6:30p'), { hour: 18, minute: 30 });
  assert.deepEqual(parseClock('2p'), { hour: 14, minute: 0 });
  assert.deepEqual(parseClock('12a'), { hour: 0, minute: 0 });
  assert.deepEqual(parseClock('12p'), { hour: 12, minute: 0 });
  assert.equal(parseClock('All day'), null);
});

test('Sydney wall-clock times cross the UTC day correctly', () => {
  // AEDT is UTC+11, so 8:30 am local is 21:30 the previous day in UTC.
  assert.equal(wallClockToUtc(2026, 11, 5, 8, 30, 'Australia/Sydney'), '2026-12-04T21:30:00.000Z');
  assert.equal(wallClockToUtc(2026, 11, 5, 18, 30, 'Australia/Sydney'), '2026-12-05T07:30:00.000Z');
});

test('an event date with a clock time is timed, without one is all-day', () => {
  assert.deepEqual(startOf('2026-12-05', '8:30a'), {
    startTime: '2026-12-04T21:30:00.000Z',
    dateOnly: false,
  });
  assert.deepEqual(startOf('2026-12-05', ''), {
    startTime: '2026-12-04T13:00:00.000Z',
    dateOnly: true,
  });
});
