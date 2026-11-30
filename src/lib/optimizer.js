// Self-correcting optimizer with real per-route learning.
//
// The scan still visits every enabled chain. Route-size hints remain persisted, while
// candidate ordering uses bounded online priors and only influences near-ties.
import { selectReversionCandidates } from './meanReversion.js';

const KEY = 'arb_optimizer_v4';
const EWMA_ALPHA = 0.35;
const WARM_FACTOR = 3;
const SIZE_CLAMP_LO = 0.01;
const MIN_WARM_SIZES = 5;
const TIE_BAND_BPS = 0.25;
const TOP_K = 16;
const MAX_LEARN_ITEMS = 64;
const MAX_TRACKED_ROUTES = 256;

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}
function save(st) {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      chains: st.chains,
      routes: st.routes,
      adjLog: st.adjLog?.slice(-12),
    }));
  } catch {}
}

const s = load();
if (!s.chains) s.chains = {};
if (!s.routes) s.routes = {};
if (!s.adjLog) s.adjLog = [];

const candidateState = { priors: new Map(), stats: { reordered: 0, topChanged: false, upstreamCount: 0, dedupedCount: 0 } };

function ensureChain(c) {
  if (!s.chains[c]) s.chains[c] = { ewma: 0, profitEwma: 0, scans: 0, lastScan: 0, recentHits: 0, failures: 0 };
  return s.chains[c];
}

export function planCycle(enabledChains) {
  for (const c of enabledChains) ensureChain(c);
  return { due: [...enabledChains], chainBudgets: {} };
}

export function routeHintKey(chain, route) {
  return `${chain}:${route.map(e => `${e.tokenIn.symbol}>${e.tokenOut.symbol}@${e.dexId}${e.fee || ''}${e.stable ? 's' : ''}`).join('|')}`;
}

export function getRouteHints(chain) {
  const out = {};
  for (const [k, r] of Object.entries(s.routes)) {
    if (!k.startsWith(chain + ':')) continue;
    out[k] = { optimalSizeUsd: r.optimalSizeUsd || 0, priority: 0, observations: r.observations || 0, bestNetUsd: r.bestNetUsd || 0 };
  }
  return out;
}

export function warmStartSizes(optimalSizeUsd, capUsd) {
  if (!optimalSizeUsd || optimalSizeUsd <= 0) return null;
  const hi = Math.min(capUsd, optimalSizeUsd * WARM_FACTOR);
  const lo = Math.max(SIZE_CLAMP_LO, optimalSizeUsd / WARM_FACTOR);
  if (hi <= lo) return [Math.min(optimalSizeUsd, capUsd)];
  const sizes = [];
  for (let i = 0; i < MIN_WARM_SIZES; i++) {
    const t = i / (MIN_WARM_SIZES - 1);
    sizes.push(lo * Math.pow(hi / lo, t));
  }
  sizes.push(optimalSizeUsd);
  if (capUsd > sizes[sizes.length - 1]) sizes.push(capUsd);
  return [...new Set(sizes.filter(x => x > 0 && x <= capUsd))].sort((a, b) => a - b);
}

export function nextSizeOptimum(prev, netUsd, optimalSizeUsd) {
  const prevBest = Number(prev?.bestNetUsd);
  const decayedBest = (Number.isFinite(prevBest) ? prevBest : 0) * (1 - EWMA_ALPHA);
  const changed = optimalSizeUsd > 0 && netUsd > 0 && netUsd >= decayedBest;
  return { bestNetUsd: Math.max(Number(netUsd) || 0, decayedBest), optimalSizeUsd: changed ? optimalSizeUsd : (prev?.optimalSizeUsd || 0), changed };
}

export function learnRoute(chain, routeKey, netUsd, optimalSizeUsd) {
  const k = `${chain}:${routeKey}`;
  const r = s.routes[k] || { optimalSizeUsd: 0, bestNetUsd: -Infinity, netProfitEwma: 0, observations: 0, lastSeen: 0 };
  r.observations++;
  r.lastSeen = Date.now();
  r.netProfitEwma = r.observations === 1 ? netUsd : r.netProfitEwma * (1 - EWMA_ALPHA) + netUsd * EWMA_ALPHA;
  const next = nextSizeOptimum(r, netUsd, optimalSizeUsd);
  if (next.changed) logAdjustment(`${chain} ${k.split(':').pop().slice(0, 34)}… size optimum $${Math.round(optimalSizeUsd).toLocaleString()} (net $${netUsd.toFixed(6)})`);
  r.bestNetUsd = next.bestNetUsd;
  r.optimalSizeUsd = next.optimalSizeUsd;
  s.routes[k] = r;
  save(s);
}

export function learn(chain, connected, bestSpreadBps, realizedProfitUsd = 0) {
  const st = ensureChain(chain);
  st.scans++;
  st.lastScan = Date.now();
  st.failures = connected ? 0 : st.failures + 1;
  const spreadVal = connected && Number.isFinite(bestSpreadBps) ? bestSpreadBps : 0;
  st.ewma = st.scans === 1 ? spreadVal : st.ewma * (1 - EWMA_ALPHA) + spreadVal * EWMA_ALPHA;
  st.profitEwma = st.scans === 1 ? realizedProfitUsd : st.profitEwma * (1 - EWMA_ALPHA) + realizedProfitUsd * EWMA_ALPHA;
  st.recentHits = st.recentHits * 0.8 + (realizedProfitUsd > 0 ? 1 : 0) * 0.2;
  s.chains[chain] = st;
  save(s);
}

function candidateKey(opp) {
  if (typeof opp?._routeKey === 'string' && opp._routeKey) return opp._routeKey;
  const chain = opp?.chain || 'base';
  const tokenPath = Array.isArray(opp?.tokenPath) ? opp.tokenPath.join('>') : '';
  const routeId = opp?.id || opp?.dexPath || opp?.route || '';
  return `${chain}:${tokenPath}:${routeId}`;
}

function compareCandidates(a, b) {
  const spreadDelta = b.netSpread - a.netSpread;
  if (Math.abs(spreadDelta) > TIE_BAND_BPS) return spreadDelta;
  return (b.score - a.score) || (a.idx - b.idx);
}

// Deduplicate route variants and cap the ranked execution list; never filters profitability.
export function optimizeCandidates(candidates = [], opts = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    candidateState.stats = { reordered: 0, topChanged: false, upstreamCount: 0, dedupedCount: 0 };
    return [];
  }
  const topK = Number.isFinite(Number(opts.topK)) ? Math.max(1, Math.floor(Number(opts.topK))) : TOP_K;
  const enriched = candidates.map((opp, idx) => ({ ...opp, _routeKey: candidateKey(opp), _optimizerInputIndex: idx }));
  const upstream = selectReversionCandidates(enriched, candidateState.priors, {
    flashFeeRate: Number.isFinite(Number(opts.flashFeeRate)) ? Number(opts.flashFeeRate) : 0,
    maxUpstream: Math.max(topK * 2, 32),
    minNetSpreadBps: opts.minNetSpreadBps,
  });
  const scored = upstream.map((opp, idx) => {
    const netSpread = Number(opp.spreadBps ?? opp.grossSpreadBps ?? 0) - (Number(opts.flashFeeRate) || 0) * 10000;
    const prior = candidateState.priors.get(opp._routeKey);
    const weight = prior?.weight ?? 1;
    return { idx: opp._optimizerInputIndex ?? idx, key: opp._routeKey, netSpread, score: netSpread + (weight - 1) * 0.15, opp: { ...opp, optimizerScore: netSpread + (weight - 1) * 0.15, optimizerWeight: weight } };
  });
  const byRoute = new Map();
  for (const entry of scored) {
    const existing = byRoute.get(entry.key);
    if (!existing || compareCandidates(entry, existing) < 0) byRoute.set(entry.key, entry);
  }
  const deduped = [...byRoute.values()].sort(compareCandidates);
  const selected = deduped.slice(0, topK);
  const previousTop = candidates[0]?.id ?? candidates[0]?.route ?? null;
  const nextTop = selected[0]?.opp.id ?? selected[0]?.opp.route ?? null;
  candidateState.stats = {
    reordered: selected.reduce((n, entry, i) => n + (entry.idx !== i ? 1 : 0), 0),
    topChanged: previousTop !== null && nextTop !== null && previousTop !== nextTop,
    upstreamCount: upstream.length,
    dedupedCount: deduped.length,
  };
  return selected.map(entry => {
    const { _optimizerInputIndex, ...opp } = entry.opp;
    return opp;
  });
}

// Feed observed candidate spreads into the bounded route priors for the next cycle.
export function learnOptimizerCandidates(candidates = []) {
  if (!Array.isArray(candidates)) return candidateState.priors.size;
  const limit = Math.min(candidates.length, MAX_LEARN_ITEMS);
  for (let i = 0; i < limit; i++) {
    const opp = candidates[i];
    if (!opp) continue;
    const spread = Number(opp.spreadBps ?? opp.grossSpreadBps ?? 0);
    if (!Number.isFinite(spread)) continue;
    const key = candidateKey(opp);
    const prev = candidateState.priors.get(key) || { weight: 1, avg: spread };
    const avg = prev.avg + (spread - prev.avg) * 0.25;
    const weight = Math.max(0.8, Math.min(2, prev.weight + (spread >= avg ? 0.05 : -0.025)));
    candidateState.priors.set(key, { weight, avg });
  }
  while (candidateState.priors.size > MAX_TRACKED_ROUTES) {
    candidateState.priors.delete(candidateState.priors.keys().next().value);
  }
  return candidateState.priors.size;
}

export function dynamicDelay(baseInterval, wasHot) {
  const base = Math.max(2000, Number(baseInterval) || 8000);
  return wasHot ? Math.min(base, 2000) : base;
}

export function getOptimizerState() {
  const routeList = Object.entries(s.routes)
    .map(([k, r]) => ({ key: k, chain: k.split(':')[0], ...r }))
    .sort((a, b) => b.netProfitEwma - a.netProfitEwma);
  return {
    chains: Object.entries(s.chains).sort(([, a], [, b]) => (b.profitEwma * 1000 + b.ewma) - (a.profitEwma * 1000 + a.ewma)).map(([c, st]) => ({ chain: c, ...st })),
    routes: routeList.slice(0, 12), routeCount: routeList.length, promotedCount: 0, demotedCount: 0, adjLog: s.adjLog || [],
    trackedCandidateRoutes: candidateState.priors.size, ...candidateState.stats,
  };
}

export function logAdjustment(msg) {
  s.adjLog = [...(s.adjLog || []), { ts: Date.now(), msg }].slice(-20);
  save(s);
}

export function resetOptimizer() {
  s.chains = {};
  s.routes = {};
  s.adjLog = [];
  candidateState.priors.clear();
  candidateState.stats = { reordered: 0, topChanged: false, upstreamCount: 0, dedupedCount: 0 };
  save(s);
}
