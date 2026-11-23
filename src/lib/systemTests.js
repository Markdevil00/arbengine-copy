// Deterministic assertions against the shipped engine code — not a mock.
// Every test imports the real module the scanner uses, so a regression in the
// economics, the guardrails or the cycle graph fails here first.
import { sanitizeConfig, computeGuardrails } from './configLimits';
import { netEconomics, isSponsored, classify } from './simulate';
import { enumerateCycles, circulation } from './graph';
import { estimateGasForRoute, txBytes } from './gas';
import { hasSponsor, cdpUrlFor, cdpProjectId, CDP_ENTITY_ID_LIVE } from './freeTier';
import executionEncodingTests from '@/lib/executionEncodingTests';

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
  min_profit_usd: 0.05,
  max_gas_cost_usd: 2,
  max_trade_size_usd: 250000,
};

export function runSystemTests() {
  const results = [];

  // ── Economics: gas must never touch a sponsored trade ─────────────────────
  results.push(t('Sponsored net excludes gas entirely', () => {
    const e = netEconomics({ grossUsd: 1.0, flashFeeUsd: 0.0, gasUsd: 0.42, sponsored: true });
    assert(e.gasUsd === 0, `gasUsd should be 0, got ${e.gasUsd}`);
    assert(near(e.netUsd, 1.0), `netUsd should be 1.0, got ${e.netUsd}`);
    return 'gross $1.00 − fee $0.00 = $1.00 (gas $0.42 ignored)';
  }));

  results.push(t('Unsponsored net still deducts gas', () => {
    const e = netEconomics({ grossUsd: 1.0, flashFeeUsd: 0.1, gasUsd: 0.42, sponsored: false });
    assert(near(e.netUsd, 0.48), `expected 0.48, got ${e.netUsd}`);
    return '$1.00 − $0.10 − $0.42 = $0.48';
  }));

  results.push(t('A sponsored trade is never gas-bound', () => {
    const cfg = { ...SPONSORED, max_gas_cost_usd: 0.01 };
    const status = classify(0.02, 1.0, 0, cfg);
    assert(status === 'below_threshold', `expected below_threshold, got ${status}`);
    return 'gross-positive, net under floor → below_threshold';
  }));

  // ── Sponsorship resolution is per chain ──────────────────────────────────
  results.push(t('Sponsorship resolves per chain', () => {
    assert(isSponsored('base', SPONSORED), 'base should be sponsored');
    assert(!isSponsored('arbitrum', SPONSORED), 'arbitrum has no endpoint and must not be sponsored');
    const both = { ...SPONSORED, cdp_paymaster_urls: { base: 'a', arbitrum: 'b' } };
    assert(hasSponsor('arbitrum', both), 'a chain with its own endpoint is sponsored');
    assert(cdpUrlFor('arbitrum', both) === 'b', 'per-chain endpoints must resolve');
    const cleaned = sanitizeConfig({ ...both, chains_enabled: ['base', 'arbitrum'], chain_execution_modes: { arbitrum: 'bridged' }, cdp_allowlist_confirmations: { base: { sender: 'base' }, arbitrum: { sender: 'remote' } } });
    assert(Object.keys(cleaned.cdp_paymaster_urls).length === 2, 'per-chain endpoints must be kept');
    assert(Object.keys(cleaned.cdp_allowlist_confirmations).length === 2, 'per-chain confirmations must be kept');
    assert(cleaned.chain_execution_modes.arbitrum === 'bridged', 'bridged mode must persist');
    const paused = { ...cleaned, chain_execution_modes: { arbitrum: 'scan_only' } };
    assert(!hasSponsor('arbitrum', paused), 'scan-only chains must never count as sponsored');
    return 'any chain with an endpoint is sponsored; scan-only never is';
  }));

  results.push(t('CDP project id falls back to the live entity', () => {
    assert(cdpProjectId({}) === CDP_ENTITY_ID_LIVE, 'fallback should be the live entity id');
    assert(cdpProjectId({ cdp_project_id: 'abc' }) === 'abc', 'explicit id should win');
    return 'explicit id wins, live entity used otherwise';
  }));

  results.push(t('Missing per-chain URL falls back to the legacy URL', () => {
    const cfg = { cdp_paymaster_url: 'legacy-url' };
    assert(cdpUrlFor('base', cfg) === 'legacy-url', 'legacy fallback missing');
    return 'legacy URL reused';
  }));

  // ── Guardrails ───────────────────────────────────────────────────────────
  results.push(t('Guardrails exclude gas when sponsored', () => {
    const g = computeGuardrails(SPONSORED);
    assert(g.sponsored, 'guardrails should be sponsored');
    assert(g.gasUsd === 0, `gasUsd must be 0, got ${g.gasUsd}`);
    assert(near(g.minimumViableUsd, 0.003), `min viable should be 0.003, got ${g.minimumViableUsd}`);
    assert(g.reachable, 'a $0.05 floor must be reachable');
    return 'cost 30 bps, minimum viable $0.003, floor reachable';
  }));

  results.push(t('Free flash provider costs nothing', () => {
    const g = computeGuardrails({ ...SPONSORED, flash_loan_provider: 'balancer' });
    assert(g.flashFeeBps === 0, 'Balancer fee must be 0 bps');
    const a = computeGuardrails({ ...SPONSORED, flash_loan_provider: 'aave_v3' });
    assert(a.flashFeeBps === 5, 'Aave fee must be 5 bps');
    return 'balancer 0 bps, aave_v3 5 bps';
  }));

  results.push(t('Config clamping rejects unsafe values', () => {
    const c = sanitizeConfig({ min_profit_usd: 999, max_hops: 9, scan_interval_ms: 100, chains_enabled: [] });
    assert(c.min_profit_usd === 50, `min_profit clamp failed: ${c.min_profit_usd}`);
    assert(c.max_hops === 4, `max_hops clamp failed: ${c.max_hops}`);
    assert(c.scan_interval_ms === 2000, `interval clamp failed: ${c.scan_interval_ms}`);
    assert(c.chains_enabled.length === 1 && c.chains_enabled[0] === 'base', 'empty chains must fall back to base');
    return 'profit 999→50, hops 9→4, interval 100→2000';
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

  // ── Gas units still exist for tx building ────────────────────────────────
  results.push(t('Gas units grow with hop count', () => {
    const step = { edge: { tokenKind: 'v2' }, gas: 0 };
    const g2 = estimateGasForRoute([step, step], 'balancer');
    const g4 = estimateGasForRoute([step, step, step, step], 'balancer');
    assert(g4 > g2, `4 hops (${g4}) must cost more gas than 2 (${g2})`);
    assert(txBytes(4) > txBytes(2), 'tx size must grow with hops');
    return `2 hops ${g2.toLocaleString()} → 4 hops ${g4.toLocaleString()}`;
  }));

  for (const [name, check] of executionEncodingTests()) results.push(t(name, check));
  const passed = results.filter(r => r.pass).length;
  return { results, passed, total: results.length, allPassed: passed === results.length };
}