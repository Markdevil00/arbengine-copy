// Per-chain zero-capital cycle scan:
// live gas → on-chain prices → near-marginal quotes on every pool ($10 probe) → best directed
// edge per token pair → enumerate simple cycles (2..maxHops) starting at flash-loanable tokens.
//
// Detection runs on the settlement plane: a loop above the flash-fee break-even is observed
// every poll, and only a divergence that survives several independent polls (new blocks,
// minimum wall-clock window, retained spread) is sized and made executable. The trade stays
// atomic; the confirmation window is what removes the losing same-block race on mobile RPC.
import { buildEdges, bestEdges, enumerateCycles, circulation } from './graph';
import { probePrices, usdToBaseUnits } from './pricing';
import { quoteMany, edgeKey } from './quotes';
import { getGasContext } from './gas';
import { getFlashTerms, maxBorrowable } from './flashLoan';
import { simulateBatch, priceResult, classify } from './simulate';
import { CHAINS } from './chainConfig';
import { shouldSkipRoute, observe } from './pathPruning';
import { probeDueRoutes, shouldSkipFailedRoute, cooldownStats } from './routeCooldown';
import { getRouteHints, routeHintKey, warmStartSizes, learnRoute } from './optimizer';
import { getMergedTokens } from './tokenProvisioning';
import { observeRoute, attachNet, planeRank, planeSummary, optionsFor, getPlaneState } from './settlementPlane';
import { dexesForChain, trimEdgesToBudget, adaptiveChainBudget, recordChainLatency, chainLatency } from './dexCatalog';
import { meanReversionPrior } from './meanReversion';
import { reversionInfluence, warmStartInfluence, planeInfluence } from './optimizerInfluence';
import { baseToUsd, unitsToNumber, formatUsd } from './precise';

// Price probes are the most expensive part of a cycle (two quote sweeps over every
// edge). Prices only change per block, so a faster scan interval re-probes the same
// state. Cache per chain keyed by block + edge count, with a hard age ceiling and a
// bounded number of chains so a stalled node cannot turn every cycle into a full sweep.
const priceCache = new Map();
const STALE_BLOCK_CACHE_MS = 15000;
const MAX_PRICE_CHAINS = 12;

const NEAR_MISS_PER_CHAIN = 5;

// Every budget below used to be a constant. Each one is now a user setting (Engine settings
// → Scan & sizing), clamped by sanitizeConfig to the range the engine can actually survive,
// so a saved override is honoured up to the physical limit and no further. The values here
// are the old constants, used when a field is absent.
const knobs = (config = {}) => {
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    probeUsd: Math.max(0.01, num(config.probe_size_usd, 10)),
    minTradeUsd: num(config.min_trade_size_usd, 0),
    gridPoints: Math.min(24, Math.max(4, Math.floor(num(config.size_grid_points, 14)))),
    verifyLimit: Math.min(400, Math.max(8, Math.floor(num(config.verify_limit, 96)))),
    maxPlans: Math.min(40, Math.max(1, Math.floor(num(config.max_plans_per_chain, 12)))),
    priceCacheMs: Math.min(600000, Math.max(0, Math.floor(num(config.price_cache_ms, 60000)))),
    deadPoolTtlMs: Math.min(3600000, Math.max(0, Math.floor(num(config.dead_pool_ttl_ms, 600000)))),
  };
};
// Loops verified by chaining the probe through every hop, and how far below zero the
// cheap per-hop estimate may sit before it is not worth verifying (≈30 bps of slack).
const VERIFY_TOLERANCE = -0.003;

// Pools that quoted nothing at the probe size are remembered, so later cycles do not pay
// for them again; one in six is re-quoted each cycle in case liquidity returned.
const deadPools = new Map();
const DEAD_POOL_REPROBE = 6;

const deadMap = (chain) => {
  if (!deadPools.has(chain)) deadPools.set(chain, new Map());
  return deadPools.get(chain);
};

function aliveEdges(chain, edges, ttlMs = 600000) {
  const dead = deadMap(chain);
  if (!dead.size) return edges;
  const now = Date.now();
  const live = [];
  let probe = 0;
  for (const e of edges) {
    const d = dead.get(edgeKey(e));
    if (!d || now - d.ts > ttlMs || probe++ % DEAD_POOL_REPROBE === 0) live.push(e);
  }
  return live;
}

function recordPools(chain, edges, quotes) {
  const dead = deadMap(chain);
  for (const e of edges) {
    const k = edgeKey(e);
    if (quotes[k]) dead.delete(k);
    else if (!dead.has(k)) dead.set(k, { ts: Date.now() });
  }
}

const loopKey = (route) => route.map(edgeKey).sort().join('|');
const between = (lo, hi, n) => Array.from({ length: n }, (_, i) => lo * Math.pow(hi / lo, (i + 1) / (n + 1)));
const tokenPathOf = (route) => [route[0].tokenIn.symbol, ...route.map(e => e.tokenOut.symbol)];
const dexPathOf = (route) => route.map(e => `${e.dexName}${e.stable ? '(stable)' : ''}`).join(' → ');
// Two decimals of a basis point: real DEX edges are routinely under 1 bps, and rounding
// them to a whole basis point turned them into zero (never armed, never traded).
const toBps = (circ) => Math.round((Math.exp(circ) - 1) * 1000000) / 100;
const samePoolRoundTrip = (r) => r.length === 2 && r[0].dexId === r[1].dexId && r[0].fee === r[1].fee && !!r[0].stable === !!r[1].stable;

// A geometric grid from the user's minimum notional to the real borrowable ceiling. There
// is no $1 floor and no app-imposed maximum: the sweep starts where the user says and
// follows liquidity to the top, and the refine pass finds the peak.
function sizeGrid(capUsd, minUsd = 0.01, points = 14) {
  if (!(capUsd > 0)) return [];
  const min = Math.max(0.01, Number(minUsd) || 0.01);
  if (capUsd <= min) return [Number(capUsd.toFixed(4))];
  const n = Math.max(4, Math.min(24, Math.floor(points) || 14));
  const dp = min < 0.1 ? 4 : 2;
  const ratio = Math.pow(capUsd / min, 1 / (n - 1));
  const sizes = Array.from({ length: n }, (_, i) => Number((min * Math.pow(ratio, i)).toFixed(dp)));
  const unique = [...new Set(sizes)].filter(s => s > 0 && s <= capUsd);
  if (unique[unique.length - 1] < capUsd) unique.push(Number(capUsd.toFixed(dp)));
  return unique;
}

function cachePrices(chain, block, edges, prices) {
  if (priceCache.size >= MAX_PRICE_CHAINS && !priceCache.has(chain)) {
    const oldest = [...priceCache.entries()].sort(([, a], [, b]) => a.at - b.at)[0];
    if (oldest) priceCache.delete(oldest[0]);
  }
  priceCache.set(chain, { block, edges, prices, at: Date.now() });
}

async function sweep(rpcUrl, plans, ctxFor) {
  const jobs = [];
  plans.forEach((p, pi) => p.sizes.forEach((sizeUsd, si) => jobs.push({
    pi, si, route: p.route, origin: p.origins?.[si],
    amountIn: usdToBaseUnits(sizeUsd, { priceUnits: p.priceUnits }, p.start.decimals),
  })));
  const raws = await simulateBatch(rpcUrl, jobs);
  const results = plans.map(() => []);
  raws.forEach((raw, j) => {
    const r = priceResult(raw, ctxFor(plans[jobs[j].pi]));
    // origin rides along so a warm-added size can be told apart from a cold grid point.
    if (r) results[jobs[j].pi].push({ ...r, si: jobs[j].si, origin: jobs[j].origin });
  });
  return results;
}

const bestOf = (list) => list.reduce((a, b) => (BigInt(b.netUsdUnits) > BigInt(a.netUsdUnits) ? b : a));

// Fixed start-token order + a cycle cap means the cap always fills from the same corner of
// the graph and the later start tokens are never enumerated. Rotating the order each scan
// makes coverage sweep the whole graph instead of one corner of it.
let startCursor = 0;
function rotateStarts(tokens) {
  if (tokens.length < 2) return tokens;
  const at = startCursor++ % tokens.length;
  return [...tokens.slice(at), ...tokens.slice(0, at)];
}

// Mean reversion is a regime signal, not a magnitude: it tilts near-ties and can never let
// a much smaller spread outrank a larger one (weight 0.8–1.3 → tilt 0.97–1.045).
const tilt = (x) => 0.85 + 0.15 * (x.reversion?.weight || 1);
const workOrder = (a, b) => {
  const pa = a.hint?.priority || 0, pb = b.hint?.priority || 0;
  if (pa !== pb) return pb - pa;
  return b.circ * tilt(b) - a.circ * tilt(a);
};

// The product of each hop's own $10 quote is only an estimate: every hop is probed at $10
// of ITS token, so a loop through an expensive intermediate is priced as if $10 flowed
// through every hop. The surviving loops are chained for real at the probe size, so the
// break-even gate and the settlement plane see the true spread rather than an estimate.
async function chainProbe(rpcUrl, items, priceOf, probeUsd = 10) {
  if (!items.length) return [];
  const jobs = items.map(x => {
    const start = x.route[0].tokenIn;
    return { route: x.route, amountIn: usdToBaseUnits(probeUsd, priceOf(start), start.decimals) };
  });
  const raws = await simulateBatch(rpcUrl, jobs);
  const out = [];
  items.forEach((x, i) => {
    const raw = raws[i];
    if (!raw || raw.amountIn <= 0n) return;
    const circ = Math.log(Number(raw.finalOut) / Number(raw.amountIn));
    if (Number.isFinite(circ)) out.push({ ...x, circ });
  });
  return out;
}

export async function scanChain(chain, config, log, options = {}) {
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls[chain];
  if (!rpcUrl) return { chain, connected: false, reason: 'no rpc url' };
  const usePlane = options.plane !== false;
  const lim = knobs(config);
  const t0 = Date.now();
  try {
    const gasCtx = await getGasContext(rpcUrl, chain);
    const extraTokens = getMergedTokens(chain, config).filter(t => !CHAINS[chain].tokens[t.symbol]);
    const dexList = dexesForChain(config, chain);
    const builtEdges = buildEdges(chain, dexList, config.token_whitelist, config.token_blacklist, extraTokens);
    // Scan-cost guard: one multicall quote per directed edge, so the least-ranked DEXes are
    // dropped until the chain fits both the user's ceiling and its measured sweep latency.
    const budget = trimEdgesToBudget(chain, dexList, builtEdges, adaptiveChainBudget(config, chain));
    const allEdges = budget.edges;
    const alive = aliveEdges(chain, allEdges, lim.deadPoolTtlMs);
    const deadSkipped = allEdges.length - alive.length;

    const cached = priceCache.get(chain);
    const age = cached ? Date.now() - cached.at : Infinity;
    const sameBlock = cached && cached.block === gasCtx.blockNumber && cached.block > 0;
    const fresh = cached
      && cached.edges === allEdges.length
      && ((sameBlock && age < lim.priceCacheMs) || (!sameBlock && age < STALE_BLOCK_CACHE_MS));
    const prices = fresh ? cached.prices : await probePrices(rpcUrl, chain, alive);
    if (!fresh) cachePrices(chain, gasCtx.blockNumber, allEdges.length, prices);

    // The price map is keyed by token address, and every caller may hold either a token
    // object or a bare address: normalise both, and never throw on a missing one.
    const priceOf = (t) => {
      const addr = typeof t === 'string' ? t : t?.address;
      return addr ? prices[String(addr).toLowerCase()] : undefined;
    };
    // Routes that failed on chain are only re-admitted by a gas-free ping that quotes the
    // whole loop again. The cooldown timer alone never puts one back in the scan.
    const ping = await probeDueRoutes({ chain, rpcUrl, priceOf });
    // cc.wrappedNative is an address string, not a token object.
    const nativePrice = priceOf(cc.wrappedNative) || { usd: 0, priceUnits: 0n };
    const nativeUsd = nativePrice.usd || 0;
    const nativePriceUnits = nativePrice.priceUnits || 0n;
    const edges = alive.filter(e => priceOf(e.tokenIn) && priceOf(e.tokenOut));
    const startTokens = Object.values(cc.tokens).filter(priceOf);

    const [quotes, flashTerms] = await Promise.all([
      quoteMany(rpcUrl, edges, e => usdToBaseUnits(lim.probeUsd, priceOf(e.tokenIn), e.tokenIn.decimals)),
      getFlashTerms(rpcUrl, chain, startTokens.map(t => t.address)),
    ]);
    recordPools(chain, edges, quotes);
    // The budget controller measures the discovery cost it actually controls (probes and
    // quotes), not the whole scan: sizing work grows with the opportunities found, so
    // charging it to the edge budget made every good cycle shrink the next one.
    recordChainLatency(chain, Date.now() - t0);
    const best = bestEdges(edges, quotes);
    const hints = getRouteHints(chain);
    const enumerated = enumerateCycles(best, rotateStarts(startTokens).map(t => t.address), config.max_hops, 4000)
      .filter(r => !samePoolRoundTrip(r) && !shouldSkipRoute(r, chain) && !shouldSkipFailedRoute(chain, r))
      .map(route => {
        for (const e of route) e.__quote = quotes[edgeKey(e)];
        const hint = hints[routeHintKey(chain, route)];
        // Modified mean reversion fitted on this loop's own plane history: a route whose
        // spread snaps back earns a higher weight, so a reduced sweep budget is spent where
        // the capture is most repeatable. The weight only tilts near-ties; it never gates profit.
        const reversion = meanReversionPrior(getPlaneState(chain, loopKey(route))?.obs || []);
        return { route, circ: circulation(route), hint: hint || null, reversion };
      })
      .filter(x => Number.isFinite(x.circ) && x.circ > VERIFY_TOLERANCE)
      .sort(workOrder);

    const scored = (await chainProbe(rpcUrl, enumerated.slice(0, lim.verifyLimit), priceOf, lim.probeUsd)).sort(workOrder);

    const feeBps = Number(flashTerms[config.flash_loan_provider]?.feeBps ?? 0);
    const breakEven = Math.log(1 + feeBps / 10000);
    const aboveBreakEven = scored.filter(x => x.circ > breakEven);
    const nearMisses = scored.slice(0, NEAR_MISS_PER_CHAIN).map(x => ({
      chain, hops: x.route.length, tokenPath: tokenPathOf(x.route), dexPath: dexPathOf(x.route),
      spreadBps: toBps(x.circ), gapBps: feeBps - toBps(x.circ), block: gasCtx.blockNumber,
      status: x.circ > breakEven ? 'above_break_even' : 'below_break_even',
    }));

    const plans = [];
    const warming = [];
    const seen = new Set();
    for (const { route, circ, hint, reversion } of aboveBreakEven) {
      const start = route[0].tokenIn;
      const price = priceOf(start);
      const priceUnits = price.priceUnits || 0n;
      const borrowUsd = unitsToNumber(baseToUsd(maxBorrowable(flashTerms, start.address), start.decimals, priceUnits));
      const k = loopKey(route);
      // The floor is the user's minimum notional, not a $1 assumption: a small pool whose
      // borrowable ceiling is a few cents is still scanned and sized.
      if (borrowUsd < lim.minTradeUsd || seen.has(k)) continue;
      seen.add(k);
      const spreadBps = toBps(circ);
      const hintKey = routeHintKey(chain, route);
      const state = usePlane
        ? observeRoute({ chain, key: k, block: gasCtx.blockNumber, spreadBps }, config)
        : { armed: true, status: 'armed', streak: 1, pollsRemaining: 0, score: 1, retentionBps: 10000, windowMs: 0 };
      if (!state.armed) {
        warming.push({
          chain, route, id: `${chain}:warming:${k}`, status: 'warming',
          tokenPath: tokenPathOf(route), dexPath: dexPathOf(route), hops: route.length,
          startToken: start, startUsd: price.usd, startPriceUnits: priceUnits.toString(),
          netUsd: 0, netUsdUnits: '0', netUsdExact: '0', grossUsd: 0, flashFeeUsd: 0, gasUsd: 0,
          sizeUsd: 0, circulation: circ, spreadBps, block: gasCtx.blockNumber,
          pollsRemaining: state.pollsRemaining, persistenceScore: state.score,
          retentionBps: state.retentionBps, windowMs: state.windowMs, planeStatus: state.status,
          reversionScore: reversion.weight, halfLifePolls: reversion.halfLifePolls,
          sizesTested: 0, warming: true,
        });
        continue;
      }
      if (plans.length >= lim.maxPlans) continue;
      // Liquidity is the physical ceiling; the user's own max_trade_size_usd can lower it,
      // never raise it, and 0 means no user cap at all.
      const liquidityCap = borrowUsd * 0.95;
      const userCap = Number(config.max_trade_size_usd) || 0;
      const capUsd = userCap > 0 ? Math.min(liquidityCap, userCap) : liquidityCap;
      const warm = warmStartSizes(hint?.optimalSizeUsd, capUsd);
      // The remembered optimum is a hint, never a cage: the full grid always runs, so a
      // stale large optimum cannot hide a smaller size that now nets more.
      const grid = sizeGrid(capUsd, lim.minTradeUsd, lim.gridPoints);
      const sizes = warm ? [...new Set([...grid, ...warm])].sort((a, b) => a - b) : grid;
      if (!sizes.length) continue;
      // A size the grid already quotes stays a grid point even when the warm window repeats
      // it, so a grid-beating warm size is only ever one the cold sweep could not have hit.
      const gridSet = new Set(grid);
      plans.push({
        route, start, price, priceUnits, circ, sizes, hintKey, warm: !!warm, plane: state, reversion,
        origins: sizes.map(sz => (gridSet.has(sz) ? 'grid' : 'warm')),
        hintOptimalUsd: hint?.optimalSizeUsd || 0, extraSizes: sizes.length - grid.length,
      });
    }

    const ctxFor = (p) => ({
      start: p.start, startUsd: p.price.usd, startPriceUnits: p.priceUnits,
      nativeUsd, nativePriceUnits, flashTerms, gasCtx, config, sponsored: true,
      chain, spreadBps: toBps(p.circ), latencyMs: chainLatency(chain),
    });
    const candidates = [];
    // Per-plan record of what the remembered optimum contributed, so the optimizer's
    // influence is measured from this scan rather than assumed.
    const influence = [];
    if (plans.length) {
      const pass1 = await sweep(rpcUrl, plans, ctxFor);
      const refine = plans.map((p, i) => {
        if (!pass1[i].length) return { ...p, sizes: [], origins: [] };
        const si = bestOf(pass1[i]).si;
        const lo = p.sizes[si - 1] ?? p.sizes[si] / 2;
        const hi = p.sizes[si + 1] ?? p.sizes[si];
        return { ...p, sizes: hi > lo ? between(lo, hi, 4) : [], origins: [] };
      });
      const pass2 = await sweep(rpcUrl, refine, ctxFor);
      plans.forEach((p, i) => {
        const all = [...pass1[i], ...pass2[i]];
        if (!all.length) return;
        const b = bestOf(all);
        // The cold sweep's own best, so a warm-added size is only credited with what the
        // plain grid could not have reached by itself.
        const cold = pass1[i].filter(r => r.origin === 'grid');
        const gb = cold.length ? bestOf(cold) : null;
        const gridSizes = p.sizes.filter((_, si) => p.origins[si] === 'grid');
        const nearest = gridSizes.length
          ? gridSizes.reduce((best, sz) => (Math.abs(sz - b.sizeUsd) < Math.abs(best - b.sizeUsd) ? sz : best), gridSizes[0])
          : b.sizeUsd;
        influence.push({
          warm: p.warm, extraSizes: p.extraSizes, hintOptimalUsd: p.hintOptimalUsd,
          bestSizeUsd: b.sizeUsd, bestNetUsd: b.netUsd, bestOrigin: b.origin,
          gridBestNetUsd: gb ? gb.netUsd : 0, gridBestSizeUsd: gb ? gb.sizeUsd : 0,
          peakOffsetPct: nearest > 0 ? Math.abs(b.sizeUsd - nearest) / nearest * 100 : 0,
        });
        const k = loopKey(p.route);
        if (usePlane) attachNet(chain, k, b.netUsdUnits, b.sizeUsd);
        const status = classify(b.netUsdUnits);
      const notionalUnits = BigInt(Math.max(1, Math.round((Number(b.sizeUsd) || 0) * 1e6)));
      const marginBps = Number((BigInt(b.netUsdUnits || 0) * 10000n) / notionalUnits);
        candidates.push({
        marginBps,
          ...b,
          reversionScore: p.reversion?.weight ?? 1,
          halfLifePolls: p.reversion?.halfLifePolls ?? null,
          id: `${chain}:${p.route.map(e => `${e.tokenIn.symbol}>${e.dexId}${e.fee || ''}${e.stable ? 's' : ''}`).join('|')}`,
          chain, route: p.route, startToken: p.start, startUsd: p.price.usd,
          startPriceUnits: p.priceUnits.toString(), nativeUsd,
          tokenPath: tokenPathOf(p.route), dexPath: dexPathOf(p.route), hops: p.route.length,
          status, circulation: p.circ, spreadPct: toBps(p.circ) / 100, spreadBps: toBps(p.circ),
          block: gasCtx.blockNumber, sizesTested: all.length, warmStarted: p.warm,
          planeStatus: 'armed', persistenceScore: p.plane?.score || 0,
          confirmationLagMs: p.plane?.confirmationLagMs ?? null,
          retentionBps: p.plane?.retentionBps || 0,
        });
        learnRoute(chain, p.hintKey, b.netUsd, b.sizeUsd);
      });
      candidates.sort((a, b) => {
        const pa = planeRank({ armed: a.planeStatus === 'armed', score: a.persistenceScore || 0 });
        const pb = planeRank({ armed: b.planeStatus === 'armed', score: b.persistenceScore || 0 });
        if (pa !== pb) return pb - pa;
        return Number(BigInt(b.netUsdUnits) - BigInt(a.netUsdUnits));
      });
      for (const c of candidates) observe(c);
    }

    // What the optimization layer changed in this scan: the verification order the mean
    // reversion tilt moved, the sizes the remembered optimum added, and the ranking the
    // settlement plane imposed. Measured, so its influence is a number.
    const optimization = {
      reversion: reversionInfluence(scored),
      warmStart: warmStartInfluence(influence),
      plane: planeInfluence(candidates),
    };

    const allCandidates = [...candidates, ...warming];
    const symPrices = {};
    for (const v of Object.values(prices)) symPrices[v.token.symbol] = v.usd;
    const top = nearMisses[0];
    const realizedUnits = candidates.reduce((s, c) => s + (BigInt(c.netUsdUnits) > 0n ? BigInt(c.netUsdUnits) : 0n), 0n);
    const plane = planeSummary();
    const elapsed = Date.now() - t0;
    const trimNote = budget.dropped.length ? `, budget skipped ${budget.dropped.join('/')}` : '';
    const deadNote = deadSkipped > 0 ? `, ${deadSkipped} dead edges skipped` : '';
    const coolNote = ping.due > 0
      ? `, ${ping.still} failed routes still broken, ${ping.released} released by ping${ping.unresolved ? `, ${ping.unresolved} ping unanswered` : ''}`
      : '';
    log('scan', `${chain}: block ${gasCtx.blockNumber}, ${Object.keys(quotes).length} live pools, ${aboveBreakEven.length} above break-even, ${candidates.length} armed/sized, ${warming.length} warming${top ? `, tightest ${top.spreadBps} bps` : ''} · plane ${plane.armed} armed / ${plane.warming} warming · ${edges.length} edges in ${elapsed}ms · opt rv ${optimization.reversion.reordered}/${optimization.reversion.routes} reordered, warm ${optimization.warmStart.confirmed}/${optimization.warmStart.warmPlans} confirmed, ${optimization.warmStart.won} won +$${optimization.warmStart.upliftUsd.toFixed(4)}, ${optimization.warmStart.rescued} rescued${coolNote}${trimNote}${deadNote}`);
    return {
      chain, connected: true, block: gasCtx.blockNumber, gasCtx, livePools: Object.keys(quotes).length,
      cycles: enumerated.length, candidates: allCandidates, nearMisses,
      bestSpreadBps: top?.spreadBps ?? null,
      realizedProfitUsd: unitsToNumber(realizedUnits),
      realizedProfitUnits: realizedUnits.toString(),
      realizedProfitExact: formatUsd(realizedUnits, 12),
      prices: symPrices, nativeUsd, nativePriceUnits: nativePriceUnits.toString(),
      plane: { ...plane, options: optionsFor(config) },
      optimization,
      cooldown: { ...cooldownStats(), pinged: ping.due, released: ping.released, unresolved: ping.unresolved },
      durationMs: Date.now() - t0,
      edges: edges.filter(e => quotes[edgeKey(e)]), quotes,
    };
  } catch (err) {
    log('error', `${chain}: ${err.message}`);
    console.error('[scanner]', chain, err && err.stack || err);
    return { chain, connected: false, reason: err.message, durationMs: Date.now() - t0 };
  }
}