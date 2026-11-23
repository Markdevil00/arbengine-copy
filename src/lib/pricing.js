// USDC-anchored on-chain price oracle. Probes $100 of the stable anchor → every
// token through every live pool (then wrapped-native → remaining tokens) and takes
// the lower-median across pools, so one dead or skewed pool can't distort a price.
// Prices are carried as exact BigInt USD-per-whole-token units (1e-12 USD), and the
// float `usd` field is only a display derivative.
import { quoteBatch } from './quotes';
import { CHAINS } from './chainConfig';
import { USD_SCALE, usdUnits, priceFromQuote, usdToBase, unitsToNumber } from './precise';

const PROBE_USD = 100;

const lowerMedian = (arr) => {
  const s = [...arr].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s[Math.floor((s.length - 1) / 2)];
};

const priceUnitsOf = (price) => {
  if (price == null) return 0n;
  if (typeof price === 'bigint') return price;
  if (typeof price === 'object' && price.priceUnits != null) return BigInt(price.priceUnits);
  if (typeof price === 'object') return usdUnits(price.usd);
  return usdUnits(price);
};

export function usdToBaseUnits(usd, price, decimals) {
  const units = usdUnits(usd);
  return usdToBase(units, decimals, priceUnitsOf(price));
}

function collect(prices, edges, quotes, inUsdUnits) {
  const byToken = {};
  edges.forEach((e, i) => {
    const out = BigInt(quotes[i]?.amountOut || 0);
    if (out <= 0n) return;
    const priceUnits = priceFromQuote(inUsdUnits, out, e.tokenOut.decimals);
    if (priceUnits <= 0n) return;
    const a = e.tokenOut.address.toLowerCase();
    (byToken[a] = byToken[a] || { token: e.tokenOut, list: [] }).list.push(priceUnits);
  });
  for (const [a, v] of Object.entries(byToken)) {
    const priceUnits = lowerMedian(v.list);
    prices[a] = { usd: unitsToNumber(priceUnits), priceUnits, token: v.token, sources: v.list.length };
  }
}

export async function probePrices(rpcUrl, chain, edges) {
  const cc = CHAINS[chain];
  const anchor = cc.tokens.USDC || cc.tokens['USDC.e'] || cc.tokens.USDT;
  if (!anchor) return {};
  const A = anchor.address.toLowerCase();
  const prices = { [A]: { usd: 1, priceUnits: USD_SCALE, token: anchor, sources: 1 } };
  const probeUnits = usdUnits(PROBE_USD);

  // Round 1: anchor → every other token.
  const anchorAmt = usdToBase(probeUnits, anchor.decimals, USD_SCALE);
  const r1 = edges.filter(e => e.tokenIn.address.toLowerCase() === A && e.tokenOut.address.toLowerCase() !== A);
  const q1 = await quoteBatch(rpcUrl, r1.map(edge => ({ edge, amountIn: anchorAmt })));
  collect(prices, r1, q1, probeUnits);

  // Round 2: wrapped native → tokens still unpriced.
  const W = cc.wrappedNative.toLowerCase();
  const wp = prices[W];
  if (wp) {
    const wAmt = usdToBase(probeUnits, wp.token.decimals, wp.priceUnits);
    const r2 = edges.filter(e => e.tokenIn.address.toLowerCase() === W && !prices[e.tokenOut.address.toLowerCase()]);
    if (r2.length && wAmt > 0n) {
      const q2 = await quoteBatch(rpcUrl, r2.map(edge => ({ edge, amountIn: wAmt })));
      collect(prices, r2, q2, probeUnits);
    }
  }
  return prices;
}