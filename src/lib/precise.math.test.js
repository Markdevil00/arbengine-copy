import test from 'node:test';
import assert from 'node:assert/strict';
import { baseToUsd, logBigIntRatio, usdUnits } from './precise.js';


test('USD decimal parsing remains exact for exponents and truncates beyond 12 places', () => {
  const cases = [
    [0.0000001, 100000n],
    ['1e-7', 100000n],
    ['0.01', 10000000000n],
    ['1.2345678901239', 1234567890123n],
    ['-0.01', -10000000000n],
  ];
  for (const [input, expected] of cases) assert.equal(usdUnits(input), expected, `usdUnits(${input})`);
  assert.equal(usdUnits('not money'), 0n);
  assert.equal(usdUnits('1e1001'), 0n);
});

test('log ratio preserves a one-unit spread across large integer quotes', () => {
  const ratio = logBigIntRatio(1000000000000000001n, 1000000000000000000n);
  assert.ok(ratio > 0 && ratio < 1e-15, `expected a positive tiny ratio, got ${ratio}`);
  assert.ok(Math.abs(ratio - 1e-18) < 1e-30, `expected about 1e-18, got ${ratio}`);
  assert.equal(logBigIntRatio(100n, 100n), 0);
  assert.ok(logBigIntRatio(99n, 100n) < 0);
});

test('settled net converts principal, fee and final balance together', () => {
  const decimals = 1;
  const priceUnits = 600000000005n;
  const finalBalance = 12n;
  const principal = 10n;
  const flashFee = 1n;
  const settled = baseToUsd(finalBalance - principal - flashFee, decimals, priceUnits);
  const separatelyRounded = baseToUsd(finalBalance - principal, decimals, priceUnits)
    - baseToUsd(flashFee, decimals, priceUnits);
  assert.equal(settled, 60000000000n);
  assert.equal(separatelyRounded, 60000000001n);
  assert.notEqual(settled, separatelyRounded, 'separate rounding must not overstate settled net');
});
