// The settlement plane.
//
// The engine does not try to win an intra-block race it cannot win over mobile RPC.
// Detection asks a different question: has this divergence survived long enough that a
// faster bot would already have corrected it and failed? A route arms only after its
// spread persists across several independent polls (new blocks, a minimum wall-clock
// window, and at least the retention share of its opening spread). Execution stays
// atomic: flash loan → swaps → repay in one transaction. Atomicity belongs to the trade,
// not to the detection window.
//
// Nothing here is a profit threshold or a daily cap. Persistence is timing evidence.
export const PLANE_DEFAULTS = {
  polls: 3,
  windowMs: 6000,
  retentionBps: 6000,
  maxObs: 24,
  maxRoutes: 160,
  persistMs: 5000,
};

const KEY = 'arb_settlement_plane_v2';
const memory = new Map();
let lastPersist = 0;
let dirty = false;

const hasStorage = () => typeof localStorage !== 'undefined';

function load() {
  if (!hasStorage()) return;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const [k, v] of Object.entries(raw || {})) {
      if (v && Array.isArray(v.obs)) memory.set(k, v);
    }
  } catch { /* a corrupt snapshot is discarded; the plane rebuilds from live polls */ }
}

load();

export const planeKey = (chain, key) => `${chain}:${key}`;

export function optionsFor(config = {}) {
  return {
    polls: Math.max(1, Number(config.persistence_polls) || PLANE_DEFAULTS.polls),
    windowMs: Math.max(0, Number(config.persistence_window_ms ?? PLANE_DEFAULTS.windowMs)),
    retentionBps: Math.min(10000, Math.max(1, Number(config.persistence_retention_bps) || PLANE_DEFAULTS.retentionBps)),
    maxObs: PLANE_DEFAULTS.maxObs,
    maxRoutes: PLANE_DEFAULTS.maxRoutes,
    persistMs: PLANE_DEFAULTS.persistMs,
  };
}

function stdDev(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

// Pure reducer: given the previous state and one observation, return the next state.
// Exported so the diagnostics suite can prove the arming rules without a browser.
export function reduceObservation(previous, observation, options = {}) {
  const o = { ...PLANE_DEFAULTS, ...options };
  const prev = previous && Array.isArray(previous.obs) ? previous : { obs: [] };
  const obs = {
    ts: Number(observation.ts) || Date.now(),
    block: Number(observation.block) || 0,
    // Two decimals of a basis point. Rounding to whole bps made every sub-1 bps edge read
    // as zero, so it could never arm and never trade — the engine went quiet as the
    // remaining larger spreads were consumed.
    spreadBps: Math.round((Number(observation.spreadBps) || 0) * 100) / 100,
    netUnits: String(observation.netUnits ?? '0'),
    sizeUsd: Number(observation.sizeUsd) || 0,
  };
  const last = prev.obs[prev.obs.length - 1];

  // A stalled chain is not new evidence. Re-observing the same block would arm a route
  // on one state read repeated three times, which is exactly the noise this filters.
  if (last && obs.block > 0 && last.block === obs.block) {
    return { ...prev, lastSeen: obs.ts, skipped: true };
  }

  const history = [...prev.obs, obs].slice(-Math.max(2, o.maxObs));
  const anchor = history[history.length - 1];

  // The run is measured from its own opening spread: a sudden decay to a fraction of the
  // signal that armed it ends the run instead of inheriting the earlier persistence.
  let streak = 0;
  let oldest = null;
  for (let start = 0; start < history.length; start++) {
    const opening = history[start].spreadBps;
    if (opening <= 0) continue;
    const floor = Math.floor((opening * o.retentionBps) / 10000);
    let run = 0;
    for (let i = start; i < history.length; i++) {
      if (history[i].spreadBps <= 0 || history[i].spreadBps < floor) break;
      run += 1;
    }
    // The longest valid run is the earliest start that survives to the newest poll.
    if (start + run === history.length) {
      streak = run;
      oldest = history[start];
      break;
    }
  }
  const windowMs = oldest ? anchor.ts - oldest.ts : 0;
  const blockAdvance = oldest ? anchor.block - oldest.block : 0;
  const blockKnown = anchor.block > 0 && oldest && oldest.block > 0;

  const persisted = streak >= o.polls && windowMs >= o.windowMs;
  const blocksConfirmed = !blockKnown || blockAdvance >= Math.max(1, o.polls - 1);
  const armed = anchor.spreadBps > 0 && persisted && blocksConfirmed;

  const spreads = history.slice(history.length - Math.max(1, streak)).map((h) => h.spreadBps);
  const meanSpread = spreads.reduce((s, v) => s + v, 0) / Math.max(1, spreads.length);
  const stability = meanSpread > 0 ? Math.max(0, Math.min(1, 1 - stdDev(spreads) / meanSpread)) : 0;
  const retentionBps = anchor.spreadBps > 0 && oldest
    ? Math.max(0, Math.min(10000, Math.round((anchor.spreadBps * 10000) / oldest.spreadBps)))
    : 0;
  const persistence = Math.min(1, streak / o.polls);
  const magnitude = Math.min(1, Math.log10(1 + Math.max(0, anchor.spreadBps)) / 3);

  const status = anchor.spreadBps <= 0
    ? 'decayed'
    : armed
      ? 'armed'
      : streak > 0
        ? 'warming'
        : 'decayed';

  const armedAt = armed ? (prev.armedAt && prev.status === 'armed' ? prev.armedAt : anchor.ts) : null;

  return {
    obs: history,
    status,
    armed,
    armedAt,
    streak,
    pollsRemaining: Math.max(0, o.polls - streak),
    windowMs,
    blockAdvance,
    retentionBps,
    stability,
    persistence,
    score: persistence * (retentionBps / 10000) * (0.4 + 0.6 * stability) * (0.5 + 0.5 * magnitude),
    confirmationLagMs: armed ? anchor.ts - oldest.ts : null,
    latestSpreadBps: anchor.spreadBps,
    latestNetUnits: anchor.netUnits,
    latestSizeUsd: anchor.sizeUsd,
    lastSeen: anchor.ts,
    lastBlock: anchor.block,
    skipped: false,
  };
}

function persist(force = false) {
  if (!hasStorage()) return;
  const now = Date.now();
  if (!force && (!dirty || now - lastPersist < PLANE_DEFAULTS.persistMs)) return;
  lastPersist = now;
  dirty = false;
  try {
    const entries = [...memory.entries()]
      .sort(([, a], [, b]) => (b.lastSeen || 0) - (a.lastSeen || 0))
      .slice(0, PLANE_DEFAULTS.maxRoutes);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage pressure must never stop the scan */ }
}

export function observeRoute({ chain, key, block, spreadBps, netUnits = '0', sizeUsd = 0, ts = Date.now() }, config = {}) {
  const k = planeKey(chain, key);
  const next = reduceObservation(memory.get(k), { ts, block, spreadBps, netUnits, sizeUsd }, optionsFor(config));
  memory.set(k, next);
  dirty = true;
  if (next.armed || next.status === 'decayed') persist(true);
  else persist(false);
  return next;
}

// Attach the exact net of the size sweep to the poll that armed the route, without
// counting it as a new observation (the block has not advanced).
export function attachNet(chain, key, netUnits, sizeUsd) {
  const k = planeKey(chain, key);
  const state = memory.get(k);
  if (!state || !state.obs?.length) return;
  const last = state.obs[state.obs.length - 1];
  last.netUnits = String(netUnits ?? '0');
  last.sizeUsd = Number(sizeUsd) || 0;
  state.latestNetUnits = last.netUnits;
  state.latestSizeUsd = last.sizeUsd;
  dirty = true;
  persist(false);
}

export function getPlaneState(chain, key) {
  return memory.get(planeKey(chain, key)) || null;
}

export function isArmed(chain, key) {
  return !!memory.get(planeKey(chain, key))?.armed;
}

export function planeRank(state) {
  if (!state) return 0;
  return (state.armed ? 2 : 0) + state.score;
}

export function planeReport(chain) {
  const rows = [];
  for (const [k, v] of memory.entries()) {
    const sep = k.indexOf(':');
    const rowChain = k.slice(0, sep);
    if (chain && rowChain !== chain) continue;
    rows.push({
      chain: rowChain,
      key: k.slice(sep + 1),
      status: v.status,
      armed: !!v.armed,
      streak: v.streak || 0,
      pollsRemaining: v.pollsRemaining || 0,
      windowMs: v.windowMs || 0,
      retentionBps: v.retentionBps || 0,
      stability: v.stability || 0,
      score: v.score || 0,
      confirmationLagMs: v.confirmationLagMs,
      latestSpreadBps: v.latestSpreadBps || 0,
      latestNetUnits: v.latestNetUnits || '0',
      lastSeen: v.lastSeen || 0,
    });
  }
  rows.sort((a, b) => planeRank({ armed: b.armed, score: b.score }) - planeRank({ armed: a.armed, score: a.score }));
  return rows;
}

export function resetPlane() {
  memory.clear();
  dirty = true;
  persist(true);
}

export function planeSummary() {
  const rows = planeReport();
  return {
    tracked: rows.length,
    armed: rows.filter((r) => r.armed).length,
    warming: rows.filter((r) => r.status === 'warming').length,
    decayed: rows.filter((r) => r.status === 'decayed').length,
  };
}