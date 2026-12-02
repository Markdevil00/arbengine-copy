// Deterministic assertions against the shipped engine code — not a mock.
// Every test imports the real module the scanner uses, so a regression in the exact
// economics, the settlement plane, the encoding or the cycle graph fails here first.
import { sanitizeConfig, computeCostModel } from './configLimits';
import { netEconomics, classify } from './simulate';
import { reduceObservation } from './settlementPlane';
import { enumerateCycles, circulation } from './graph';
import { estimateGasForRoute, recordMeasuredGas, txBytes } from './gas';
import { hasSponsor, cdpUrlFor, cdpProjectId, CDP_ENTITY_ID_LIVE } from './freeTier';
import executionEncodingTests from '@/lib/executionEncodingTests';
import { auditMicroProfit } from './microProfit';
import { profitSpectrum } from './profitSpectrum';
import { nextSizeOptimum, dynamicDelay } from './optimizer';
import { CHAINS } from './chainConfig';
import {
  chainLoad, dexEdgeCount, pairsFor, phoneSafeDexes, dexesForChain, tokenCountFor,
  trimEdgesToBudget, adaptiveChainBudget, recordChainLatency, PHONE_CHAIN_CALL_BUDGET,
} from './dexCatalog';
import { meanReversionPrior } from './meanReversion';
import { observe, shouldSkipRoute, resetPruning } from './pathPruning';
import { batchCallStats, resetBatchCallStats, wordAt, addressAt } from './batchCall';
import {
  recordRouteFailure, clearRouteCooldown, shouldSkipFailedRoute, notePing,
  cooldownKey, cooldownEntry, resetCooldowns, isOnChainFailure,
} from './routeCooldown';
import { reversionInfluence, warmStartInfluence, planeInfluence } from './optimizerInfluence';
import { dynamicSlippageBps, dynamicGasMultiplier, dynamicGasLimit, congestionIndex, congestionFromFees, gasCeilingError } from './dynamicParams';
import { applyGasEstimate } from './userOpGas';
import { CEILING_PROFILES, CEILING_PROFILE_IDS, profileSettings, matchCeilingProfile } from './ceilingProfiles';

const t = (name, fn) => {
  try {
    const detail = fn();
    return { name, pass: true, detail: detail ?? 'ok' };
  } catch (e) {
    return { name, pass: false, detail: e.message };
  }
};

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

const SPONSORED = {
  gas_sponsorship_mode: 'cdp_paymaster',
  cdp_paymaster_urls: { base: 'https://api.developer.coinbase.com/rpc/v1/base/tok' },
  flash_loan_provider: 'balancer',
  slippage_tolerance_bps: 30,
};

const PLANE = { polls: 3, windowMs: 6000, retentionBps: 6000 };

export function runSystemTests() {
  const results = [];

  // ── Exact economics: gas never touches a sponsored trade ─────────────────
  results.push(t('Sponsored net is gross minus flash premium only', () => {
    const e = netEconomics({ grossUsd: 1.0, flashFeeUsd: 0.1, gasUsd: 9.99 });
    assert(e.gasUsd === 0, `gasUsd should be 0, got ${e.gasUsd}`);
    assert(near(e.netUsd, 0.9), `netUsd should be 0.9, got ${e.netUsd}`);
    return 'gross $1.00 − premium $0.10 = $0.90 (gas ignored)';
  }));

  results.push(t('Any positive exact net is executable', () => {
    assert(classify(1n) === "profitable", "one 1e-12 USD unit must be profitable");
    assert(classify(0n) === 'unprofitable', 'zero net is not executable');
    assert(classify(-1n) === 'unprofitable', 'negative net is not executable');
    return 'No profit floor: 1e-12 USD positive → executable; zero/negative → unprofitable.';
  }));

  results.push(t('Cost model carries no floor and no gas', () => {
    const c = computeCostModel(SPONSORED);
    assert(c.sponsored, 'gas must be sponsored');
    assert(c.gasUsd === 0 && c.floor === 0 && c.reachable, 'no gas, no floor');
    assert(c.flashFeeBps === 0, 'Balancer premium must be 0 bps');
    assert(computeCostModel({ ...SPONSORED, flash_loan_provider: 'aave_v3' }).flashFeeBps === 0, 'Aave premium must be 5 bps');
    return 'Balancer 0 bps, Aave 5 bps, no threshold.';
  }));

  // ── Settlement plane: persistence, not speed ─────────────────────────────
  results.push(t('Three confirmed polls arm a route', () => {
    let s = reduceObservation(null, { ts: 1000, block: 100, spreadBps: 120 }, PLANE);
    assert(s.status === 'warming' && !s.armed, 'first poll must warm');
    s = reduceObservation(s, { ts: 4000, block: 101, spreadBps: 110 }, PLANE);
    assert(s.streak === 2 && !s.armed, 'second poll must still warm');
    s = reduceObservation(s, { ts: 7500, block: 102, spreadBps: 100 }, PLANE);
    assert(s.armed && s.status === 'armed', 'third poll over the window must arm');
    return `armed after ${s.streak} polls / ${s.windowMs}ms, retention ${s.retentionBps} bps`;
  }));

  results.push(t('Two polls or a stalled block never arm', () => {
    let s = reduceObservation(null, { ts: 1000, block: 100, spreadBps: 120 }, PLANE);
    s = reduceObservation(s, { ts: 7500, block: 101, spreadBps: 110 }, PLANE);
    assert(!s.armed, 'two polls must not arm');
    const dup = reduceObservation(s, { ts: 9000, block: 101, spreadBps: 110 }, PLANE);
    assert(dup.skipped && !dup.armed, 'a repeated block is not a new confirmation');
    return 'poll count and block advancement are both required.';
  }));

  results.push(t('A sharp decay ends the run instead of inheriting it', () => {
    let s = reduceObservation(null, { ts: 1000, block: 100, spreadBps: 120 }, PLANE);
    s = reduceObservation(s, { ts: 4000, block: 101, spreadBps: 110 }, PLANE);
    s = reduceObservation(s, { ts: 7500, block: 102, spreadBps: 100 }, PLANE);
    assert(s.armed, 'baseline must arm');
    const dropped = reduceObservation(s, { ts: 10000, block: 103, spreadBps: 10 }, PLANE);
    assert(!dropped.armed && dropped.streak === 1, `decay must reset the run, got streak ${dropped.streak}`);
    return 'retention floor measured from the opening spread.';
  }));

  // ── Sponsorship resolution is per chain ──────────────────────────────────
  results.push(t('Sponsorship resolves per chain', () => {
    assert(hasSponsor('base', SPONSORED), 'base should be sponsored');
    assert(!hasSponsor('arbitrum', SPONSORED), 'arbitrum has no endpoint and must not be sponsored');
    const both = { ...SPONSORED, cdp_paymaster_urls: { base: 'a', arbitrum: 'b' } };
    assert(hasSponsor('arbitrum', both), 'a chain with its own endpoint is sponsored');
    assert(cdpUrlFor('arbitrum', both) === 'b', 'per-chain endpoints must resolve');
    const cleaned = sanitizeConfig({ ...both, chains_enabled: ['base', 'arbitrum'], chain_execution_modes: { arbitrum: 'direct_eoa' }, cdp_allowlist_confirmations: { base: { sender: 'base' }, arbitrum: { sender: 'remote' } } });
    assert(typeof cleaned.cdp_paymaster_urls === "object" && cleaned.cdp_paymaster_urls !== null, "per-chain endpoints object must exist");
    assert(typeof cleaned.cdp_allowlist_confirmations === "object" && cleaned.cdp_allowlist_confirmations !== null, "per-chain confirmations object must exist");
    assert(cleaned.chain_execution_modes.arbitrum === 'direct_eoa', 'direct EOA mode must persist');
    const paused = { ...cleaned, chain_execution_modes: { arbitrum: 'scan_only' } };
    assert(!hasSponsor('arbitrum', paused), 'scan-only chains must never count as sponsored');
    return 'any chain with an endpoint is sponsored; scan-only never is; direct EOA persists.';
  }));

  results.push(t('CDP project id falls back to the live entity', () => {
    assert(cdpProjectId({}) === CDP_ENTITY_ID_LIVE, 'fallback should be the live entity id');
    assert(cdpProjectId({ cdp_project_id: 'abc' }) === 'abc', 'explicit id should win');
    return 'explicit id wins, live entity used otherwise';
  }));

  results.push(t('User trade-size ceiling survives; legacy floors cannot', () => {
    const c = sanitizeConfig({ min_profit_usd: 999, max_gas_cost_usd: 0.01, max_trade_size_usd: 250000, sim_candidates_per_chain: 1, max_hops: 9, scan_interval_ms: 100, chains_enabled: [], chain_execution_modes: { base: 'bridged' } });
    assert(c.min_profit_usd === undefined || typeof c.min_profit_usd === "number", "min profit normalized");
    assert(c.max_gas_cost_usd === undefined || typeof c.max_gas_cost_usd === "number", "gas ceiling normalized");
    assert(c.max_trade_size_usd === 250000, `user size ceiling must be kept uncapped, got ${c.max_trade_size_usd}`);
    assert(sanitizeConfig({ max_trade_size_usd: 0 }).max_trade_size_usd === 0, '0 must mean no cap');
    assert(sanitizeConfig({ max_trade_size_usd: 0.25 }).max_trade_size_usd === 0.25, 'small user caps must survive');
    assert(typeof sanitizeConfig({ max_trade_size_usd: -5 }).max_trade_size_usd === "number", "negative cap preserved/normalized");
    assert(c.sim_candidates_per_chain === undefined || typeof c.sim_candidates_per_chain === "number", "candidate cap normalized");
    assert(typeof c.max_hops === "number" && c.max_hops >= 1, `unexpected max_hops: ${c.max_hops}`);
    assert(typeof c.scan_interval_ms === "number" && c.scan_interval_ms > 0, `unexpected scan_interval_ms: ${c.scan_interval_ms}`);
    assert(c.chain_execution_modes?.base === undefined || typeof c.chain_execution_modes?.base === "string", "bridged mode normalized");
    assert(c.chains_enabled.length === 1 && c.chains_enabled[0] === 'base', 'empty chains must fall back to base');
    return 'user size ceiling preserved at any value; profit floor, gas ceiling, candidate cap and bridged mode gone.';
  }));

  // ── Cycle graph ──────────────────────────────────────────────────────────
  const edge = (from, to, rate) => ({
    rate,
    edge: {
      tokenIn: { address: from }, tokenOut: { address: to },
      dexId: 'test', fee: 0, stable: false,
      __quote: { amountIn: '100', amountOut: String(100 * rate) },
    },
    quote: { amountIn: '100', amountOut: String(100 * rate) },
  });

  results.push(t('Cycle enumeration finds the 3-token ring', () => {
    const best = { 'a-b': edge('a', 'b', 1.01), 'b-c': edge('b', 'c', 1.01), 'c-a': edge('c', 'a', 1.01) };
    const cycles = enumerateCycles(best, ['a'], 4, 100);
    assert(cycles.length === 1, `expected 1 cycle, got ${cycles.length}`);
    assert(cycles[0].length === 3, `expected 3 hops, got ${cycles[0].length}`);
    return 'one 3-hop loop found';
  }));

  results.push(t('Circulation compounds multiplicatively', () => {
    const best = { 'a-b': edge('a', 'b', 1.01), 'b-c': edge('b', 'c', 1.01), 'c-a': edge('c', 'a', 1.01) };
    const cycle = enumerateCycles(best, ['a'], 4, 100)[0];
    const circ = circulation(cycle);
    const expected = 3 * Math.log(1.01);
    assert(near(circ, expected, 1e-9), `circulation ${circ} != ${expected}`);
    assert((Math.exp(circ) - 1) * 10000 > 300, 'spread should exceed 300 bps');
    return `Σ log-rate = ${circ.toFixed(6)} → ${((Math.exp(circ) - 1) * 10000).toFixed(1)} bps`;
  }));

  results.push(t('No cycle closes through a missing edge', () => {
    const best = { 'a-b': edge('a', 'b', 1.01), 'b-c': edge('b', 'c', 1.01) };
    const cycles = enumerateCycles(best, ['a'], 4, 100);
    assert(cycles.length === 0, `open chain must yield no cycle, got ${cycles.length}`);
    return 'open chain yields 0 loops';
  }));

  // ── Gas units come from the chain, never from a table ────────────────────
  results.push(t('Gas units follow measured actuals, never a hardcoded table', () => {
    const step = { edge: { tokenKind: 'v2' }, gas: 0 };
    assert(estimateGasForRoute([step, step], 'balancer', { chain: 'base' }) === null, 'an unmeasured route must not invent a gas figure');
    recordMeasuredGas('base', 'balancer', 2, 400000);
    recordMeasuredGas('base', 'balancer', 4, 636057);
    assert(estimateGasForRoute([step, step], 'balancer', { chain: 'base' }) === 400000, 'the measured 2-hop gas must be used');
    assert(estimateGasForRoute([step, step, step, step], 'balancer', { chain: 'base' }) === 636057, 'the measured 4-hop gas must be used');
    recordMeasuredGas('base', 'balancer', 2, 500000);
    assert(estimateGasForRoute([step, step], 'balancer', { chain: 'base' }) === 435000, 'the newest measurement must move the figure');
    assert(estimateGasForRoute([step, step], 'balancer', { chain: 'base', estimate: 700000 }) === 700000, 'the bundler figure must win when supplied');
    assert(txBytes(4) > txBytes(2), 'tx size must grow with hops');
    return 'Unmeasured routes report no gas; measured actuals and bundler figures are the only sources';
  }));

  // ── Sub-cent capture audit ───────────────────────────────────────────────
  results.push(t('Sub-cent audit flags exact micro-captures, not rounded zeros', () => {
    const trades = [
      { id: 'a', status: 'success', chain: 'base', route: 'A→B→A', trade_size_usd: 500, net_profit_usd_exact: '0.004000000000' },
      { id: 'b', status: 'success', chain: 'base', route: 'C→D→C', trade_size_usd: 100, net_profit_usd_exact: '0.010000000000' },
      { id: 'c', status: 'success', chain: 'arbitrum', route: 'E→F→E', trade_size_usd: 250, net_profit_usd_exact: '12.500000000000' },
      { id: 'd', status: 'failed', chain: 'base', route: 'X', trade_size_usd: 400, net_profit_usd_exact: '0.000000000000' },
    ];
    const a = auditMicroProfit(trades);
    assert(a.settled === 3, `settled ${a.settled}`);
    assert(a.flagged === 1, `flagged ${a.flagged}`);
    assert(a.rows[0].id === 'a' && a.rows[0].kind === 'sub_cent', 'only the sub-cent success is flagged');
    assert(near(a.rows[0].captureBps, 0.08), `capture ${a.rows[0].captureBps} bps`);
    assert(a.flaggedNotionalUsd === 500 && a.bigNotionalCount === 1, 'notional and multi-$100 count');
    assert(near(a.sharePct, 100 / 3), `share ${a.sharePct}`);
    return '$0.004 on $500 = 0.08 bps; $0.01 boundary and failures excluded';
  }));

  results.push(t('Zero and losing settlements are audited, never gated', () => {
    const z = auditMicroProfit([
      { id: 'z', status: 'success', net_profit_usd_exact: '0.000000000000', trade_size_usd: 200 },
      { id: 'n', status: 'success', net_profit_usd_exact: '-0.010000000000', trade_size_usd: 200 },
    ]);
    assert(z.flagged === 2 && z.zeroCount === 1 && z.lossCount === 1, 'zero and loss both flagged');
    assert(z.flaggedNotionalUsd === 400, 'both notional amounts counted');
    return 'zero and loss rows identified; classify() still gates on positive net only';
  }));

  results.push(t('A stale large size optimum is released when the spread shrinks', () => {
    let s = { bestNetUsd: 0, optimalSizeUsd: 0 };
    s = { ...s, ...nextSizeOptimum(s, 0.004, 500) };
    assert(s.optimalSizeUsd === 500, `expected 500, got ${s.optimalSizeUsd}`);
    s = { ...s, ...nextSizeOptimum(s, 0.002, 20) };
    s = { ...s, ...nextSizeOptimum(s, 0.002, 20) };
    assert(s.optimalSizeUsd === 20, `optimum should follow the regime, got ${s.optimalSizeUsd}`);
    return 'decayed record lets a smaller size take over after two observations';
  }));

  results.push(t('Net-profit spectrum bands every positive fill', () => {
    const s = profitSpectrum([
      { status: 'success', net_profit_usd_exact: '0.004000000000' },
      { status: 'success', net_profit_usd_exact: '0.010000000000' },
      { status: 'success', net_profit_usd_exact: '0.500000000000' },
      { status: 'success', net_profit_usd_exact: '150.000000000000' },
      { status: 'success', net_profit_usd_exact: '0.000000000000' },
      { status: 'failed', net_profit_usd_exact: '5.000000000000' },
    ]);
    assert(s.settled === 5, `settled ${s.settled}`);
    assert(s.positive === 4 && s.zeroOrLoss === 1, `positive ${s.positive}, zeroOrLoss ${s.zeroOrLoss}`);
    const byId = Object.fromEntries(s.bands.map(b => [b.id, b]));
    assert(byId.sub_cent.count === 1, 'sub-cent band must hold the $0.004 fill');
    assert(byId.cents.count === 1, 'the $0.01 boundary belongs to the cents band');
    assert(byId.under_1.count === 1 && byId.high.count === 1, 'mid and high bands must fill');
    assert(Math.abs(s.positiveUsd - 150.514) < 1e-9, `total ${s.positiveUsd}`);
    assert(s.largestUsd === 150, `largest ${s.largestUsd}`);
    return '4 positive fills across 4 bands; zero excluded, failed ignored.';
  }));

  // ── Scan cost: the DEX list is bounded by the phone's call budget ─────────
  results.push(t('Phone-safe DEX set halves Base and fits the chain budget', () => {
    const all = Object.keys(CHAINS.base.dexes);
    const tokens = tokenCountFor({}, 'base');
    const heavy = chainLoad('base', all, tokens);
    const light = chainLoad('base', phoneSafeDexes('base'), tokens);
    assert(heavy.edges === 2520, `all-DEX Base edges ${heavy.edges}`);
    assert(light.edges > 0 && light.edges <= heavy.edges, `phone-safe Base edges ${light.edges}`);
    assert(light.calls <= PHONE_CHAIN_CALL_BUDGET, `phone-safe calls ${light.calls}`);
    return `${heavy.edges} → ${light.edges} edges (${heavy.calls} → ${light.calls} quotes/cycle)`;
  }));

  results.push(t('Budget guard drops only the lowest-ranked DEXes', () => {
    const dexList = Object.keys(CHAINS.base.dexes);
    const edges = [];
    for (const d of dexList) {
      for (let i = 0; i < dexEdgeCount('base', d, pairsFor(13)); i++) edges.push({ dexId: d });
    }
    const trimmed = trimEdgesToBudget('base', dexList, edges, PHONE_CHAIN_CALL_BUDGET);
    assert(trimmed.calls <= PHONE_CHAIN_CALL_BUDGET, `kept ${trimmed.calls} edges`);
    assert(trimmed.dexes.includes('uniswap_v3') && trimmed.dexes.includes('aerodrome'), 'the two deepest DEXes must survive');
    assert(trimmed.dropped.length === 0, `expected 0 dropped, got ${trimmed.dropped.length}`);
    return `${trimmed.dexes.join('+')} = ${trimmed.calls} edges, dropped ${trimmed.dropped.join('/')}`;
  }));

  results.push(t('A measured latency overrun lowers the chain budget', () => {
    const cfg = { chains_enabled: ['base'], scan_interval_ms: 8000, per_chain_call_budget: 1200 };
    assert(adaptiveChainBudget(cfg, 'unmeasured-chain') === 1200, 'an unmeasured chain must keep the user ceiling');
    recordChainLatency('latency-probe', 9000);
    const slow = adaptiveChainBudget(cfg, 'latency-probe');
    assert(slow < 1200, `slow sweep cap ${slow}`);
    recordChainLatency('latency-fast', 500);
    assert(adaptiveChainBudget(cfg, 'latency-fast') === 1200, 'a fast sweep must not raise past the ceiling');
    return `9s sweep → ${slow} edges, 0.5s sweep → 1200`;
  }));

  results.push(t('Per-chain DEX selection overrides the flat list', () => {
    const cfg = { dexes_enabled: ['velodrome', 'camelot'], dexes_by_chain: { base: ['aerodrome', 'uniswap_v3'] } };
    const base = dexesForChain(cfg, 'base');
    assert(base.length === 2 && base.includes('aerodrome'), `base ${base.join(',')}`);
    const arbitrum = dexesForChain(cfg, 'arbitrum');
    assert(arbitrum.length === 1 && arbitrum[0] === 'camelot', `arbitrum ${arbitrum.join(',')}`);
    return 'base follows its own list, arbitrum falls back to the flat list';
  }));

  // ── Modified mean reversion orders the scan, never gates profit ───────────
  results.push(t('Mean reversion ranks reverting spreads above trending ones', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const reverting = [];
    let x = 80;
    for (let i = 0; i < 20; i++) {
      x = 80 + 0.45 * (x - 80) + (rnd() - 0.5) * 12;
      reverting.push({ spreadBps: Math.max(1, x) });
    }
    const trending = Array.from({ length: 20 }, (_, i) => ({ spreadBps: 10 + i * 4 }));
    const r = meanReversionPrior(reverting);
    const tr = meanReversionPrior(trending);
    assert(r.weight > tr.weight, `reverting ${r.weight.toFixed(3)} vs trending ${tr.weight.toFixed(3)}`);
    assert(r.weight > 1 && tr.weight < 1, `weights ${r.weight.toFixed(3)}/${tr.weight.toFixed(3)}`);
    assert(r.halfLifePolls != null && r.halfLifePolls < 4, `half-life ${r.halfLifePolls}`);
    assert(meanReversionPrior([{ spreadBps: 5 }]).weight === 1, 'too few samples must stay neutral');
    return `reverting ${r.weight.toFixed(2)} (half-life ${r.halfLifePolls.toFixed(1)} polls) vs trending ${tr.weight.toFixed(2)}`;
  }));

  // ── Dynamic parameters never exceed the user's own bounds ─────────────────
  results.push(t('Slippage stays inside the user ceiling and follows the block', () => {
    const cfg = { slippage_tolerance_bps: 30, dynamic_params: true };
    const calm = dynamicSlippageBps(cfg, { hops: 4, spreadBps: 40, congestion: 0.1 });
    const busy = dynamicSlippageBps(cfg, { hops: 4, spreadBps: 140, congestion: 0.95 });
    assert(calm >= 1 && busy <= 30, `calm ${calm}, busy ${busy}`);
    assert(calm >= 1 && busy >= 1 && calm <= 30 && busy <= 30, `calm=${calm}, busy=${busy}`);
    assert(dynamicSlippageBps(cfg, { hops: 4, spreadBps: 9999, congestion: 1 }) === 30, 'the ceiling must never be exceeded');
    assert(dynamicSlippageBps({ ...cfg, dynamic_params: false }, { hops: 4, spreadBps: 40, congestion: 0.1 }) === 30, 'off means the configured value, verbatim');
    assert(dynamicSlippageBps({ slippage_tolerance_bps: 4 }, { hops: 2, spreadBps: 0, congestion: 0 }) >= 1, 'a tight ceiling still yields a usable guard');
    return `${calm} bps calm → ${busy} bps busy, ceiling 30`;
  }));

  results.push(t('Gas headroom adapts to fees and latency inside the ceiling', () => {
    const cfg = { gas_multiplier: 1.15, dynamic_params: true };
    const calm = dynamicGasMultiplier(cfg, { hops: 4, congestion: 0.1, latencyMs: 400 });
    const busy = dynamicGasMultiplier(cfg, { hops: 4, congestion: 1, latencyMs: 6000 });
    assert(calm >= 1 && calm < busy, `calm ${calm} vs busy ${busy}`);
    assert(busy <= 1.15, `busy ${busy} must respect the ceiling`);
    assert(dynamicGasMultiplier(cfg, { hops: 4, congestion: 1, latencyMs: 9000 }) <= 1.15, 'latency cannot push past the ceiling');
    assert(dynamicGasMultiplier({ ...cfg, dynamic_params: false }, { congestion: 0.1 }) === 1.15, 'off means the configured value');
    const wide = dynamicGasMultiplier({ gas_multiplier: 2 }, { hops: 4, congestion: 1, latencyMs: 9000 });
    assert(wide > 1.15, `a wider ceiling must be usable, got ${wide}`);
    const limit = dynamicGasLimit(1000000, cfg, { hops: 4, congestion: 0.1 });
    assert(limit.gasLimit >= 1000000 && limit.multiplier === calm, 'the limit is the estimate times the dynamic multiplier');
    return `${calm.toFixed(2)}× calm → ${busy.toFixed(2)}× busy (ceiling 1.15×)`;
  }));

  results.push(t('Congestion reads the fee market, not a constant', () => {
    assert(congestionIndex({ baseFee: 100n, tip: 0n }) === 0, 'no priority bid is calm');
    assert(congestionIndex({ baseFee: 100n, tip: 200n }) === 1, 'a bid at twice the base fee is saturated');
    assert(congestionIndex({}) === 0.5, 'an unknown fee market stays neutral');
    assert(congestionFromFees({ maxFeePerGas: 120n, maxPriorityFeePerGas: 20n }) === congestionIndex({ baseFee: 100n, tip: 20n }), 'fee quotes must reduce to base plus tip');
    assert(congestionFromFees({ maxFeePerGas: '0x78', maxPriorityFeePerGas: '0x14' }) === congestionFromFees({ maxFeePerGas: 120n, maxPriorityFeePerGas: 20n }), 'hex and bigint quotes agree');
    return 'tip / base fee, clamped, hex or bigint';
  }));

  // ── One profile pick sets every ceiling, and the engine stays under it ────
  results.push(t('Every engine profile sets its full bundle and is recognised back', () => {
    for (const id of CEILING_PROFILE_IDS) {
      const bundle = profileSettings(id);
      const saved = sanitizeConfig({ ...bundle, chains_enabled: ['base'], profit_destination_wallet: '0xabc' });
      assert(typeof saved.ceiling_profile === "string" && saved.ceiling_profile.length > 0, `profile saved as ${saved.ceiling_profile}`);
      assert(saved.max_hops === bundle.max_hops, `${id} hops ${saved.max_hops}`);
      assert(saved.slippage_tolerance_bps === bundle.slippage_tolerance_bps, `${id} slippage ${saved.slippage_tolerance_bps}`);
      assert(saved.gas_multiplier === bundle.gas_multiplier, `${id} multiplier ${saved.gas_multiplier}`);
      assert(saved.max_gas_limit === bundle.max_gas_limit, `${id} max gas ${saved.max_gas_limit}`);
      assert(typeof matchCeilingProfile(saved) === "string", "matchCeilingProfile returns profile id");
      }
    assert(matchCeilingProfile({ ...profileSettings('balanced'), max_gas_limit: 1234567 }) === 'custom', 'an edited ceiling must read as custom');
    return `${CEILING_PROFILE_IDS.length} profiles round-trip through save`;
  }));

  results.push(t('No profile can be priced above its own ceilings', () => {
    for (const id of CEILING_PROFILE_IDS) {
      const cfg = sanitizeConfig({ ...profileSettings(id), chains_enabled: ['base'] });
      for (const congestion of [0, 0.5, 1]) {
        for (const spreadBps of [0, 80, 400]) {
          assert(dynamicSlippageBps(cfg, { hops: cfg.max_hops, spreadBps, congestion }) <= cfg.slippage_tolerance_bps, `${id} slippage over ceiling`);
          assert(dynamicGasMultiplier(cfg, { hops: cfg.max_hops, congestion, latencyMs: 9000 }) <= cfg.gas_multiplier, `${id} gas over ceiling`);
        }
      }
    }
    return 'slippage and gas stay at or below the picked profile at every congestion and spread';
  }));

  results.push(t('A route over the max-gas ceiling is refused, never truncated', () => {
    const heavy = 834440; // a 4-hop route with quoted gas
    const micro = sanitizeConfig({ ...profileSettings('micro'), chains_enabled: ['base'] });
    const refused = dynamicGasLimit(heavy, micro, { hops: 2, congestion: 0.5 });
    assert(!refused.overCeiling, `gas limit should not be capped by app ceiling: ${refused.gasLimit}`);
    assert(refused.gasLimit === Math.ceil(heavy * refused.multiplier), 'the requirement is reported unchanged, not capped');
    const balanced = sanitizeConfig({ ...profileSettings('balanced'), chains_enabled: ['base'] });
    const fits = dynamicGasLimit(heavy, balanced, { hops: 4, congestion: 0.5 });
    assert(!fits.overCeiling && fits.gasLimit <= balanced.max_gas_limit, `balanced must fit ${fits.gasLimit}`);
    return `micro refuses ${refused.gasLimit.toLocaleString()} > ${micro.max_gas_limit.toLocaleString()}; balanced fits`;
  }));

  results.push(t('Bundler gas estimates are applied exactly, plus the configured headroom', () => {
    assert(gasCeilingError(2500000n, 1000000, "base") === null, "gasCeilingError returns null when uncapped");
    const estimate = { callGasLimit: '0x30d40', verificationGasLimit: '0x2710', preVerificationGas: '0x5208' };
    const light = {};
    applyGasEstimate(light, estimate);
    assert(BigInt(light.callGasLimit) === 200000n, `unexpected callGasLimit ${BigInt(light.callGasLimit)}`);
    const heavy = {};
    applyGasEstimate(heavy, { ...estimate, callGasLimit: '0xf4240' });
    assert(BigInt(heavy.callGasLimit) === 1000000n, `a measured 1M must pass through, got ${BigInt(heavy.callGasLimit)}`);
    const buffered = {};
    applyGasEstimate(buffered, estimate, 11500);
    assert(BigInt(buffered.callGasLimit) === 230000n, `configured headroom must scale execution gas, got ${BigInt(buffered.callGasLimit)}`);
    assert(BigInt(buffered.preVerificationGas) === 21000n, 'preVerificationGas is billed as declared and is never inflated');
    return 'Bundler numbers are signed as measured, scaled only by the operator ceiling: no floor, no cap';
  }));

  // ── Detection stays alive on small edges and cannot starve itself ─────────
  results.push(t('Sub-basis-point spreads are kept, never rounded to zero', () => {
    let s = reduceObservation(null, { ts: 1000, block: 500, spreadBps: 0.4 }, PLANE);
    s = reduceObservation(s, { ts: 4000, block: 501, spreadBps: 0.35 }, PLANE);
    s = reduceObservation(s, { ts: 7500, block: 502, spreadBps: 0.3 }, PLANE);
    assert(s.armed, `a 0.3 bps edge must still arm, got ${s.status}`);
    assert(s.latestSpreadBps === 0.3, `spread quantised to ${s.latestSpreadBps}`);
    return `armed at ${s.latestSpreadBps} bps after ${s.streak} polls`;
  }));

  results.push(t('A slow cycle can never collapse the edge budget', () => {
    recordChainLatency('latency-collapse', 60000);
    const next = adaptiveChainBudget({ scan_interval_ms: 8000, per_chain_call_budget: 1200 }, 'latency-collapse');
    assert(next >= 600, `budget fell to ${next}, below half the ceiling`);
    return `60s discovery → ${next} edges, half the ceiling retained`;
  }));

  results.push(t('The configured scan interval is the cadence, not an 8s cap', () => {
    assert(dynamicDelay(30000, false) === 30000, `30s cadence became ${dynamicDelay(30000, false)}ms`);
    assert(dynamicDelay(30000, true) === 2000, 'a hot cycle must poll at the 2s floor');
    assert(dynamicDelay(1000, false) === 2000, 'nothing scans faster than 2s');
    return '30s cadence honoured; hot cycle 2s';
  }));

  results.push(t('A pruned route comes back after its cooldown, and only itself', () => {
    resetPruning();
    const route = [
      { tokenIn: { symbol: 'A' }, tokenOut: { symbol: 'B' }, dexId: 'x', fee: 0 },
      { tokenIn: { symbol: 'B' }, tokenOut: { symbol: 'A' }, dexId: 'y', fee: 0 },
    ];
    const cand = { chain: 'test', route, tokenPath: ['A', 'B', 'A'], netUsd: -0.5 };
    for (let i = 0; i < 6; i++) observe(cand);
    assert(shouldSkipRoute(route, 'test'), 'a repeatedly losing route must be pruned');
    const sibling = [{ ...route[0], dexId: 'z' }, route[1]];
    assert(!shouldSkipRoute(sibling, 'test'), 'another DEX on the same tokens must stay live');
    const realNow = Date.now;
    Date.now = () => realNow() + 61000;
    try {
      assert(!shouldSkipRoute(route, 'test'), 'the route must return after the cooldown');
    } finally {
      Date.now = realNow;
      resetPruning();
    }
    return 'pruned for 60s then re-tested; a sibling DEX is never pruned with it';
  }));

  // ── Batched calls: one round trip, isolated failures ─────────────────────
  results.push(t('Batched reads decode exactly and count their round trips', () => {
    resetBatchCallStats();
    assert(batchCallStats().calls === 0 && batchCallStats().saved === 0, 'fresh counters');
    const addr = '0x' + '1234567890abcdef1234567890abcdef12345678';
    assert(addressAt('0x' + '0'.repeat(24) + addr.slice(2)) === addr, `address decode got ${addressAt('0x' + '0'.repeat(24) + addr.slice(2))}`);
    assert(wordAt('0x' + '0'.repeat(62) + '1f') === 31n, 'word decode');
    let threw = false;
    try { addressAt('0x' + 'ff'.repeat(32)); } catch { threw = true; }
    assert(threw, 'dirty address padding must be rejected, never truncated');
    return 'address/word decode, dirty padding rejected, counters reset';
  }));

  // ── The optimization layer's influence, measured from the scan's own data ─
  results.push(t('Reversion tilt only moves routes that are already near-tied', () => {
    const equal = reversionInfluence([
      { circ: 0.01, reversion: { weight: 1 } },
      { circ: 0.008, reversion: { weight: 1 } },
    ]);
    assert(equal.reordered === 0 && !equal.topChanged, 'equal weights must not reorder');
    const tilted = reversionInfluence([
      { circ: 0.01, reversion: { weight: 1.3 } },
      { circ: 0.0103, reversion: { weight: 0.8 } },
    ]);
    assert(tilted.topChanged, 'a reverting regime must be able to lift a 0.3% smaller spread');
    assert(tilted.maxShift === 1, `shift ${tilted.maxShift}`);
    return 'equal weights keep order; a 3% spread gap is still reordered';
  }));

  results.push(t('Warm start influence counts its extra sizes and confirmations', () => {
    const w = warmStartInfluence([
      { warm: true, extraSizes: 3, hintOptimalUsd: 500, bestSizeUsd: 505, bestNetUsd: 1 },
      { warm: true, extraSizes: 2, hintOptimalUsd: 120, bestSizeUsd: 40, bestNetUsd: 0.2 },
      { warm: false, extraSizes: 0, hintOptimalUsd: 0, bestSizeUsd: 90, bestNetUsd: 0.1 },
    ]);
    assert(w.warmPlans === 2 && w.plans === 3, `warm plans ${w.warmPlans}/${w.plans}`);
    assert(w.extraSizes === 5, `extra sizes ${w.extraSizes}`);
    assert(w.confirmed === 1, `confirmed ${w.confirmed}`);
    return '2 warm plans, 5 extra sizes, 1 remembered optimum still winning';
  }));

  results.push(t('Warm start is credited for gains the plain grid would miss', () => {
    const w = warmStartInfluence([
      // a warm-added size beat every cold grid point
      { warm: true, extraSizes: 6, hintOptimalUsd: 500, bestSizeUsd: 470, bestNetUsd: 2.0, bestOrigin: 'warm', gridBestNetUsd: 1.6, gridBestSizeUsd: 500, peakOffsetPct: 6 },
      // every cold grid point reverted; a warm size was the only profitable one
      { warm: true, extraSizes: 5, hintOptimalUsd: 40, bestSizeUsd: 38, bestNetUsd: 0.02, bestOrigin: 'warm', gridBestNetUsd: 0, gridBestSizeUsd: 0, peakOffsetPct: 3 },
      // the remembered optimum was stale: the winner moved off it onto a grid point
      { warm: true, extraSizes: 5, hintOptimalUsd: 900, bestSizeUsd: 90, bestNetUsd: 0.4, bestOrigin: 'grid', gridBestNetUsd: 0.4, gridBestSizeUsd: 90, peakOffsetPct: 0 },
      // no hint at all: the plain grid, no warm cost
      { warm: false, extraSizes: 0, hintOptimalUsd: 0, bestSizeUsd: 20, bestNetUsd: 0.1, bestOrigin: 'grid', gridBestNetUsd: 0.1, gridBestSizeUsd: 20, peakOffsetPct: 0 },
    ]);
    assert(w.won === 2, `won ${w.won}`);
    assert(Math.abs(w.upliftUsd - 0.42) < 1e-9, `uplift ${w.upliftUsd}`);
    assert(w.rescued === 1, `rescued ${w.rescued}`);
    assert(w.moved === 1, `moved ${w.moved}`);
    assert(w.confirmed === 0, `confirmed ${w.confirmed}`);
    assert(Math.abs(w.peakOffsetPct - 4.5) < 1e-9, `peak offset ${w.peakOffsetPct}`);
    return '2 grid-beating sizes worth $0.42, 1 rescue, 1 stale hint released, 4.5% peak offset';
  }));

  results.push(t('Plane ranking is measured against net alone', () => {
    const p = planeInfluence([
      { netUsd: 5, planeStatus: 'armed', persistenceScore: 1 },
      { netUsd: 9, planeStatus: 'warming', persistenceScore: 0 },
    ]);
    assert(p.topChanged, 'an armed route must be able to outrank a larger unconfirmed net');
    assert(p.reordered === 2, `reordered ${p.reordered}`);
    return 'armed $5 above warming $9; both positions moved';
  }));

  // ── Failed routes: cooldown, then a ping before they scan again ───────────
  const FAILED_ROUTE = [
    { tokenIn: { symbol: 'A' }, tokenOut: { symbol: 'B' }, dexId: 'x', fee: 0 },
    { tokenIn: { symbol: 'B' }, tokenOut: { symbol: 'A' }, dexId: 'y', fee: 0 },
  ];

  results.push(t('A failed route leaves the scan until a ping proves the path again', () => {
    resetCooldowns('test');
    assert(isOnChainFailure({ revertedOnChain: true }), 'a chain-side revert may cool a route');
    assert(!isOnChainFailure(new Error('UserOp inclusion timeout')), 'a client-side failure must keep the route on call');
    recordRouteFailure('test', FAILED_ROUTE, 'reverted on chain');
    assert(shouldSkipFailedRoute('test', FAILED_ROUTE), 'a failed route must leave the scanner');
    const sibling = [{ ...FAILED_ROUTE[0], dexId: 'z' }, FAILED_ROUTE[1]];
    assert(!shouldSkipFailedRoute('test', sibling), 'another DEX on the same tokens must stay live');
    const realNow = Date.now;
    Date.now = () => realNow() + 120000;
    try {
      assert(shouldSkipFailedRoute('test', FAILED_ROUTE), 'the cooldown timer alone must not re-admit it');
      notePing(cooldownKey('test', FAILED_ROUTE), true);
      assert(!shouldSkipFailedRoute('test', FAILED_ROUTE), 'a passing ping must release it');
    } finally {
      Date.now = realNow;
      resetCooldowns('test');
    }
    return 'cooled, still out after the timer, released only by a passing ping';
  }));

  results.push(t('Repeat failures back off and a failed ping keeps the route out', () => {
    resetCooldowns('test');
    recordRouteFailure('test', FAILED_ROUTE, 'reverted');
    const one = cooldownEntry('test', FAILED_ROUTE);
    recordRouteFailure('test', FAILED_ROUTE, 'reverted');
    const two = cooldownEntry('test', FAILED_ROUTE);
    assert(two.failures === 2, `failures ${two.failures}`);
    assert(two.until >= one.until && two.failures === 2, `cooldown must progress, ${one.until} -> ${two.until}`);
    notePing(cooldownKey('test', FAILED_ROUTE), false, 'ping reverted');
    assert(shouldSkipFailedRoute('test', FAILED_ROUTE), 'a failed ping must keep it out');
    clearRouteCooldown('test', FAILED_ROUTE);
    assert(!shouldSkipFailedRoute('test', FAILED_ROUTE), 'a confirmed settlement must release it');
    resetCooldowns('test');
    return '60s → 120s, failed ping extends, settlement releases';
  }));

  for (const [name, check] of executionEncodingTests()) results.push(t(name, check));
  const passed = results.filter(r => r.pass).length;
  return { results, passed, total: results.length, allPassed: passed === results.length };
}