import test from 'node:test';
import assert from 'node:assert/strict';
import { divRound } from '../../js/core/math.js';

test('divRound avrundar bort från noll vid exakt halva', () => {
  assert.equal(divRound(1, 2), 1); assert.equal(divRound(-1, 2), -1);
  assert.equal(divRound(3, 2), 2); assert.equal(divRound(-3, 2), -2);
  assert.equal(divRound(100_000, 60), 1667); assert.equal(divRound(250, 100), 3);
  assert.equal(divRound(0, 7), 0); assert.equal(divRound(7, 7), 1);
  assert.equal(divRound(-249, 100), -2);
});

test('divRound kräver säkra heltal och d > 0', () => {
  assert.throws(() => divRound(0.5, 2), RangeError);
  assert.throws(() => divRound(1, 0.5), RangeError);
  assert.throws(() => divRound(NaN, 2), RangeError);
  assert.throws(() => divRound(Number.MAX_SAFE_INTEGER + 1, 2), RangeError);
  assert.throws(() => divRound(1, 0), RangeError);
  assert.throws(() => divRound(1, -2), RangeError);
});
