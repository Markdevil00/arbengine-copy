// Route pruning is limited to routes that are actually unprofitable. There is no
// spread floor, no profit threshold and no permanent drop: a route that has settled at
// a negative net repeatedly is skipped for a short cooldown, then re-tested, because the
// only thing that may remove a route is a measured loss.
const HISTORY_LIMIT = 6;
const COOLDOWN_MS = 60 * 1000;
const store = {};

// The key is the whole route, DEX and fee tier included. Keyed on the token path alone,
// one losing pool on A→B→C pruned every profitable variant of A→B→C with it.
const signatureOf = (route) => (route || [])
  .map(e => `${e.tokenIn?.symbol}>${e.dexId}${e.fee || ''}${e.stable ? 's' : ''}`)
  .join('|');

export function routeKey(candidate) {
  const sig = signatureOf(candidate.route);
  if (sig) return `${candidate.chain}:${sig}`;
  return `${candidate.chain}:${candidate.dexPath || ''}:${(candidate.tokenPath || []).join('>')}`;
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

// The cooldown is evaluated here, at read time. A pruned route is filtered out before it is
// ever observed again, so waiting for the next observation to release it meant a pruned
// route was excluded for the rest of the session — the permanent drop the comments promise
// never happens.
export function shouldSkipRoute(route, chain) {
  const s = store[`${chain}:${signatureOf(route)}`];
  if (!s || !s.pruned) return false;
  if (Date.now() - s.lastSeen > COOLDOWN_MS) {
    s.pruned = false;
    s.count = 0;
    s.sumNet = 0;
    return false;
  }
  return true;
}

export function getStats() {
  const entries = Object.entries(store);
  return { total: entries.length, pruned: entries.filter(([, s]) => s.pruned).length, active: entries.filter(([, s]) => !s.pruned).length };
}

export function resetPruning() { for (const k of Object.keys(store)) delete store[k]; }