import { CHAINS } from './chainConfig';
import { logBigIntRatio } from './precise';

export function buildEdges(chain, enabledDexes, tokenWhitelist, tokenBlacklist, extraTokens = []) {
  const cc = CHAINS[chain];
  if (!cc) return [];
  const allTokens = [...Object.values(cc.tokens), ...extraTokens];
  const tokens = allTokens.filter(t => {
    if (tokenBlacklist.includes(t.symbol)) return false;
    if (tokenWhitelist.length > 0 && !tokenWhitelist.includes(t.symbol)) return false;
    return true;
  });
  const edges = [];
  for (const [dexId, dex] of Object.entries(cc.dexes)) {
    if (!enabledDexes.includes(dexId)) continue;
    const feeTiers = dex.feeTiers || [0];
    const stables = dex.kind === 'solidly4' ? [false, true] : [false];
    for (let i = 0; i < tokens.length; i++) {
      for (let j = 0; j < tokens.length; j++) {
        if (i === j) continue;
        for (const fee of feeTiers) {
          for (const stable of stables) edges.push({
            dexId, dexName: dex.name, tokenKind: dex.kind,
            router: dex.router, quoter: dex.quoter, factory: dex.factory,
            tokenIn: tokens[i], tokenOut: tokens[j], fee, stable,
          });
        }
      }
    }
  }
  return edges;
}

// Compare quote rates by cross multiplication; never coerce uint256 quote amounts to Number.
export function bestEdges(edges, quotes) {
  const best = {};
  for (const e of edges) {
    const key = `${e.tokenIn.address.toLowerCase()}-${e.tokenOut.address.toLowerCase()}`;
    const quoteKey = `${e.tokenIn.address.toLowerCase()}-${e.tokenOut.address.toLowerCase()}-${e.dexId}-${e.fee}-${e.stable ? 1 : 0}`;
    const q = quotes[quoteKey];
    if (!q || BigInt(q.amountOut || 0) <= 0n || BigInt(q.amountIn || 0) <= 0n) continue;
    const current = best[key];
    const better = !current || BigInt(q.amountOut) * BigInt(current.quote.amountIn) > BigInt(current.quote.amountOut) * BigInt(q.amountIn);
    if (better) best[key] = { rate: Number(q.amountOut) / Number(q.amountIn), edge: e, quote: q };
  }
  return best;
}

export function enumerateCycles(best, startAddrs, maxHops, maxCycles = 4000) {
  const starts = startAddrs.map(s => s.toLowerCase());
  const out = [];
  const path = [];
  const seen = new Set();
  const adj = {};
  for (const k of Object.keys(best)) {
    const [from, to] = k.split('-');
    (adj[from] = adj[from] || []).push([to, k]);
  }
  function dfs(cur, start) {
    if (out.length >= maxCycles) return;
    if (path.length >= 1 && best[`${cur}-${start}`]) out.push([...path, best[`${cur}-${start}`].edge]);
    if (path.length + 1 >= maxHops) return;
    for (const [to, k] of adj[cur] || []) {
      if (out.length >= maxCycles) break;
      if (to === start || seen.has(to)) continue;
      seen.add(to);
      path.push(best[k].edge);
      dfs(to, start);
      path.pop();
      seen.delete(to);
    }
  }
  for (const s of starts) { seen.clear(); dfs(s, s); }
  return out;
}

export function circulation(route) {
  let sum = 0;
  for (const e of route) {
    const q = e.__quote;
    if (!q) return NaN;
    const leg = logBigIntRatio(q.amountOut, q.amountIn);
    if (!Number.isFinite(leg)) return NaN;
    sum += leg;
  }
  return sum;
}
