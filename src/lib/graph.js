import { CHAINS } from './chainConfig';

// Build every directed pool edge for a chain across the enabled DEXes and their
// fee tiers / stable-volatile variants. Each edge carries the metadata the quoter
// and the executor contract need (router, quoter, factory, fee, stable, kind).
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
          for (const stable of stables) {
            edges.push({
              dexId, dexName: dex.name, tokenKind: dex.kind,
              router: dex.router, quoter: dex.quoter, factory: dex.factory,
              tokenIn: tokens[i], tokenOut: tokens[j], fee, stable,
            });
          }
        }
      }
    }
  }
  return edges;
}

// Best directed rate (amountOut/amountIn) per (tokenIn, tokenOut) across all quoted pools.
export function bestEdges(edges, quotes) {
  const best = {};
  for (const e of edges) {
    const key = `${e.tokenIn.address.toLowerCase()}-${e.tokenOut.address.toLowerCase()}`;
    const q = quotes[`${e.tokenIn.address.toLowerCase()}-${e.tokenOut.address.toLowerCase()}-${e.dexId}-${e.fee}-${e.stable ? 1 : 0}`];
    if (!q || q.amountOut === '0') continue;
    const rate = Number(q.amountOut) / Number(q.amountIn);
    if (rate <= 0 || !Number.isFinite(rate)) continue;
    if (!best[key] || rate > best[key].rate) {
      best[key] = { rate, edge: e, quote: q };
    }
  }
  return best;
}

// Enumerate simple cycles over the best-edge graph (2..maxHops). Each cycle is a
// list of edges; rotations starting at different tokens are distinct trades.
// maxCycles bounds the DFS: a dense graph with 4 hops can enumerate millions of
// loops, and only the highest-circulation ones are ever simulated. Stopping early
// keeps a cycle inside the scan interval instead of starving the next block.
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
    if (path.length >= 1 && best[`${cur}-${start}`]) {
      const close = best[`${cur}-${start}`];
      out.push([...path, close.edge]);
    }
    if (path.length + 1 >= maxHops) return;
    for (const [to, k] of adj[cur] || []) {
      if (out.length >= maxCycles) break;
      if (to === start) continue;
      if (seen.has(to)) continue;
      seen.add(to);
      path.push(best[k].edge);
      dfs(to, start);
      path.pop();
      seen.delete(to);
    }
  }
  for (const s of starts) {
    seen.clear();
    dfs(s, s);
  }
  return out;
}

// Sum of log-rates around a cycle. Positive ⇒ the loop returns more than it started with (before flash fee + gas).
export function circulation(route) {
  let sum = 0;
  for (const e of route) {
    const q = e.__quote;
    if (!q) return NaN;
    sum += Math.log(Number(q.amountOut) / Number(q.amountIn));
  }
  return sum;
}