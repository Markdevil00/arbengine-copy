import { quoteBatch } from './quotes';
import { CHAINS } from './chainConfig';
import { USD_SCALE, unitsToNumber, unitsFromQuote } from './precise';

const PROBE_USD = 100;
const CACHE_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 24;
const cache = new Map();

const lowerMedian = (values) => {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};

const priceUnitsOf = (price) => {
  if (price == null) return null;
  if (typeof price === 'bigint') return price;
  if (typeof price === 'object' && price.priceUnits != null) return BigInt(price.priceUnits);
  return null;
};

const priceUnitUsdOf = (price) => {
  if (price == null) return null;
  if (typeof price === 'object' && price.priceUnitUsd != null) return Number(price.priceUnitUsd);
  const units = priceUnitsOf(price);
  return units != null ? unitsToNumber(units, USD_SCALE) : null;
};

export function usdToBase(usd, decimals) {
  const num = Number(usd);
  if (!Number.isFinite(num) || num <= 0) return 0n;
  const scale = 10 ** Number(decimals);
  return BigInt(Math.max(1, Math.round(num * scale)));
}

function safeBigInt(value) {
  try {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
    if (typeof value === 'string' && value.trim() !== '') return BigInt(value.trim());
    return null;
  } catch {
    return null;
  }
}

export function collect(prices, edges, quotes, initial) {
  const byToken = { ...initial };
  if (!Array.isArray(edges) || !Array.isArray(quotes)) return byToken;

  edges.forEach((edge, index) => {
    const quote = quotes[index];
    if (!quote) return;
    const rawOut = quote.amountOut ?? quote.out ?? quote;
    const out = safeBigInt(rawOut);
    if (out == null || out <= 0n) return;
    const price = priceUnitsOf(prices[edge.tokenIn?.toLowerCase?.() ?? '']);
    if (price == null || price <= 0n) return;
    const unitUsd = unitsFromQuote ? unitsFromQuote(out, price) : unitsToNumber(out, price);
    if (!Number.isFinite(unitUsd) || unitUsd <= 0) return;
    const tokenOut = edge.tokenOut?.toLowerCase?.();
    if (!tokenOut) return;
    if (!Array.isArray(byToken[tokenOut])) byToken[tokenOut] = [];
    byToken[tokenOut].push(unitUsd);
  });

  const result = { ...initial };
  for (const [address, entries] of Object.entries(byToken)) {
    if (Array.isArray(entries) && entries.length > 0) {
      result[address] = lowerMedian(entries);
    }
  }
  return result;
}

function signatureOf(edges) {
  if (!Array.isArray(edges)) return '';
  return edges
    .map((edge) =>
      [
        edge.tokenIn?.toLowerCase?.() ?? '',
        edge.tokenOut?.toLowerCase?.() ?? '',
        edge.dexId ?? edge.fee ?? '',
        edge.router?.toLowerCase?.() ?? '',
      ].join(':')
    )
    .sort()
    .join('|');
}

function remember(key, prices) {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { prices, ts: Date.now() });
}

export async function fetchPriceUsd(rpcUrl, chain, edges, { blockTag = 'latest', cacheTtlMs = 0 } = {}) {
  const sig = signatureOf(edges);
  const key = `${chain}:${sig}:${blockTag}`;
  const ttl = cacheTtlMs > 0 ? cacheTtlMs : CACHE_TTL_MS;
  const cached = cache.get(key);
  if (cached && ttl > 0 && Date.now() - cached.ts < ttl) {
    return cached.prices;
  }

  const cc = CHAINS[chain] ?? {};
  const anchorAddress = cc.anchorAddress ?? cc.tokens?.USDC ?? cc.tokens?.USDT;
  if (!anchorAddress || !Array.isArray(edges) || edges.length === 0) return {};

  const anchorKey = anchorAddress.toLowerCase();
  const prices = { [anchorKey]: 1 };
  const probeUnits = { [anchorKey]: usdToBase(PROBE_USD, cc.anchorDecimals ?? 6) };

  const anchorEdges = edges.filter((e) => e.tokenIn?.toLowerCase?.() === anchorKey);
  const anchorAmount = usdToBase(PROBE_USD, cc.anchorDecimals ?? 6);
  const anchorQuotes = anchorEdges.length
    ? await quoteBatch(rpcUrl, anchorEdges, anchorAmount, { blockTag })
    : [];

  Object.assign(prices, collect(prices, anchorEdges, anchorQuotes, prices));

  const wrappedAddress = cc.wrappedNative?.toLowerCase?.();
  const wrappedPrice = wrappedAddress ? priceUnitUsdOf(prices[wrappedAddress]) : null;
  if (wrappedAddress && wrappedPrice && wrappedPrice > 0) {
    const wrappedAmount = usdToBase(PROBE_USD, cc.wrappedDecimals ?? 18);
    const wrappedEdges = edges.filter((e) => e.tokenIn?.toLowerCase?.() === wrappedAddress);
    if (wrappedEdges.length > 0 && wrappedAmount > 0n) {
      const wrappedQuotes = await quoteBatch(rpcUrl, wrappedEdges, wrappedAmount, { blockTag });
      Object.assign(prices, collect(prices, wrappedEdges, wrappedQuotes, prices));
    }
  }

  void probeUnits;
  remember(key, prices);
  return prices;
}
