// Tracks route-level profitability across scan cycles and prunes paths that are
// consistently unprofitable, so the scanner spends its quote budget on routes
// that actually circulate. Session-scoped with a 5-minute cooldown so pruned
// routes are re-tested when market conditions change.

const HISTORY_LIMIT = 8;
const PRUNE_THRESHOLD = -0.005;
const COOLDOWN_MS = 5 * 60 * 1000;
const store = {};

export function routeKey(candidate) {
  return `${candidate.chain}:${candidate.tokenPath.join('>')}`;
}

export function observe(candidate) {
  const k = routeKey(candidate);
  const s = store[k] || { count: 0, sumNet: 0, lastSeen: 0, pruned: false };
  if (s.pruned && Date.now() - s.lastSeen > COOLDOWN_MS) { s.pruned = false; s.count = 0; s.sumNet = 0; }
  s.count++;
  s.sumNet += candidate.netUsd || 0;
  s.lastSeen = Date.now();
  s.pruned = s.count >= HISTORY_LIMIT && s.sumNet / s.count < PRUNE_THRESHOLD;
  store[k] = s;
  return s.pruned;
}

export function isPruned(candidate) {
  const s = store[routeKey(candidate)];
  return !!(s && s.pruned);
}

export function shouldSkipRoute(route, chain) {
  const symbols = [route[0].tokenIn.symbol, ...route.map(e => e.tokenOut.symbol)];
  const s = store[`${chain}:${symbols.join('>')}`];
  return !!(s && s.pruned);
}

export function getStats() {
  const entries = Object.entries(store);
  return { total: entries.length, pruned: entries.filter(([, s]) => s.pruned).length, active: entries.filter(([, s]) => !s.pruned).length };
}

export function resetPruning() { for (const k of Object.keys(store)) delete store[k]; }