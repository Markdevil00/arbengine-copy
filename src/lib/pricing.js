// USDC-anchored on-chain price oracle. Probes $100 of the stable anchor → every
// token through every live pool (then wrapped-native → remaining tokens) and takes
// the lower-median across pools, so one dead or skewed pool can't distort a price.
import { quoteBatch } from './quotes';
import { CHAINS } from './chainConfig';

const PROBE_USD = 100;

const lowerMedian = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

export function usdToBaseUnits(usd, price, decimals) {
  if (!price || !(price.usd > 0)) return 0n;
  const units = Number(usd) / price.usd;
  const micro = BigInt(Math.floor(units * 1e6));
  return (micro * 10n ** BigInt(decimals)) / 1000000n;
}

function collect(prices, edges, quotes, inUsd) {
  const byToken = {};
  edges.forEach((e, i) => {
    const out = Number(quotes[i].amountOut) / 10 ** e.tokenOut.decimals;
    if (!(out > 0)) return;
    const p = inUsd / out;
    if (!Number.isFinite(p) || p <= 0) return;
    const a = e.tokenOut.address.toLowerCase();
    (byToken[a] = byToken[a] || { token: e.tokenOut, list: [] }).list.push(p);
  });
  for (const [a, v] of Object.entries(byToken)) {
    prices[a] = { usd: lowerMedian(v.list), token: v.token, sources: v.list.length };
  }
}

export async function probePrices(rpcUrl, chain, edges) {
  const cc = CHAINS[chain];
  const anchor = cc.tokens.USDC || cc.tokens['USDC.e'] || cc.tokens.USDT;
  if (!anchor) return {};
  const A = anchor.address.toLowerCase();
  const prices = { [A]: { usd: 1, token: anchor, sources: 1 } };

  // Round 1: anchor → every other token.
  const anchorAmt = BigInt(PROBE_USD) * 10n ** BigInt(anchor.decimals);
  const r1 = edges.filter(e => e.tokenIn.address.toLowerCase() === A && e.tokenOut.address.toLowerCase() !== A);
  const q1 = await quoteBatch(rpcUrl, r1.map(edge => ({ edge, amountIn: anchorAmt })));
  collect(prices, r1, q1, PROBE_USD);

  // Round 2: wrapped native → tokens still unpriced.
  const W = cc.wrappedNative.toLowerCase();
  const wp = prices[W];
  if (wp) {
    const wAmt = usdToBaseUnits(PROBE_USD, wp, wp.token.decimals);
    const r2 = edges.filter(e => e.tokenIn.address.toLowerCase() === W && !prices[e.tokenOut.address.toLowerCase()]);
    if (r2.length && wAmt > 0n) {
      const q2 = await quoteBatch(rpcUrl, r2.map(edge => ({ edge, amountIn: wAmt })));
      collect(prices, r2, q2, PROBE_USD);
    }
  }
  return prices;
}