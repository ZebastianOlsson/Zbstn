import test from 'node:test';
import assert from 'node:assert/strict';
import { weekKey, weekMonday, weekSunday, weekLabel, compareWeek } from '../../js/core/weeks.js';

for (const [iso, year, week] of [
  ['2026-12-03', 2026, 49], ['2026-12-28', 2026, 53], ['2026-12-31', 2026, 53],
  ['2027-01-01', 2026, 53], ['2027-01-03', 2026, 53], ['2027-01-04', 2027, 1],
]) {
  test(`weekKey ${iso}`, () => assert.deepEqual(weekKey(iso), { year, week }));
}

test('vecka över årsskifte', () => assert.deepEqual(weekKey('2027-01-03'), { year: 2026, week: 53 }));

test('måndag, söndag och etikett', () => {
  const key = { year: 2026, week: 53 };
  assert.equal(weekMonday(key), '2026-12-28');
  assert.equal(weekSunday(key), '2027-01-03');
  assert.equal(weekLabel(key), 'V. 53');
  assert.equal(weekLabel({ year: 2026, week: 49 }), 'V. 49');
});

test('veckonyckel och måndag hänger ihop', () => {
  for (const iso of ['2025-12-29', '2024-12-30', '2026-01-01', '2020-02-29']) {
    const key = weekKey(iso);
    assert.ok(weekMonday(key) <= iso && iso <= weekSunday(key), iso);
  }
});

test('compareWeek jämför år före vecka', () => {
  assert.ok(compareWeek({ year: 2026, week: 53 }, { year: 2027, week: 1 }) < 0);
  assert.ok(compareWeek({ year: 2027, week: 2 }, { year: 2027, week: 1 }) > 0);
  assert.equal(compareWeek({ year: 2027, week: 1 }, { year: 2027, week: 1 }), 0);
});
