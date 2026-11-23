// Confirmed settlements, not simulations. Winning routes keep their ranking bonus
// so the next cycle sweeps the same loop harder and leaves less spread on the table.
const KEY = 'arb_settlements_v1';
const MAX = 400;

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* storage full: ledger is advisory */ }
}

export const routeKey = (candidate) => [
  candidate.chain,
  candidate.dexPath || (candidate.steps || []).map(s => s.dexId || s.dex || '').join('>'),
  candidate.tokenPath?.join('>') || candidate.route || '',
].join('|');

export function recordSettlement({ chain, routeKey: key, spreadBps = 0, netUsd = 0, txHash, success }) {
  if (!key) return;
  const entry = { ts: Date.now(), chain, key, spreadBps: Number(spreadBps) || 0, netUsd: Number(netUsd) || 0, txHash: txHash || '', success: !!success };
  write([entry, ...read()]);
}

export function routeStats() {
  const stats = {};
  for (const e of read()) {
    const s = stats[e.key] || (stats[e.key] = { wins: 0, losses: 0, netUsd: 0, bestNetUsd: 0 });
    if (e.success) { s.wins += 1; s.netUsd += e.netUsd; if (e.netUsd > s.bestNetUsd) s.bestNetUsd = e.netUsd; }
    else s.losses += 1;
  }
  return stats;
}

// 0.9 for an unproven route up to 1.15 once it has settled repeatedly. A route that
// has only reverted is demoted, so a hostile pool stops winning the ranking.
export function routeMultiplier(stats, key) {
  const s = stats[key];
  if (!s) return 0.9;
  const total = s.wins + s.losses;
  const winRate = total ? s.wins / total : 0;
  if (!s.wins) return 0.75;
  return 0.9 + 0.25 * winRate + Math.min(0.05, s.wins * 0.01);
}

export function rankCandidates(candidates, stats = routeStats()) {
  return [...candidates].sort((a, b) => b.netUsd * routeMultiplier(stats, routeKey(b)) - a.netUsd * routeMultiplier(stats, routeKey(a)));
}

export function recentSettlements(limit = 20) { return read().slice(0, limit); }