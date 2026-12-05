import test from 'node:test';
import assert from 'node:assert/strict';
import { niceTicks } from '../../js/views/charts.js';

const hours = (ticks) => ticks.map((m) => m / 60);

test('niceTicks: 3–5 runda steg från 0 som når minst det största värdet', () => {
  assert.deepEqual(hours(niceTicks(14 * 60, 60)), [0, 5, 10, 15]);
  assert.deepEqual(hours(niceTicks(15 * 60, 60)), [0, 5, 10, 15]);
  assert.deepEqual(hours(niceTicks(4 * 60, 60)), [0, 1, 2, 3, 4]);
  assert.deepEqual(hours(niceTicks(4.1 * 60, 60)), [0, 2, 4, 6]);
  assert.deepEqual(hours(niceTicks(33 * 60, 60)), [0, 10, 20, 30, 40]);
  assert.deepEqual(hours(niceTicks(170 * 60, 60)), [0, 50, 100, 150, 200]);
  assert.deepEqual(hours(niceTicks(15, 60)), [0, 0.25, 0.5]);
  for (let minutes = 1; minutes <= 300 * 60; minutes += 7) {
    const ticks = niceTicks(minutes, 60);
    assert.ok(ticks.length >= 3 && ticks.length <= 5, `${minutes}: ${ticks}`);
    assert.equal(ticks[0], 0);
    assert.ok(ticks.at(-1) >= minutes, `${minutes}: ${ticks}`);
  }
});

test('niceTicks: utan värden blir skalan 0, 1 och 2 hela steg', () => {
  assert.deepEqual(niceTicks(0, 60), [0, 60, 120]);
});

test('niceTicks: med negativt minsta värde ingår nollan, och skalan spänner över båda hållen', () => {
  assert.deepEqual(niceTicks(1000, 1, -300), [-500, 0, 500, 1000]);
  assert.deepEqual(niceTicks(0, 100, -80000), [-80000, -60000, -40000, -20000, 0]);
  assert.deepEqual(niceTicks(0, 60, -15), [-30, -15, 0]);
  assert.deepEqual(niceTicks(15, 60, -15), [-15, 0, 15]);
  for (let min = -1; min >= -5000; min -= 13) {
    for (const max of [0, 7, 450, 4999]) {
      const ticks = niceTicks(max, 1, min);
      assert.ok(ticks.length >= 3 && ticks.length <= 5, `${min}..${max}: ${ticks}`);
      assert.ok(ticks.includes(0), `${min}..${max}: ${ticks}`);
      assert.ok(ticks[0] <= min && ticks.at(-1) >= max, `${min}..${max}: ${ticks}`);
    }
  }
  // Utan negativa värden blir det samma som förut.
  assert.deepEqual(niceTicks(14 * 60, 60, 0), niceTicks(14 * 60, 60));
});
