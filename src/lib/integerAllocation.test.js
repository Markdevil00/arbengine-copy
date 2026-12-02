import test from 'node:test';
import assert from 'node:assert/strict';
import { apportionInteger } from './integerAllocation.js';

test('integer batch allocation conserves total exactly with uneven route weights', () => {
  const shares = apportionInteger(101n, [2n, 3n, 7n]);
  assert.deepEqual(shares, [16n, 25n, 60n]);
  assert.equal(shares.reduce((sum, share) => sum + share, 0n), 101n);
});

test('integer batch allocation is deterministic and handles zero weights', () => {
  assert.deepEqual(apportionInteger(10n, [0n, 0n, 0n]), [3n, 3n, 4n]);
  assert.deepEqual(apportionInteger(0n, [1n, 9n]), [0n, 0n]);
});

test('integer batch allocation rejects invalid totals and weights', () => {
  assert.throws(() => apportionInteger(-1n, [1n]), /non-negative/);
  assert.throws(() => apportionInteger(1n, [-1n]), /non-negative/);
});
