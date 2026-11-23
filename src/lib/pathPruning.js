// Route pruning is limited to routes that are actually unprofitable. There is no
// spread floor, no profit threshold and no permanent drop: a route that has settled at
// a negative net repeatedly is skipped for a short cooldown, then re-tested, because the
// only thing that may remove a route is a measured loss.
const HISTORY_LIMIT = 6;
const COOLDOWN_MS = 60 * 1000;
const store = {};

export function routeKey(candidate) {
  return `${candidate.chain}:${(candidate.tokenPath || []).join('>')}`;
}

export function observe(candidate) {
  const k = routeKey(candidate);
  const s = store[k] || { count: 0, sumNet: 0, lastSeen: 0, pruned: false };
  if (s.pruned && Date.now() - s.lastSeen > COOLDOWN_MS) { s.pruned = false; s.count = 0; s.sumNet = 0; }
  s.count++;
  s.sumNet += Number(candidate.netUsd) || 0;
  s.lastSeen = Date.now();
  // Strictly non-positive average net, measured over enough observations. A route with
  // any positive net is never pruned, however small that net is.
  s.pruned = s.count >= HISTORY_LIMIT && s.sumNet <= 0;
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