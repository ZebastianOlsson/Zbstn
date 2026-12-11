import test from 'node:test';
import assert from 'node:assert/strict';
import { MINUTES_PER_WORKDAY, easterSunday, daysOff, workdays } from '../../js/core/workdays.js';

test('påskdagen', () => {
  assert.equal(easterSunday(2025), '2025-04-20');
  assert.equal(easterSunday(2026), '2026-04-05');
  assert.equal(easterSunday(2027), '2027-03-28');
});

test('lediga dagar 2026', () => {
  assert.deepEqual([...daysOff(2026)].sort(), [
    '2026-01-01', '2026-01-06', '2026-04-03', '2026-04-05', '2026-04-06', '2026-05-01',
    '2026-05-14', '2026-06-06', '2026-06-19', '2026-06-20', '2026-10-31', '2026-12-24',
    '2026-12-25', '2026-12-26', '2026-12-31',
  ]);
});

test('lediga dagar 2027', () => {
  const off = daysOff(2027);
  for (const d of ['2027-03-26', '2027-05-06', '2027-06-25', '2027-06-26', '2027-11-06']) {
    assert.ok(off.has(d), d);
  }
});

for (const [from, to, expected] of [
  ['2026-12-21', '2026-12-31', 6],
  ['2026-12-12', '2026-12-31', 11],
  ['2026-01-01', '2026-12-31', 251],
  ['2027-01-01', '2027-12-31', 253],
  ['2026-12-31', '2027-01-08', 4],
  ['2026-11-10', '2026-12-11', 24],
  ['2026-12-12', '2026-12-12', 0],
  ['2026-12-31', '2026-12-01', 0],
]) {
  test(`workdays ${from} – ${to}`, () => assert.equal(workdays(from, to), expected));
}

test('minuter per arbetsdag', () => assert.equal(MINUTES_PER_WORKDAY, 480));
