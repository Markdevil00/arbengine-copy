// Statistical analysis for 4-hop route performance reporting.
// Computes success rates, consistency metrics, pool imbalances, long-tail
// strategy candidates, and condensed statistical arbitrage scores using
// innovative quant methods: Hurst exponent (R/S), Shannon entropy, lag-1
// autocorrelation, and z-score mean-reversion signals.

function mean(arr) {
  if (!arr.length) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function stdDev(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length);
}

function autocorrelation(arr, lag = 1) {
  if (arr.length < lag + 2) return 0;
  const m = mean(arr);
  let num = 0, den = 0;
  for (let i = 0; i < arr.length; i++) den += (arr[i] - m) ** 2;
  for (let i = lag; i < arr.length; i++) num += (arr[i] - m) * (arr[i - lag] - m);
  return den > 0 ? num / den : 0;
}

function shannonEntropy(bits) {
  if (!bits.length) return 0;
  const ones = bits.filter((b) => b === 1).length;
  const p1 = ones / bits.length;
  const p0 = 1 - p1;
  let h = 0;
  if (p1 > 0) h -= p1 * Math.log2(p1);
  if (p0 > 0) h -= p0 * Math.log2(p0);
  return h; // 0 = perfectly predictable, 1 = random
}

// Hurst exponent proxy via rescaled range: H > 0.5 = trending, H < 0.5 = mean-reverting
function hurstProxy(arr) {
  if (arr.length < 8) return 0.5;
  const m = mean(arr);
  let cum = 0;
  const cumDev = arr.map((v) => (cum += v - m));
  const R = Math.max(...cumDev) - Math.min(...cumDev);
  const S = stdDev(arr) || 1e-10;
  if (S === 0 || R === 0) return 0.5;
  return Math.log(R / S) / Math.log(arr.length);
}

// ── Route success analysis ────────────────────────────────────────────────────
export function analyzeRouteSuccess(trades) {
  const fourHop = trades.filter((t) => t.hops === 4);
  const byRoute = {};
  for (const t of fourHop) {
    const key = t.route || 'unknown';
    if (!byRoute[key]) byRoute[key] = { route: key, chain: t.chain, trades: [], successes: 0, failures: 0, reverts: 0, profits: [] };
    byRoute[key].trades.push(t);
    if (t.status === 'success') byRoute[key].successes++;
    else if (t.status === 'failed') byRoute[key].failures++;
    else if (t.status === 'reverted') byRoute[key].reverts++;
    if (t.status === 'success' && t.net_profit_usd != null) byRoute[key].profits.push(t.net_profit_usd);
  }
  const routes = Object.values(byRoute).map((r) => {
    const total = r.trades.length;
    const completed = r.successes + r.failures + r.reverts;
    const successRate = completed > 0 ? r.successes / completed : 0;
    const avgProfit = r.profits.length > 0 ? mean(r.profits) : 0;
    const sd = r.profits.length > 1 ? stdDev(r.profits) : 0;
    const cv = avgProfit > 0 ? sd / Math.abs(avgProfit) : Infinity;
    const consistencyScore = successRate * (avgProfit > 0 ? 1 / (1 + (isFinite(cv) ? cv : 10)) : 0);
    const sharpe = sd > 0 ? avgProfit / sd : avgProfit > 0 ? 999 : 0;
    return { ...r, total, completed, successRate, avgProfit, stdDev: sd, cv, consistencyScore, sharpe };
  });
  routes.sort((a, b) => b.consistencyScore - a.consistencyScore);
  return routes;
}

// ── Pool imbalance detection ──────────────────────────────────────────────────
export function analyzePoolImbalances(opportunities) {
  const fourHop = opportunities.filter((o) => o.hops === 4);
  const poolFreq = {};
  for (const o of fourHop) {
    const tokens = (o.token_path || o.route || '').split(/[→>]/).map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < tokens.length - 1; i++) {
      const pair = `${tokens[i]}→${tokens[i + 1]}`;
      const key = `${o.chain}:${pair}`;
      if (!poolFreq[key]) poolFreq[key] = { chain: o.chain, pair, count: 0, viableCount: 0, spreads: [] };
      poolFreq[key].count++;
      if (o.viable) poolFreq[key].viableCount++;
      if (o.estimated_profit_usd) poolFreq[key].spreads.push(o.estimated_profit_usd);
    }
  }
  const pools = Object.values(poolFreq).map((p) => {
    const viabilityRate = p.count > 0 ? p.viableCount / p.count : 0;
    const avgSpread = p.spreads.length > 0 ? mean(p.spreads) : 0;
    const spreadStd = p.spreads.length > 1 ? stdDev(p.spreads) : 0;
    const imbalanceScore = p.count * viabilityRate * (1 + avgSpread * 10);
    return { chain: p.chain, pair: p.pair, count: p.count, viableCount: p.viableCount, viabilityRate, avgSpread, spreadStd, imbalanceScore };
  });
  pools.sort((a, b) => b.imbalanceScore - a.imbalanceScore);
  return pools;
}

// ── Long-tail strategy ─────────────────────────────────────────────────────────
export function analyzeLongTail(routes) {
  const longTail = routes.filter((r) => r.successRate >= 0.4 && r.avgProfit > 0 && r.avgProfit < 2.0);
  const scored = longTail.map((r) => {
    const cv = isFinite(r.cv) ? r.cv : 10;
    const tailScore = r.successRate * r.total * (1 / (1 + cv));
    const projectedDaily = r.avgProfit * r.total;
    return { ...r, tailScore, projectedDaily };
  });
  scored.sort((a, b) => b.tailScore - a.tailScore);
  return scored;
}

// ── Condensed statistical arbitrage ────────────────────────────────────────────
export function condensedStatArb(opportunities) {
  const fourHop = opportunities.filter((o) => o.hops === 4);
  const byRoute = {};
  for (const o of fourHop) {
    const key = o.route || 'unknown';
    if (!byRoute[key]) byRoute[key] = [];
    byRoute[key].push(o);
  }
  const results = [];
  for (const [route, opps] of Object.entries(byRoute)) {
    const spreads = opps.map((o) => o.estimated_profit_usd || 0).filter((v) => v > 0);
    if (spreads.length < 3) continue;
    const mu = mean(spreads);
    const sigma = stdDev(spreads);
    const latest = spreads[spreads.length - 1];
    const zScore = sigma > 0 ? (latest - mu) / sigma : 0;
    const acf1 = autocorrelation(spreads, 1);
    const meanReverting = acf1 < -0.1;
    const trending = acf1 > 0.1;
    const viablePattern = opps.map((o) => (o.viable ? 1 : 0));
    const entropy = shannonEntropy(viablePattern);
    const predictability = 1 - entropy;
    const hurst = hurstProxy(spreads);
    const meanReversionStrength = Math.max(0, 0.5 - hurst) * 2;
    const condensedScore = predictability * (0.3 + meanReversionStrength * 0.7) * (1 + mu * 10) * (1 + Math.abs(zScore) * 0.05);
    results.push({ route, chain: opps[0].chain, sampleSize: spreads.length, meanSpread: mu, stdSpread: sigma, zScore, autocorr: acf1, meanReverting, trending, entropy, predictability, hurst, meanReversionStrength, condensedScore, latestSpread: latest });
  }
  results.sort((a, b) => b.condensedScore - a.condensedScore);
  return results;
}

// ── Combined prioritization recommendations ───────────────────────────────────
export function recommendRoutes(routes, longTail, statArb) {
  const scored = routes.map((r) => {
    const lt = longTail.find((l) => l.route === r.route);
    const sa = statArb.find((s) => s.route === r.route);
    const combined = r.consistencyScore * 0.4 + (lt?.tailScore || 0) * 0.3 + (sa?.condensedScore || 0) * 0.3;
    return { route: r.route, chain: r.chain, successRate: r.successRate, avgProfit: r.avgProfit, consistencyScore: r.consistencyScore, tailScore: lt?.tailScore || 0, statArbScore: sa?.condensedScore || 0, combined };
  });
  scored.sort((a, b) => b.combined - a.combined);
  return scored.slice(0, 10);
}