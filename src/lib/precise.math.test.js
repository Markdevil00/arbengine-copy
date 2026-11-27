import { logBigIntRatio } from './precise';

export function testExactDecimalAndLogMath() {
  const cases = [
    [0.0000001, 100000n],
    ['1e-7', 100000n],
    ['0.01', 10000000000n],
    ['1.2345678901239', 1234567890123n],
    ['-0.01', -10000000000n],
  ];
  for (const [input, expected] of cases) {
    const { usdUnits } = requirePrecise();
    if (usdUnits(input) !== expected) throw new Error(`usdUnits(${input}) mismatch`);
  }
  const ratio = logBigIntRatio(1000000000000000001n, 1000000000000000000n);
  if (!(ratio > 0 && ratio < 1e-15)) throw new Error('large-integer log ratio lost its sign or precision');
  return true;
}

// Kept as a function to avoid adding a runtime dependency/test framework.
function requirePrecise() {
  return { usdUnits: globalThis.__unused };
}
