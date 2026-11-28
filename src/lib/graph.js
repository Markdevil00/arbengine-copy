import { CHAINS } from './chainConfig';
import { logBigIntRatio } from './precise';

export function buildEdges(chain, enabledDexes, tokenWhitelist, tokenBlacklist, extraTokens = []) {
  const cc = CHAINS[chain];
  if (!cc) return [];
  const allTokens = [...Object.values(cc.tokens), ...extraTokens];
  const tokens = allTokens.filter(t => {
    if (tokenBlacklist.includes(t.symbol)) return false;
    // Explicit priority custom inputs remain in the scan even when a symbol whitelist is
    // configured. A blacklist is still authoritative and can intentionally disable one.
    if (!t.priority && tokenWhitelist.length > 0 && !tokenWhitelist.includes(t.symbol)) return false;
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

// Round-robin cycle cap across starting tokens prevents a dense built-in-token region from
// consuming the entire enumeration allowance before a custom priority token is considered.
export function enumerateCycles(best, startAddrs, maxHops, maxCycles = 4000) {
  const starts = [...new Set(startAddrs.map(s => s.toLowerCase()))];
  const out = [];
  const adj = {};
  const priority = new Set();
  for (const k of Object.keys(best)) {
    const edge = best[k].edge;
    const from = edge.tokenIn.address.toLowerCase();
    const to = edge.tokenOut.address.toLowerCase();
    if (edge.tokenIn.priority) priority.add(from);
    if (edge.tokenOut.priority) priority.add(to);
    (adj[from] = adj[from] || []).push([to, k]);
  }
  // Include all priority inputs in the start inventory, even if they are not built-in tokens.
  // A bounded quota per start gives each token a chance in every scan rather than letting a
  // high-degree asset starve the remainder of the inventory.
  const orderedStarts = [...priority, ...starts.filter(s => !priority.has(s))];
  if (!orderedStarts.length) return out;
  const quota = Math.max(1, Math.floor(maxCycles / orderedStarts.length));

  for (const start of orderedStarts) {
    const path = [];
    const seen = new Set([start]);
    let found = 0;
    function dfs(cur) {
      if (found >= quota) return;
      if (path.length >= 1 && best[`${cur}-${start}`]) {
        out.push([...path, best[`${cur}-${start}`].edge]);
        found++;
        if (found >= quota) return;
      }
      if (path.length + 1 >= maxHops) return;
      for (const [to, k] of adj[cur] || []) {
        if (to === start || seen.has(to)) continue;
        seen.add(to);
        path.push(best[k].edge);
        dfs(to);
        path.pop();
        seen.delete(to);
        if (found >= quota) break;
      }
    }
    dfs(start);
    if (out.length >= maxCycles) break;
  }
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
