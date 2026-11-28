// Exact, block-aware USDC-anchored prices. USD-per-token values remain BigInt units
// (1e-12 USD); floating-point values are display-only.
import { quoteBatch } from './quotes.js';
import { CHAINS } from './chainConfig.js';
import { USD_SCALE, usdUnits, priceFromQuote, usdToBase, unitsToNumber } from './precise.js';

const PROBE_USD = 100;
const CACHE_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 24;
const cache = new Map();

const lowerMedian = (values) => {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};

const priceUnitsOf = (price) => {
  if (price == null) return 0n;
  if (typeof price === 'bigint') return price;
  if (typeof price === 'object' && price.priceUnits != null) return BigInt(price.priceUnits);
  if (typeof price === 'object') return usdUnits(price.usd);
  return usdUnits(price);
};

export function usdToBaseUnits(usd, price, decimals) {
  return usdToBase(usdUnits(usd), decimals, priceUnitsOf(price));
}

function collect(prices, edges, quotes, inUsdUnits) {
  const byToken = {};
  edges.forEach((edge, index) => {
    const out = BigInt(quotes[index]?.amountOut || 0);
    if (out <= 0n) return;
    const priceUnits = priceFromQuote(inUsdUnits, out, edge.tokenOut.decimals);
    if (priceUnits <= 0n) return;
    const address = edge.tokenOut.address.toLowerCase();
    (byToken[address] ||= { token: edge.tokenOut, values: [] }).values.push(priceUnits);
  });
  for (const [address, entry] of Object.entries(byToken)) {
    const priceUnits = lowerMedian(entry.values);
    prices[address] = { usd: unitsToNumber(priceUnits), priceUnits, token: entry.token, sources: entry.values.length };
  }
}

// Include every quote-routing and unit attribute in the identity. Prices from a different
// RPC, block, token precision, or pool/router definition must never be reused.
export const priceCacheKey = (rpcUrl, chain, blockTag, signature) => `${chain}:${rpcUrl}:${blockTag}:${signature}`;

const signatureOf = (edges) => edges
  .map(edge => [
    edge.tokenIn.address.toLowerCase(), edge.tokenIn.decimals,
    edge.tokenOut.address.toLowerCase(), edge.tokenOut.decimals,
    edge.dexId, edge.fee, edge.stable ? 1 : 0,
    edge.router?.toLowerCase() || '', edge.quoter?.toLowerCase() || '', edge.factory?.toLowerCase() || '',
  ].join(':'))
  .sort()
  .join('|');

function remember(key, prices) {
  if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(key)) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { prices, at: Date.now() });
}

// Pinned block prices are deterministic and can be safely reused. `latest` is deliberately
// uncached by default: a fast scan loop must not carry a price estimate across blocks/RPCs.
// A positive TTL can still be supplied explicitly for an application-specific tradeoff.
export async function probePrices(rpcUrl, chain, edges, { blockTag = 'latest', cacheTtlMs } = {}) {
  const signature = signatureOf(edges);
  const key = priceCacheKey(rpcUrl, chain, blockTag, signature);
  const requestedTtl = cacheTtlMs == null ? (blockTag === 'latest' ? 0 : CACHE_TTL_MS) : Number(cacheTtlMs);
  const ttl = Number.isFinite(requestedTtl) ? Math.max(0, requestedTtl) : 0;
  const cached = cache.get(key);
  if (ttl > 0 && cached && Date.now() - cached.at < ttl) return cached.prices;

  const cc = CHAINS[chain];
  const anchor = cc?.tokens.USDC || cc?.tokens['USDC.e'] || cc?.tokens.USDT;
  if (!anchor) return {};
  const anchorAddress = anchor.address.toLowerCase();
  const prices = { [anchorAddress]: { usd: 1, priceUnits: USD_SCALE, token: anchor, sources: 1 } };
  const probeUnits = usdUnits(PROBE_USD);

  const anchorEdges = edges.filter(edge => edge.tokenIn.address.toLowerCase() === anchorAddress && edge.tokenOut.address.toLowerCase() !== anchorAddress);
  const anchorAmount = usdToBase(probeUnits, anchor.decimals, USD_SCALE);
  const anchorQuotes = await quoteBatch(rpcUrl, anchorEdges.map(edge => ({ edge, amountIn: anchorAmount })), blockTag);
  collect(prices, anchorEdges, anchorQuotes, probeUnits);

  const wrappedAddress = cc.wrappedNative.toLowerCase();
  const wrappedPrice = prices[wrappedAddress];
  if (wrappedPrice) {
    const amount = usdToBase(probeUnits, wrappedPrice.token.decimals, wrappedPrice.priceUnits);
    const wrappedEdges = edges.filter(edge => edge.tokenIn.address.toLowerCase() === wrappedAddress && !prices[edge.tokenOut.address.toLowerCase()]);
    if (wrappedEdges.length && amount > 0n) {
      const wrappedQuotes = await quoteBatch(rpcUrl, wrappedEdges.map(edge => ({ edge, amountIn: amount })), blockTag);
      collect(prices, wrappedEdges, wrappedQuotes, probeUnits);
    }
  }

  if (ttl > 0) remember(key, prices);
  return prices;
}

export function clearPriceCache(chain) {
  if (!chain) cache.clear();
  else for (const key of cache.keys()) if (key.startsWith(`${chain}:`)) cache.delete(key);
}
