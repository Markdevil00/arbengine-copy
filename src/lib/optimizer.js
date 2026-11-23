// Self-correcting optimizer with REAL per-route learning — not just trade-size reduction.
//
// Three layers of optimization:
//  1. CHAIN level: cadence + simulation budget driven by REALIZED net profit (EWMA), not
//     just marginal spread. A chain with tight spreads but zero realized profit gets less
//     budget than one that actually produces executable trades.
//  2. ROUTE level: each route remembers its optimal trade size (the size that maximized net
//     profit last time) and an EWMA of realized net profit. The scanner warm-starts the
//     size sweep around the remembered optimum instead of scanning $1→$1M every cycle —
//     converging on the peak of the concave AMM curve in 5 quotes instead of 19.
//  3. ROUTE promotion / demotion: routes that repeatedly produce executable profit get
//     promoted (scanned every cycle, larger budget); routes that never profit after enough
//     observations get demoted (scanned every 3rd cycle). This focuses quote budget on
//     routes that actually circulate money.
//
// State persists to localStorage so learning survives reloads.

const KEY = 'arb_optimizer_v3';
const EWMA_ALPHA = 0.35;
const MISS_BPS = -100;
const ROUTE_MIN_OBS = 3;        // neutral until this many observations
const DEMOTE_NET = -0.002;     // avg realized net below this → demote
const PROMOTE_NET = 0.002;     // avg realized net above this → promote
const WARM_FACTOR = 3;          // warm sweep = [opt/WARM_FACTOR .. opt*WARM_FACTOR]
const SIZE_CLAMP_LO = 1;
const SIZE_CLAMP_HI = 1_000_000;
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
  if (!s.chains[c]) s.chains[c] = { ewma: 0, profitEwma: 0, scans: 0, cadence: 1, budget: 5, lastScan: 0, recentHits: 0, failures: 0, promotedRoutes: 0 };
  return s.chains[c];
}

// ── Chain-level planning ─────────────────────────────────────────────────────
// Ranks by a blend of realized profit (primary) and spread (secondary). Chains that
// actually produce profit scan every cycle; weak ones every 2-3 cycles.
export function planCycle(enabledChains, baseInterval) {
  for (const c of enabledChains) ensureChain(c);
  const score = (c) => {
    const st = s.chains[c];
    return st.profitEwma * 1000 + st.ewma; // profit dominates, spread breaks ties
  };
  const ranked = [...enabledChains].sort((a, b) => score(b) - score(a));
  const due = [];
  for (let i = 0; i < ranked.length; i++) {
    const c = ranked[i];
    const st = s.chains[c];
    st.cadence = i < 2 ? 1 : i < 4 ? 2 : 3;
    st.budget = i < 2 ? 8 : i < 4 ? 5 : 3;
    if (st.scans === 0 || st.scans % st.cadence === 0) due.push(c);
  }
  return { due, chainBudgets: Object.fromEntries(ranked.map(c => [c, s.chains[c].budget])) };
}

// ── Route-level hints ─────────────────────────────────────────────────────────
// Stable key for a route — same tokens + same DEX/fee/stable flag per hop.
export function routeHintKey(chain, route) {
  return `${chain}:${route.map(e => `${e.tokenIn.symbol}>${e.tokenOut.symbol}@${e.dexId}${e.fee || ''}${e.stable ? 's' : ''}`).join('|')}`;
}

// Returns { [routeKey]: { optimalSizeUsd, priority, observations, promoted, demoted } }
// priority: 0 (neutral) .. +2 (promoted) .. -2 (demoted). Used by scanner to sort cycles.
export function getRouteHints(chain) {
  const out = {};
  for (const [k, r] of Object.entries(s.routes)) {
    if (!k.startsWith(chain + ':')) continue;
    out[k] = {
      optimalSizeUsd: r.optimalSizeUsd || 0,
      priority: r.promoted ? 2 : r.demoted ? -2 : 0,
      observations: r.observations || 0,
      promoted: !!r.promoted,
      demoted: !!r.demoted,
    };
  }
  return out;
}

// Warm-start size sweep: narrow window around the remembered optimum.
// Returns null if no history (scanner falls back to full grid).
export function warmStartSizes(optimalSizeUsd, capUsd) {
  if (!optimalSizeUsd || optimalSizeUsd <= 0) return null;
  const hi = Math.min(capUsd, optimalSizeUsd * WARM_FACTOR, SIZE_CLAMP_HI);
  const lo = Math.max(SIZE_CLAMP_LO, optimalSizeUsd / WARM_FACTOR);
  if (hi <= lo) return [optimalSizeUsd];
  const n = MIN_WARM_SIZES;
  const sizes = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    sizes.push(lo * Math.pow(hi / lo, t));
  }
  // Always include the exact remembered optimum and the cap.
  sizes.push(optimalSizeUsd);
  if (capUsd > sizes[sizes.length - 1]) sizes.push(capUsd);
  return [...new Set(sizes)].sort((a, b) => a - b);
}

// Scanner calls this after simulating a route with its realized net + the size that produced it.
export function learnRoute(chain, routeKey, netUsd, optimalSizeUsd) {
  const k = `${chain}:${routeKey}`;
  const r = s.routes[k] || { optimalSizeUsd: 0, netProfitEwma: 0, observations: 0, lastSeen: 0, promoted: false, demoted: false };
  r.observations++;
  r.lastSeen = Date.now();
  r.netProfitEwma = r.observations === 1 ? netUsd : r.netProfitEwma * (1 - EWMA_ALPHA) + netUsd * EWMA_ALPHA;
  // Track the best size — only update if this cycle's net was better than the running average,
  // so a single bad cycle doesn't erase a good optimum.
  if (netUsd > r.netProfitEwma && optimalSizeUsd > 0) {
    r.optimalSizeUsd = optimalSizeUsd;
  }
  // Promote / demote based on realized profit after enough observations.
  if (r.observations >= ROUTE_MIN_OBS) {
    const wasPromoted = r.promoted;
    const wasDemoted = r.demoted;
    r.promoted = r.netProfitEwma > PROMOTE_NET;
    r.demoted = r.netProfitEwma < DEMOTE_NET;
    if (r.promoted !== wasPromoted || r.demoted !== wasDemoted) {
      logAdjustment(`${chain} route ${k.split(':').pop().slice(0, 30)}… ${r.promoted ? 'promoted' : r.demoted ? 'demoted' : 'reset'} (net EWMA ${r.netProfitEwma.toFixed(4)})`);
    }
  }
  s.routes[k] = r;
  save(s);
}

// ── Chain-level learning ──────────────────────────────────────────────────────
export function learn(chain, connected, bestSpreadBps, realizedProfitUsd = 0) {
  const st = ensureChain(chain);
  st.scans++;
  st.lastScan = Date.now();
  st.failures = connected ? 0 : st.failures + 1;
  const spreadVal = connected && Number.isFinite(bestSpreadBps) ? bestSpreadBps : MISS_BPS;
  st.ewma = st.scans === 1 ? spreadVal : st.ewma * (1 - EWMA_ALPHA) + spreadVal * EWMA_ALPHA;
  st.profitEwma = st.scans === 1 ? realizedProfitUsd : st.profitEwma * (1 - EWMA_ALPHA) + realizedProfitUsd * EWMA_ALPHA;
  st.recentHits = st.recentHits * 0.8 + (realizedProfitUsd > 0 ? 1 : 0) * 0.2;
  st.promotedRoutes = Object.values(s.routes).filter(r => r.promoted).length;
  s.chains[chain] = st;
  save(s);
}

export function dynamicDelay(baseInterval, wasHot) {
  const minDelay = wasHot ? 2000 : Math.min(baseInterval, 8000);
  return Math.max(2000, minDelay);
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
    promotedCount: routeList.filter(r => r.promoted).length,
    demotedCount: routeList.filter(r => r.demoted).length,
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