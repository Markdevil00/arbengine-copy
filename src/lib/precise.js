// Exact fixed-point money math. Every USD figure the engine settles or records is a
// BigInt count of 1e-12 USD units, so a sub-cent loop is never rounded away and two
// computations of the same trade always produce the same number.
export const USD_DECIMALS = 12;
export const USD_SCALE = 10n ** 12n;

const DECIMAL = /^-?\d*(?:\.\d*)?$/;

// Parse a number or decimal string without ever going through float multiplication.
export function usdUnits(value) {
  if (value == null || value === '') return 0n;
  if (typeof value === 'bigint') return value;
  const raw = String(value).trim();
  if (!raw || raw === '.' || raw === '-' || !DECIMAL.test(raw)) return 0n;
  const negative = raw.startsWith('-');
  const body = negative ? raw.slice(1) : raw;
  const [whole = '0', fraction = ''] = body.split('.');
  const frac = (fraction + '0'.repeat(USD_DECIMALS)).slice(0, USD_DECIMALS);
  const units = BigInt(whole || '0') * USD_SCALE + BigInt(frac || '0');
  return negative ? -units : units;
}

export const toUnits = usdUnits;
export const unitsToNumber = (units) => Number(units) / 1e12;

// Fixed-decimal rendering straight from the BigInt, no float rounding.
export function formatUsd(units, dp = 6) {
  const n = BigInt(units ?? 0);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const whole = abs / USD_SCALE;
  const frac = (abs % USD_SCALE).toString().padStart(USD_DECIMALS, '0').slice(0, Math.max(0, Math.min(USD_DECIMALS, dp)));
  const body = dp > 0 ? `${whole}.${frac}` : `${whole}`;
  return negative ? `-${body}` : body;
}

export function formatUsdSigned(units, dp = 6) {
  const n = BigInt(units ?? 0);
  return `${n > 0n ? '+' : ''}${formatUsd(n, dp)}`;
}

export const mulDiv = (a, b, d) => (d === 0n ? 0n : (BigInt(a) * BigInt(b)) / BigInt(d));
export const mulDivUp = (a, b, d) => (d === 0n ? 0n : (BigInt(a) * BigInt(b) + BigInt(d) - 1n) / BigInt(d));

export function bpsOf(units, bps) {
  return (BigInt(units) * BigInt(Math.trunc(Number(bps) || 0))) / 10000n;
}

// USD value of a token amount: base units × USD-per-whole-token / 10^decimals.
export function baseToUsd(baseUnits, decimals, priceUnits) {
  const d = BigInt(decimals);
  return (BigInt(baseUnits) * BigInt(priceUnits || 0)) / 10n ** d;
}

// Token base units worth a given USD amount at that price. Floors, so size is never overstated.
export function usdToBase(amountUnits, decimals, priceUnits) {
  const p = BigInt(priceUnits || 0);
  if (p <= 0n) return 0n;
  return (BigInt(amountUnits) * 10n ** BigInt(decimals)) / p;
}

// USD price of one whole token from a quote: usdIn × 10^decimals / outBase.
export function priceFromQuote(usdInUnits, outBase, outDecimals) {
  const out = BigInt(outBase || 0);
  if (out <= 0n) return 0n;
  return (BigInt(usdInUnits) * 10n ** BigInt(outDecimals)) / out;
}

// Signed difference in basis points, rounded toward zero.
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