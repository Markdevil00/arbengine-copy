// A route that failed on chain is not merely unprofitable, it is broken right now, and every
// retry spends real gas on the same revert. So a chain-side failure puts the route on
// cooldown, and the cooldown timer alone never re-admits it: the path must first pass a test
// ping — a gas-free eth_call chain through the same pools at the probe size — before the
// scanner sees it again.
//
// Only chain-side failures cool a route. A client-side one (config, bundler rejection, RPC
// or transport error, inclusion timeout) says nothing about the path, so the route stays on
// call and keeps being scanned.
//
// Keyed on the whole route (DEX, fee tier, stable flag), exactly like profitability pruning,
// so one broken pool on A→B→C does not take every variant of A→B→C with it.
import { simulateBatch } from './simulate';
import { usdToBaseUnits } from './pricing';

const KEY = 'arb_route_cooldown_v1';
const BASE_MS = 60 * 1000;
const MAX_MS = 30 * 60 * 1000;
const PING_USD = 10;
const MAX_ENTRIES = 200;

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}
let store = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage full or blocked */ }
}

const sigOf = (route) => (route || [])
  .map(e => `${e.tokenIn?.symbol}>${e.dexId}${e.fee || ''}${e.stable ? 's' : ''}`)
  .join('|');

export const cooldownKey = (chain, route) => `${chain}:${sigOf(route)}`;

// One minute, doubling per consecutive failure, capped at half an hour. A route that keeps
// reverting is tried less and less often, but it is never dropped for good.
const backoffMs = (failures) => Math.min(MAX_MS, BASE_MS * 2 ** Math.max(0, failures - 1));

// A failure that happened on chain (a reverted transaction or UserOp) is the only kind that
// cools a route. Everything else is the client or the transport failing, and a route must not
// be pulled off the scan for that.
export const isOnChainFailure = (err) => err?.revertedOnChain === true;

export function recordRouteFailure(chain, route, reason) {
  if (!Array.isArray(route) || !route.length) return null;
  const key = cooldownKey(chain, route);
  const s = store[key] || { failures: 0, until: 0, reason: '', route: null, pings: 0, firstAt: Date.now() };
  s.failures += 1;
  s.until = Date.now() + backoffMs(s.failures);
  s.reason = String(reason || 'failed').slice(0, 200);
  // The route is kept serializable so the ping can re-quote the same pools later.
  try { s.route = JSON.parse(JSON.stringify(route)); } catch { s.route = null; }
  s.pings = 0;
  store[key] = s;
  prune();
  save();
  return { key, ...s };
}

// A confirmed settlement proves the path works, so it is released immediately.
export function clearRouteCooldown(chain, route) {
  const key = cooldownKey(chain, route);
  if (!store[key]) return false;
  delete store[key];
  save();
  return true;
}

// The scanner's gate: an entry means the route stays out. Only a passing ping removes it.
export function shouldSkipFailedRoute(chain, route) {
  return !!store[cooldownKey(chain, route)];
}

export function cooldownEntry(chain, route) {
  return store[cooldownKey(chain, route)] || null;
}

// Entries whose timer has elapsed and that therefore deserve a ping.
export function dueForPing() {
  const now = Date.now();
  return Object.entries(store).filter(([, s]) => now >= s.until && Array.isArray(s.route) && s.route.length > 0);
}

// A passing ping releases the route; a failing one doubles its cooldown. Nothing else does.
export function notePing(key, ok, reason) {
  const s = store[key];
  if (!s) return;
  if (ok) {
    delete store[key];
  } else {
    s.failures += 1;
    s.until = Date.now() + backoffMs(s.failures);
    s.reason = String(reason || 'ping failed').slice(0, 200);
    s.pings = (s.pings || 0) + 1;
  }
  save();
}

// Gas-free test ping: quote the stored route hop by hop at the probe size. A full round trip
// means the pools are answering again; anything short of that keeps the route cooling.
export async function probeDueRoutes({ chain, rpcUrl, priceOf }) {
  const due = dueForPing().filter(([k]) => k.startsWith(`${chain}:`));
  let released = 0;
  let still = 0;
  let unresolved = 0;
  for (const [key, s] of due) {
    const start = s.route[0]?.tokenIn;
    const price = start ? priceOf(start) : null;
    if (!price || start?.decimals == null) continue;
    try {
      const amountIn = usdToBaseUnits(PING_USD, price, start.decimals);
      const [raw] = await simulateBatch(rpcUrl, [{ route: s.route, amountIn }]);
      const ok = !!raw && raw.steps.length === s.route.length && raw.finalOut > 0n;
      if (ok) { notePing(key, true); released++; }
      else { notePing(key, false, 'ping quoted no round trip'); still++; }
    } catch {
      // A transport or RPC error says nothing about the path: the route keeps its current
      // state and is pinged again next cycle instead of having its cooldown extended.
      unresolved++;
    }
  }
  return { due: due.length, released, still, unresolved };
}

export function cooldownStats() {
  const entries = Object.entries(store);
  const now = Date.now();
  return {
    tracked: entries.length,
    cooling: entries.filter(([, s]) => now < s.until).length,
    awaitingPing: entries.filter(([, s]) => now >= s.until).length,
  };
}

// Pass a chain to clear only that chain's entries (the system tests use a test chain so a
// validation run never releases a real route early).
export function resetCooldowns(chain) {
  if (!chain) { store = {}; save(); return; }
  for (const k of Object.keys(store)) if (k.startsWith(`${chain}:`)) delete store[k];
  save();
}

function prune() {
  const keys = Object.keys(store);
  if (keys.length <= MAX_ENTRIES) return;
  keys.sort((a, b) => (store[a].until || 0) - (store[b].until || 0));
  for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete store[k];
}