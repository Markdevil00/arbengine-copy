import { selectReversionCandidates } from "./meanReversion.js";

const DEFAULT_FLASH_FEE_RATE = 0;
const TIE_BAND_BPS = 0.25;
const TIE_WEIGHT_SCALE = 0.15;
const TOP_K = 16;
const MAX_LEARN_ITEMS = 64;
const MAX_TRACKED_ROUTES = 256;
const MIN_WEIGHT = 0.8;
const MAX_WEIGHT = 2.0;

const state = {
  cycle: 0,
  lastDelayMs: 50,
  priors: new Map(),
  lastStats: {
    reordered: 0,
    topChanged: false,
    upstreamCount: 0,
    dedupedCount: 0,
    flashFeeRate: DEFAULT_FLASH_FEE_RATE
  }
};

function keyOf(opp) {
  if (opp && typeof opp._routeKey === "string" && opp._routeKey.length > 0) {
    return opp._routeKey;
  }
  const chain = opp?.chain || "base";
  const route = Array.isArray(opp?.tokenPath) ? opp.tokenPath.join(">") : (opp?.route || "");
  const k = `${chain}:${route}`;
  if (opp && typeof opp === "object") opp._routeKey = k;
  return k;
}

function compareEntries(a, b) {
  if (Math.abs(a.netSpread - b.netSpread) <= TIE_BAND_BPS) {
    if (b.score !== a.score) return b.score - a.score;
    return a.idx - b.idx;
  }
  return b.netSpread - a.netSpread;
}

function deduplicateByRouteKey(scored) {
  if (scored.length <= 1) return scored;
  const bestByKey = new Map();
  const order = [];
  for (let i = 0; i < scored.length; i++) {
    const entry = scored[i];
    const k = entry.routeKey;
    const existing = bestByKey.get(k);
    if (!existing) {
      bestByKey.set(k, entry);
      order.push(k);
    } else if (compareEntries(entry, existing) < 0) {
      bestByKey.set(k, { ...entry, idx: existing.idx });
    }
  }
  const deduped = new Array(order.length);
  for (let i = 0; i < order.length; i++) {
    deduped[i] = bestByKey.get(order[i]);
  }
  return deduped;
}

function pickTopK(scored, k) {
  if (scored.length <= k) return scored;
  const top = scored.slice(0, k).sort(compareEntries);
  for (let i = k; i < scored.length; i++) {
    const item = scored[i];
    if (compareEntries(item, top[k - 1]) >= 0) continue;
    top[k - 1] = item;
    let pos = k - 1;
    while (pos > 0 && compareEntries(top[pos], top[pos - 1]) < 0) {
      const tmp = top[pos - 1];
      top[pos - 1] = top[pos];
      top[pos] = tmp;
      pos--;
    }
  }
  return top;
}

export function getOptimizerState() {
  return {
    cycle: state.cycle,
    lastDelayMs: state.lastDelayMs,
    trackedRoutes: state.priors.size,
    flashFeeRate: DEFAULT_FLASH_FEE_RATE,
    gasCalculated: false,
    ...state.lastStats
  };
}

export function resetOptimizer() {
  state.cycle = 0;
  state.lastDelayMs = 50;
  state.priors.clear();
  state.lastStats = {
    reordered: 0,
    topChanged: false,
    upstreamCount: 0,
    dedupedCount: 0,
    flashFeeRate: DEFAULT_FLASH_FEE_RATE
  };
  return getOptimizerState();
}

export function learn(results = []) {
  state.cycle += 1;
  if (!Array.isArray(results) || results.length === 0) return getOptimizerState();
  const limit = Math.min(results.length, MAX_LEARN_ITEMS);
  for (let i = 0; i < limit; i++) {
    const opp = results[i]?.opp || results[i];
    if (!opp) continue;
    const spread = Number(opp?.spreadBps ?? opp?.netSpreadBps ?? 0);
    if (!Number.isFinite(spread)) continue;
    const k = keyOf(opp);
    const prev = state.priors.get(k) || { weight: 1, avg: spread };
    const nextAvg = prev.avg + (spread - prev.avg) * 0.25;
    const step = spread >= nextAvg ? 0.05 : -0.025;
    const weight = Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, prev.weight + step));
    state.priors.set(k, { weight, avg: nextAvg });
  }
  if (state.priors.size > MAX_TRACKED_ROUTES) {
    const firstKey = state.priors.keys().next().value;
    state.priors.delete(firstKey);
  }
  return getOptimizerState();
}

export function planCycle(candidates = [], opts = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    state.lastStats = {
      reordered: 0,
      topChanged: false,
      upstreamCount: 0,
      dedupedCount: 0,
      flashFeeRate: DEFAULT_FLASH_FEE_RATE
    };
    return [];
  }

  const feeRate = Number.isFinite(Number(opts?.flashFeeRate))
    ? Number(opts.flashFeeRate)
    : DEFAULT_FLASH_FEE_RATE;
  const feeBps = feeRate * 10000;

  if (candidates.length === 1) {
    const opp = candidates[0];
    const k = keyOf(opp);
    const prior = state.priors.get(k);
    const weight = prior ? prior.weight : 1;
    const netSpread = (Number(opp?.spreadBps ?? opp?.grossSpreadBps ?? 0)) - feeBps;
    const score = netSpread + (weight - 1) * TIE_WEIGHT_SCALE;
    state.lastStats = {
      reordered: 0,
      topChanged: false,
      upstreamCount: 1,
      dedupedCount: 1,
      flashFeeRate: feeRate
    };
    return [{
      ...opp,
      _routeKey: k,
      blockNumber: opp?.blockNumber ?? null,
      timestampMs: opp?.timestampMs ?? null,
      flashLoanProvider: opp?.flashLoanProvider || "balancer",
      flashFeeRate: feeRate,
      optimizerScore: score,
      optimizerWeight: weight
    }];
  }

  for (let i = 0; i < candidates.length; i++) {
    keyOf(candidates[i]);
  }

  const prevTop = candidates[0]?.id ?? candidates[0]?.route ?? null;
  const upstream = selectReversionCandidates(candidates, state.priors, {
    flashFeeRate: feeRate,
    maxUpstream: Math.max(TOP_K * 2, 32),
    minNetSpreadBps: opts?.minNetSpreadBps
  });

  const scored = new Array(upstream.length);
  for (let i = 0; i < upstream.length; i++) {
    const opp = upstream[i];
    const k = keyOf(opp);
    const prior = state.priors.get(k);
    const weight = prior ? prior.weight : 1;
    const netSpread = (Number(opp?.spreadBps ?? opp?.grossSpreadBps ?? 0)) - feeBps;
    const score = netSpread + (weight - 1) * TIE_WEIGHT_SCALE;
    scored[i] = {
      idx: i,
      routeKey: k,
      netSpread,
      score,
      opp: {
        ...opp,
        _routeKey: k,
        blockNumber: opp?.blockNumber ?? null,
        timestampMs: opp?.timestampMs ?? null,
        flashLoanProvider: opp?.flashLoanProvider || "balancer",
        flashFeeRate: feeRate,
        optimizerScore: score,
        optimizerWeight: weight
      }
    };
  }

  const deduped = deduplicateByRouteKey(scored);
  const windowList = pickTopK(deduped, TOP_K);
  windowList.sort(compareEntries);

  let reordered = 0;
  const out = new Array(windowList.length);
  for (let i = 0; i < windowList.length; i++) {
    if (windowList[i].idx !== i) reordered++;
    out[i] = windowList[i].opp;
  }

  const nextTop = out[0]?.id ?? out[0]?.route ?? null;
  state.lastStats = {
    reordered,
    topChanged: prevTop !== null && nextTop !== null && prevTop !== nextTop,
    upstreamCount: upstream.length,
    dedupedCount: deduped.length,
    flashFeeRate: feeRate
  };
  return out;
}

export function dynamicDelay(cycleMs = 0, minDelayMs = 50, maxDelayMs = 1000) {
  const ms = Number(cycleMs);
  if (!Number.isFinite(ms) || ms <= 0) {
    state.lastDelayMs = minDelayMs;
    return minDelayMs;
  }
  const delay = ms > 500 ? minDelayMs : Math.max(minDelayMs, Math.min(maxDelayMs, Math.round(ms * 0.1)));
  state.lastDelayMs = delay;
  return delay;
}
