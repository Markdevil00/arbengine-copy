/* PROTECTED FILE: Preserve all existing exports and zero-fee / direct execution behavior.
 * Do not add extra profit, slippage, cooldown, or blocker gates that prevent execution.
 */
// Self-correcting optimizer with real per-route learning.
//
// There are no promote/demote profit thresholds and no cadence that skips a chain: every
// enabled chain is scanned every cycle, because the settlement plane needs consecutive
// polls to confirm a divergence. What the optimizer learns is the shape of each route's
// concave profit curve — the size that actually maximized net — so the size sweep can
// warm-start around it instead of quoting $1→liquidity every cycle.
const KEY = 'arb_optimizer_v4';
const EWMA_ALPHA = 0.35;
const WARM_FACTOR = 3;
const SIZE_CLAMP_LO = 0.01;
const MIN_WARM_SIZES = 5;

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

function ensureChain(c) {
  if (!s.chains[c]) s.chains[c] = { ewma: 0, profitEwma: 0, scans: 0, lastScan: 0, recentHits: 0, failures: 0 };
  return s.chains[c];
}

// Every enabled chain is due on every cycle. The settlement plane, not a cadence, decides
// when a route has been confirmed.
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
    out[k] = {
      optimalSizeUsd: r.optimalSizeUsd || 0,
      priority: 0,
      observations: r.observations || 0,
      bestNetUsd: r.bestNetUsd || 0,
    };
  }
  return out;
}

// Warm-start size sweep: narrow window around the remembered optimum.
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

// The remembered optimum follows the current regime instead of freezing on a lifetime
// record: the record decays every observation, so a smaller size takes over after a
// couple of cycles once the spread shrinks. Pure, so the system tests can assert it.
export function nextSizeOptimum(prev, netUsd, optimalSizeUsd) {
  const prevBest = Number(prev?.bestNetUsd);
  const decayedBest = (Number.isFinite(prevBest) ? prevBest : 0) * (1 - EWMA_ALPHA);
  const changed = optimalSizeUsd > 0 && netUsd > 0 && netUsd >= decayedBest;
  return {
    bestNetUsd: Math.max(Number(netUsd) || 0, decayedBest),
    optimalSizeUsd: changed ? optimalSizeUsd : (prev?.optimalSizeUsd || 0),
    changed,
  };
}

export function learnRoute(chain, routeKey, netUsd, optimalSizeUsd) {
  const k = `${chain}:${routeKey}`;
  const r = s.routes[k] || { optimalSizeUsd: 0, bestNetUsd: -Infinity, netProfitEwma: 0, observations: 0, lastSeen: 0 };
  r.observations++;
  r.lastSeen = Date.now();
  r.netProfitEwma = r.observations === 1 ? netUsd : r.netProfitEwma * (1 - EWMA_ALPHA) + netUsd * EWMA_ALPHA;
  const next = nextSizeOptimum(r, netUsd, optimalSizeUsd);
  if (next.changed) {
    logAdjustment(`${chain} ${k.split(':').pop().slice(0, 34)}… size optimum $${Math.round(optimalSizeUsd).toLocaleString()} (net $${netUsd.toFixed(6)})`);
  }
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

// The configured interval is the cadence, not a ceiling: capping it at 8s meant a user who
// asked for 30s was scanned every 8s, and the edge budget was still sized for 30s, so
// cycles overran. A hot cycle still polls at the 2s floor.
export function dynamicDelay(baseInterval, wasHot) {
  const base = Math.max(2000, Number(baseInterval) || 8000);
  return wasHot ? Math.min(base, 2000) : base;
}

export function getOptimizerState() {
  const routeList = Object.entries(s.routes)
    .map(([k, r]) => {
      const chain = k.split(':')[0];
      return { key: k, chain, ...r };
    })
    .sort((a, b) => b.netProfitEwma - a.netProfitEwma);
  return {
    chains: Object.entries(s.chains).sort(([, a], [, b]) => (b.profitEwma * 1000 + b.ewma) - (a.profitEwma * 1000 + a.ewma)).map(([c, st]) => ({ chain: c, ...st })),
    routes: routeList.slice(0, 12),
    routeCount: routeList.length,
    promotedCount: 0,
    demotedCount: 0,
    adjLog: s.adjLog || [],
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
  save(s);
}