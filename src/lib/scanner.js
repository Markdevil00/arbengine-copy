// Per-chain zero-capital cycle scan:
// live gas → on-chain prices → near-marginal quotes on every pool ($10 probe) → best directed
// edge per token pair → enumerate simple cycles (2..maxHops) starting at flash-loanable tokens.
// AMM output is concave in trade size, so a loop whose marginal circulation (Σ log-rate) sits
// below the flash-fee break-even cannot profit at ANY size. Those loops are reported as
// near-misses (spread + gap in bps) and never simulated; only loops above break-even get the
// exact chained size sweep (micro sizes first, then refine around the optimum).
import { buildEdges, bestEdges, enumerateCycles, circulation } from './graph';
import { probePrices, usdToBaseUnits } from './pricing';
import { quoteMany, edgeKey } from './quotes';
import { getGasContext } from './gas';
import { getFlashTerms, maxBorrowable } from './flashLoan';
import { simulateBatch, priceResult, classify, isSponsored } from './simulate';
import { CHAINS } from './chainConfig';
import { shouldSkipRoute, observe } from './pathPruning';
import { getRouteHints, routeHintKey, warmStartSizes, learnRoute } from './optimizer';
import { getMergedTokens } from './tokenProvisioning';

// Price probes are the most expensive part of a cycle (two quote sweeps over every
// edge). Prices only change per block, so a faster scan interval re-probes the same
// state. Cache per chain keyed by block + edge count and reuse it.
const priceCache = new Map();

const PROBE_USD = 10;
const GRID_USD = [1, 2.5, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
const NEAR_MISS_PER_CHAIN = 5;

const loopKey = (route) => route.map(edgeKey).sort().join('|');
const between = (lo, hi, n) => Array.from({ length: n }, (_, i) => lo * Math.pow(hi / lo, (i + 1) / (n + 1)));
const tokenPathOf = (route) => [route[0].tokenIn.symbol, ...route.map(e => e.tokenOut.symbol)];
const dexPathOf = (route) => route.map(e => `${e.dexName}${e.stable ? '(stable)' : ''}`).join(' → ');
const toBps = (circ) => (Math.exp(circ) - 1) * 10000;
// A→B→A through the same pool pays its fee twice and can never profit.
const samePoolRoundTrip = (r) => r.length === 2 && r[0].dexId === r[1].dexId && r[0].fee === r[1].fee && !!r[0].stable === !!r[1].stable;

async function sweep(rpcUrl, plans, ctxFor) {
  const jobs = [];
  plans.forEach((p, pi) => p.sizes.forEach((sizeUsd, si) => jobs.push({
    pi, si, route: p.route, amountIn: usdToBaseUnits(sizeUsd, p.price, p.start.decimals),
  })));
  const raws = await simulateBatch(rpcUrl, jobs);
  const results = plans.map(() => []);
  raws.forEach((raw, j) => {
    const r = priceResult(raw, ctxFor(plans[jobs[j].pi]));
    if (r) results[jobs[j].pi].push({ ...r, si: jobs[j].si });
  });
  return results;
}

const bestOf = (list) => list.reduce((a, b) => (b.netUsd > a.netUsd ? b : a));

export async function scanChain(chain, config, log) {
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls[chain];
  if (!rpcUrl) return { chain, connected: false, reason: 'no rpc url' };
  const t0 = Date.now();
  try {
    const gasCtx = await getGasContext(rpcUrl, chain);
    const extraTokens = getMergedTokens(chain, config).filter(t => !CHAINS[chain].tokens[t.symbol]);
    const allEdges = buildEdges(chain, config.dexes_enabled, config.token_whitelist, config.token_blacklist, extraTokens);
    // Reuse only inside the same block AND for a bounded age: a node that reports
    // block 0, or a chain whose head has not advanced, would otherwise serve
    // arbitrarily stale USD conversions into every size calculation.
    const cachedPrices = priceCache.get(chain);
    const pricesFresh = cachedPrices
      && cachedPrices.block === gasCtx.blockNumber
      && cachedPrices.edges === allEdges.length
      && Date.now() - cachedPrices.at < 15000;
    const prices = pricesFresh ? cachedPrices.prices : await probePrices(rpcUrl, chain, allEdges);
    priceCache.set(chain, { block: gasCtx.blockNumber, edges: allEdges.length, prices, at: Date.now() });
    const priceOf = (t) => prices[t.address.toLowerCase()];
    const nativeUsd = prices[cc.wrappedNative.toLowerCase()]?.usd || 0;
    const edges = allEdges.filter(e => priceOf(e.tokenIn) && priceOf(e.tokenOut));
    const startTokens = Object.values(cc.tokens).filter(priceOf);

    const [quotes, flashTerms] = await Promise.all([
      quoteMany(rpcUrl, edges, e => usdToBaseUnits(PROBE_USD, priceOf(e.tokenIn), e.tokenIn.decimals)),
      getFlashTerms(rpcUrl, chain, startTokens.map(t => t.address)),
    ]);
    const best = bestEdges(edges, quotes);
    const hints = getRouteHints(chain);
    const scored = enumerateCycles(best, startTokens.map(t => t.address), config.max_hops, 4000)
      .filter(r => !samePoolRoundTrip(r) && !shouldSkipRoute(r, chain))
      .map(route => {
        for (const e of route) e.__quote = quotes[edgeKey(e)];
        const hint = hints[routeHintKey(chain, route)];
        return { route, circ: circulation(route), hint: hint || null };
      })
      .filter(x => Number.isFinite(x.circ))
      .sort((a, b) => {
        // Promoted routes jump to the front; demoted routes sink to the back.
        const pa = a.hint?.priority || 0, pb = b.hint?.priority || 0;
        if (pa !== pb) return pb - pa;
        return b.circ - a.circ;
      });

    const feeBps = Number(flashTerms[config.flash_loan_provider]?.feeBps ?? 0);
    const breakEven = Math.log(1 + feeBps / 10000);
    const nearMisses = scored.slice(0, NEAR_MISS_PER_CHAIN).map(x => ({
      chain, hops: x.route.length, tokenPath: tokenPathOf(x.route), dexPath: dexPathOf(x.route),
      spreadBps: toBps(x.circ), gapBps: feeBps - toBps(x.circ), block: gasCtx.blockNumber,
    }));

    // Only loops above break-even are worth simulating — sorted by priority + spread, capped by budget.
    const seen = new Set();
    const plans = [];
    for (const { route, circ, hint } of scored) {
      // Promoted routes sort ahead of the spread ranking. A promoted loop that has
      // drifted below break-even must not terminate the walk — it would starve every
      // profitable route queued behind it and the cycle would simulate nothing.
      if (plans.length >= config.sim_candidates_per_chain) break;
      if (circ <= breakEven) continue;
      const start = route[0].tokenIn;
      const price = priceOf(start);
      const borrowUsd = (Number(maxBorrowable(flashTerms, start.address)) / 10 ** start.decimals) * price.usd;
      const k = loopKey(route);
      if (borrowUsd < GRID_USD[0] || seen.has(k)) continue;
      seen.add(k);
      const capUsd = Math.min(config.max_trade_size_usd, borrowUsd * 0.95);
      // Warm-start: if we know this route's optimal size, sweep a narrow window around it
      // instead of the full $1→$1M grid. Falls back to full grid for unknown routes.
      const warm = warmStartSizes(hint?.optimalSizeUsd, capUsd);
      const sizes = warm || [...GRID_USD.filter(s => s < capUsd), capUsd];
      plans.push({ route, start, price, circ, sizes, hintKey: routeHintKey(chain, route), warm: !!warm });
    }

    const sponsored = isSponsored(chain, config);
    const ctxFor = (p) => ({ start: p.start, startUsd: p.price.usd, nativeUsd, flashTerms, gasCtx, config, sponsored });
    const candidates = [];
    if (plans.length) {
      const pass1 = await sweep(rpcUrl, plans, ctxFor);
      const refine = plans.map((p, i) => {
        if (!pass1[i].length) return { ...p, sizes: [] };
        const si = bestOf(pass1[i]).si;
        const lo = p.sizes[si - 1] ?? p.sizes[si] / 2;
        const hi = p.sizes[si + 1] ?? p.sizes[si];
        return { ...p, sizes: hi > lo ? between(lo, hi, 4) : [] };
      });
      const pass2 = await sweep(rpcUrl, refine, ctxFor);
      plans.forEach((p, i) => {
        const all = [...pass1[i], ...pass2[i]];
        if (!all.length) return;
        const b = bestOf(all);
        candidates.push({
          ...b,
          id: `${chain}:${p.route.map(e => `${e.tokenIn.symbol}>${e.dexId}${e.fee || ''}${e.stable ? 's' : ''}`).join('|')}`,
          chain, route: p.route, startToken: p.start, startUsd: p.price.usd, nativeUsd,
          tokenPath: tokenPathOf(p.route), dexPath: dexPathOf(p.route), hops: p.route.length,
          status: classify(b.netUsd, b.grossUsd, b.gasUsd, config),
          circulation: p.circ, spreadPct: toBps(p.circ) / 100,
          block: gasCtx.blockNumber, sizesTested: all.length, warmStarted: p.warm,
        });
        // Feed realized net + optimal size back to the optimizer.
        learnRoute(chain, p.hintKey, b.netUsd, b.sizeUsd);
      });
      candidates.sort((a, b) => b.netUsd - a.netUsd);
      for (const c of candidates) observe(c);
    }

    const symPrices = {};
    for (const v of Object.values(prices)) symPrices[v.token.symbol] = v.usd;
    const top = nearMisses[0];
    const realizedProfitUsd = candidates.reduce((s, c) => s + Math.max(0, c.netUsd), 0);
    const warmCount = candidates.filter(c => c.warmStarted).length;
    log('scan', `${chain}: block ${gasCtx.blockNumber}, ${Object.keys(quotes).length} live pools, ${scored.length} loops, ${plans.length} above break-even${warmCount ? ` (${warmCount} warm-started)` : ''}${top ? `, tightest ${top.spreadBps.toFixed(1)} bps` : ''}${sponsored ? ' (gas sponsored)' : ''}`);
    return {
      chain, connected: true, block: gasCtx.blockNumber, gasCtx, livePools: Object.keys(quotes).length,
      cycles: scored.length, candidates, nearMisses, bestSpreadBps: top?.spreadBps ?? null,
      realizedProfitUsd, prices: symPrices, nativeUsd, durationMs: Date.now() - t0,
      edges: edges.filter(e => quotes[edgeKey(e)]), quotes,
    };
  } catch (err) {
    log('error', `${chain}: ${err.message}`);
    console.error('[scanner]', chain, err && err.stack || err);
    return { chain, connected: false, reason: err.message, durationMs: Date.now() - t0 };
  }
}