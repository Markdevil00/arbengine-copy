// On-chain quote encoding/decoding for every DEX kind the engine and the executor
// contract support. Quotes are batched through Multicall3 (failures allowed per call).
import { selector, addrWord, word } from './abi';
import { multicall } from './rpcProvider';

const Q3 = selector('quoteExactInputSingle((address,address,uint256,uint24,uint160))');
const GAO = selector('getAmountsOut(uint256,address[])');
const GAO_S4 = selector('getAmountsOut(uint256,(address,address,bool,address)[])');
const ZERO_Q = { amountOut: '0', gas: 0 };

export function edgeKey(e) {
  return `${e.tokenIn.address.toLowerCase()}-${e.tokenOut.address.toLowerCase()}-${e.dexId}-${e.fee}-${e.stable ? 1 : 0}`;
}

export function encodeQuote(edge, amountIn) {
  const t = edge.tokenKind;
  if (t === 'v3' || t === 'v3_deadline') {
    return { target: edge.quoter, data: '0x' + Q3 + addrWord(edge.tokenIn.address) + addrWord(edge.tokenOut.address) + word(amountIn) + word(edge.fee) + word(0) };
  }
  if (t === 'v2' || t === 'camelot') {
    return { target: edge.router, data: '0x' + GAO + word(amountIn) + word(0x40) + word(2) + addrWord(edge.tokenIn.address) + addrWord(edge.tokenOut.address) };
  }
  if (t === 'solidly4') {
    return {
      target: edge.router,
      data: '0x' + GAO_S4 + word(amountIn) + word(0x40) + word(1) +
        addrWord(edge.tokenIn.address) + addrWord(edge.tokenOut.address) + word(edge.stable ? 1 : 0) + addrWord(edge.factory),
    };
  }
  throw new Error('Unknown tokenKind ' + t);
}

export function decodeQuote(edge, hex) {
  const s = (hex || '0x').replace(/^0x/, '');
  const t = edge.tokenKind;
  if (t === 'v3' || t === 'v3_deadline') {
    // QuoterV2 returns (amountOut, sqrtPriceX96After, ticksCrossed, gasEstimate).
    if (s.length < 64) return ZERO_Q;
    const gas = s.length >= 256 ? Number(BigInt('0x' + s.slice(192, 256))) : 0;
    return { amountOut: BigInt('0x' + s.slice(0, 64)).toString(), gas };
  }
  // getAmountsOut returns uint256[]: [offset][length][amounts...] — output is the last element.
  if (s.length < 256) return ZERO_Q;
  const len = parseInt(s.slice(64, 128), 16);
  if (!len || s.length < 128 + len * 64) return ZERO_Q;
  return { amountOut: BigInt('0x' + s.slice(128 + (len - 1) * 64, 128 + len * 64)).toString(), gas: 0 };
}

// Quote many { edge, amountIn } items in batched multicalls; results align with items.
// Pass blockTag (hex block number) to quote against historical state.
export async function quoteBatch(rpcUrl, items, blockTag = 'latest') {
  if (items.length === 0) return [];
  const live = items.map((it, i) => (BigInt(it.amountIn) > 0n ? i : -1)).filter(i => i >= 0);
  const res = await multicall(rpcUrl, live.map(i => encodeQuote(items[i].edge, items[i].amountIn)), 60, 6, blockTag);
  const out = items.map(it => ({ amountIn: it.amountIn.toString(), ...ZERO_Q }));
  live.forEach((i, k) => {
    const r = res[k];
    if (r && r.success) out[i] = { amountIn: items[i].amountIn.toString(), ...decodeQuote(items[i].edge, r.data) };
  });
  return out;
}

// Keyed variant used by discovery: one amount per edge, returns { edgeKey: quote } for live pools.
export async function quoteMany(rpcUrl, edges, amountFor, blockTag = 'latest') {
  const qs = await quoteBatch(rpcUrl, edges.map(e => ({ edge: e, amountIn: BigInt(amountFor(e)) })), blockTag);
  const quotes = {};
  qs.forEach((q, i) => { if (q.amountOut !== '0') quotes[edgeKey(edges[i])] = q; });
  return quotes;
}
