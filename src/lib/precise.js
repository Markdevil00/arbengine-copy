// Exact fixed-point money math. Settled USD values use 1e-12 USD units.
export const USD_DECIMALS = 12;
export const USD_SCALE = 10n ** 12n;

const DECIMAL = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

// Parse decimal or scientific notation without passing through floating-point
// multiplication. This matters for small Number values whose String() uses e-notation.
export function usdUnits(value) {
  if (value == null || value === '') return 0n;
  if (typeof value === 'bigint') return value;
  const raw = String(value).trim();
  const match = DECIMAL.exec(raw);
  if (!match || (!match[2] && !match[3])) return 0n;
  const exponent = Number(match[4] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) return 0n;

  const negative = match[1] === '-';
  const digits = `${match[2] || ''}${match[3] || ''}`;
  const decimalPosition = (match[2] || '').length + exponent;
  const whole = decimalPosition <= 0
    ? '0'
    : decimalPosition >= digits.length
      ? digits + '0'.repeat(decimalPosition - digits.length)
      : digits.slice(0, decimalPosition);
  const fraction = decimalPosition <= 0
    ? '0'.repeat(-decimalPosition) + digits
    : digits.slice(decimalPosition);
  const fractionalUnits = (fraction + '0'.repeat(USD_DECIMALS)).slice(0, USD_DECIMALS);
  const units = BigInt(whole || '0') * USD_SCALE + BigInt(fractionalUnits || '0');
  return negative ? -units : units;
}

export const toUnits = usdUnits;
export const unitsToNumber = (units) => Number(units) / 1e12;

export function formatUsd(units, dp = 6) {
  const n = BigInt(units ?? 0);
  const places = Math.max(0, Math.min(USD_DECIMALS, Math.trunc(Number(dp) || 0)));
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const whole = abs / USD_SCALE;
  const frac = (abs % USD_SCALE).toString().padStart(USD_DECIMALS, '0').slice(0, places);
  const body = places > 0 ? `${whole}.${frac}` : `${whole}`;
  return negative ? `-${body}` : body;
}

export function formatUsdSigned(units, dp = 6) {
  const n = BigInt(units ?? 0);
  return `${n > 0n ? '+' : ''}${formatUsd(n, dp)}`;
}

export const mulDiv = (a, b, d) => (BigInt(d) === 0n ? 0n : (BigInt(a) * BigInt(b)) / BigInt(d));
export const mulDivUp = (a, b, d) => (BigInt(d) === 0n ? 0n : (BigInt(a) * BigInt(b) + BigInt(d) - 1n) / BigInt(d));

export function bpsOf(units, bps) {
  return (BigInt(units) * BigInt(Math.trunc(Number(bps) || 0))) / 10000n;
}

function decimalScale(decimals) {
  const d = Number(decimals);
  if (!Number.isInteger(d) || d < 0 || d > 255) throw new RangeError('Token decimals must be an integer from 0 to 255.');
  return 10n ** BigInt(d);
}

// USD value of a token amount: base units × USD-per-whole-token / 10^decimals.
export function baseToUsd(baseUnits, decimals, priceUnits) {
  return (BigInt(baseUnits) * BigInt(priceUnits || 0)) / decimalScale(decimals);
}

// Token base units worth a USD amount at that price. Floors so size is never overstated.
export function usdToBase(amountUnits, decimals, priceUnits) {
  const p = BigInt(priceUnits || 0);
  if (p <= 0n) return 0n;
  return (BigInt(amountUnits) * decimalScale(decimals)) / p;
}

export function priceFromQuote(usdInUnits, outBase, outDecimals) {
  const out = BigInt(outBase || 0);
  if (out <= 0n) return 0n;
  return (BigInt(usdInUnits) * decimalScale(outDecimals)) / out;
}

// Stable log ratio for arbitrarily large integer token amounts. Converts only the
// leading 16 digits to Number; the exponent remains exact enough for ranking/logs.
function logBigInt(value) {
  const n = BigInt(value);
  if (n <= 0n) return NaN;
  const text = n.toString();
  const significant = text.slice(0, 16);
  return Math.log(Number(significant)) + (text.length - significant.length) * Math.LN10;
}

// Keep tiny relative differences when large uint amounts are nearly equal. Subtracting
// two separately rounded logarithms erased spreads smaller than Number's epsilon.
export function logBigIntRatio(numerator, denominator) {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  if (n <= 0n || d <= 0n) return NaN;
  if (n === d) return 0;

  const difference = n > d ? n - d : d - n;
  if (difference * 2n < d) {
    const relative = Math.exp(logBigInt(difference) - logBigInt(d));
    return n > d ? Math.log1p(relative) : Math.log1p(-relative);
  }
  return logBigInt(n) - logBigInt(d);
}

export function bpsBetween(part, whole) {
  const w = BigInt(whole || 0);
  if (w === 0n) return 0;
  return Number((BigInt(part) * 10000n) / w);
}

export function positiveUnits(value) {
  const n = typeof value === 'bigint' ? value : usdUnits(value);
  return n > 0n ? n : 0n;
}

export const sumUnits = (list) => list.reduce((s, v) => s + BigInt(v || 0), 0n);
export function exactNet({ grossUnits, flashFeeUnits }) {
  return BigInt(grossUnits || 0) - BigInt(flashFeeUnits || 0);
}
