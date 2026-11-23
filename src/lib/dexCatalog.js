// Per-chain DEX catalog and the scan-cost model that keeps a browser engine inside a
// phone's budget. A cycle costs one multicall quote per directed pool edge, so the
// number that matters is edges, not DEX names: a V3 DEX costs four edges per token
// pair (one per fee tier), a Solidly fork costs two (volatile + stable), a V2 costs one.
import { CHAINS } from './chainConfig';

// Depth order per chain, deepest first. Only ids that exist in CHAINS[chain].dexes.
export const DEX_DEPTH = {
  base: ['uniswap_v3', 'aerodrome', 'pancakeswap_v3', 'baseswap', 'sushiswap'],
  arbitrum: ['uniswap_v3', 'camelot', 'pancakeswap_v3', 'sushiswap'],
  polygon: ['uniswap_v3', 'quickswap', 'sushiswap'],
  optimism: ['uniswap_v3', 'velodrome', 'sushiswap'],
  ethereum: ['uniswap_v3', 'uniswap_v2', 'sushiswap'],
  bsc: ['pancakeswap_v3', 'pancakeswap_v2', 'uniswap_v3'],
  avalanche: ['uniswap_v3', 'trader_joe', 'pangolin'],
};

// A quote sweep is sent as Multicall3 batches of 60 at 6 concurrent requests. 1,200
// edges on one chain is ~20 requests, ~4 waves, roughly 1.5-2s on mobile RPC; 2,000
// calls across all chains still lands inside an 8s cycle on a mid-range Android phone.
export const PHONE_CHAIN_CALL_BUDGET = 1200;
export const PHONE_CYCLE_CALL_BUDGET = 2000;
export const DESKTOP_CYCLE_CALL_BUDGET = 8000;
export const MULTICALL_CHUNK = 60;
export const MULTICALL_CONCURRENCY = 6;

// Measured sweep time per chain (EWMA). The edge budget follows the device and the RPC
// instead of a guess: a phone on mobile data and a desktop on a paid endpoint are given
// different edge counts for the same interval, so a cycle always lands before the next one.
const latencyMs = new Map();

export function recordChainLatency(chain, ms) {
  if (!(ms > 0)) return;
  const prev = latencyMs.get(chain);
  latencyMs.set(chain, prev ? prev * 0.7 + ms * 0.3 : ms);
}

export function chainLatency(chain) {
  const v = latencyMs.get(chain);
  return v == null ? null : v;
}

// The user's budget is a ceiling; a measured overrun lowers it so the chain finishes
// inside 60% of the scan interval. A chain that comes in fast keeps the full budget.
export function adaptiveChainBudget(config = {}, chain) {
  const userCap = chainBudget(config);
  if (userCap === 0) return 0; // the user disabled the guard
  const measured = chainLatency(chain);
  if (!measured) return userCap;
  const interval = Math.max(2000, Number(config.scan_interval_ms) || 8000);
  const target = interval * 0.6;
  const base = userCap > 0 ? userCap : DESKTOP_CYCLE_CALL_BUDGET;
  // Damped: one bad cycle may halve the budget, never collapse it, and a chain that comes
  // back fast recovers the full ceiling on the next scan. The undamped ratio could drive a
  // productive chain to the 200-edge floor and leave it there, which is what made coverage
  // shrink the moment the engine started finding work.
  const ratio = Math.min(1, Math.max(0.5, target / measured));
  const scaled = Math.max(200, Math.floor(base * ratio));
  return userCap > 0 ? Math.min(userCap, scaled) : scaled;
}

export function dexRank(chain, dexId) {
  const order = DEX_DEPTH[chain] || [];
  const i = order.indexOf(dexId);
  return i < 0 ? 99 : i;
}

export const pairsFor = (tokenCount) => tokenCount * Math.max(0, tokenCount - 1);

export function dexEdgeCount(chain, dexId, pairCount) {
  const dex = CHAINS[chain]?.dexes?.[dexId];
  if (!dex) return 0;
  const tiers = dex.feeTiers?.length || 1;
  const variants = dex.kind === 'solidly4' ? 2 : 1;
  return pairCount * tiers * variants;
}

export function tokenCountFor(config = {}, chain) {
  const cc = CHAINS[chain];
  if (!cc) return 0;
  const whitelist = config.token_whitelist || [];
  const blacklist = config.token_blacklist || [];
  return Object.values(cc.tokens).filter(t => {
    if (blacklist.includes(t.symbol)) return false;
    if (whitelist.length > 0 && !whitelist.includes(t.symbol)) return false;
    return true;
  }).length;
}

// Per-chain DEX list: the explicit per-chain selection, else the flat enabled list,
// always filtered to DEXes that actually exist on that chain.
export function dexesForChain(config = {}, chain) {
  const available = Object.keys(CHAINS[chain]?.dexes || {});
  const perChain = config.dexes_by_chain?.[chain];
  const requested = Array.isArray(perChain) && perChain.length ? perChain : (config.dexes_enabled || []);
  return requested.filter(d => available.includes(d));
}

export function phoneSafeDexes(chain) {
  return (DEX_DEPTH[chain] || []).slice(0, 2);
}

export function dexRows(chain, enabledDexes = [], tokenCount) {
  const cc = CHAINS[chain];
  if (!cc) return [];
  const pairs = pairsFor(tokenCount ?? Object.keys(cc.tokens).length);
  return Object.keys(cc.dexes)
    .map(id => ({
      id,
      name: cc.dexes[id].name,
      kind: cc.dexes[id].kind,
      rank: dexRank(chain, id),
      pairs,
      edges: dexEdgeCount(chain, id, pairs),
      enabled: enabledDexes.includes(id),
    }))
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

export function chainLoad(chain, enabledDexes = [], tokenCount) {
  const rows = dexRows(chain, enabledDexes, tokenCount).filter(r => r.enabled);
  const edges = rows.reduce((s, r) => s + r.edges, 0);
  return {
    chain,
    tokens: tokenCount ?? Object.keys(CHAINS[chain]?.tokens || {}).length,
    dexes: rows.map(r => r.id),
    dexCount: rows.length,
    edges,
    calls: edges,
    chunks: Math.ceil(edges / MULTICALL_CHUNK),
  };
}

export function chainBudget(config = {}) {
  const n = Number(config.per_chain_call_budget);
  if (!Number.isFinite(n)) return PHONE_CHAIN_CALL_BUDGET;
  return n > 0 ? Math.floor(n) : 0;
}

export function budgetVerdict(calls) {
  if (calls <= PHONE_CYCLE_CALL_BUDGET) {
    return { level: 'phone', label: 'Phone-safe', tone: 'text-emerald-500', detail: 'Fits a mid-range Android cycle.' };
  }
  if (calls <= DESKTOP_CYCLE_CALL_BUDGET) {
    return { level: 'desktop', label: 'Desktop load', tone: 'text-amber-500', detail: 'Runs on a laptop; a phone will fall behind the scan interval.' };
  }
  return { level: 'saturated', label: 'Saturated', tone: 'text-rose-500', detail: 'Too many quote calls for any browser to keep the cycle on time.' };
}

export function scanLoad(config = {}) {
  const chains = (config.chains_enabled || []).map(chain => {
    const tokens = tokenCountFor(config, chain);
    return { ...chainLoad(chain, dexesForChain(config, chain), tokens), budget: chainBudget(config) };
  });
  const totalCalls = chains.reduce((s, c) => s + c.calls, 0);
  const cap = chainBudget(config);
  const overBudget = cap > 0 ? chains.filter(c => c.calls > cap) : [];
  return {
    chains,
    totalCalls,
    totalChunks: Math.ceil(totalCalls / MULTICALL_CHUNK),
    chainBudget: cap,
    overBudget,
    verdict: budgetVerdict(totalCalls),
  };
}

// Drop the lowest-ranked enabled DEXes until the chain's edges fit the call budget.
// Whole DEXes are removed, never partial pools, so a kept DEX is always quoted fully.
export function trimEdgesToBudget(chain, enabledDexes, edges, capCalls) {
  const cap = Number(capCalls) || 0;
  if (!cap || edges.length <= cap) return { dexes: [...enabledDexes], edges, dropped: [], calls: edges.length };
  let keep = [...enabledDexes];
  let kept = edges;
  const dropped = [];
  while (keep.length > 1 && kept.length > cap) {
    const ordered = keep.slice().sort((a, b) => dexRank(chain, a) - dexRank(chain, b));
    const last = ordered[ordered.length - 1];
    keep = keep.filter(d => d !== last);
    dropped.push(last);
    kept = edges.filter(e => keep.includes(e.dexId));
  }
  return { dexes: keep, edges: kept, dropped, calls: kept.length };
}