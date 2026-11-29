import { CHAINS, FLASH_LOAN_PROVIDERS, STRATEGY_PRESETS, DEFAULT_DEXES, DEFAULT_CONFIG, RPC_PROVIDERS } from './chainConfig';
import { EXECUTION_MODES } from './chainExecution';
import { SUPPORTED_CHAIN_IDS } from './supportedChains';
export { DEFAULT_CONFIG };

export const CONFIG_LIMITS = {
  max_hops: { min: 2, max: 4, step: 1, recommended: 3, range: '2 – 4 hops', impact: 'More hops capture more spread but add gas and pool risk.' },
  slippage_tolerance_bps: { min: 1, max: 150, step: 1, recommended: 30, range: '1 – 150 bps', impact: 'Per-hop minimum output; not a profit gate.' },
  scan_interval_ms: { min: 2000, max: 60000, step: 500, recommended: 3000, range: '2s – 60s', impact: 'How often a chain is re-quoted.' },
  gas_multiplier: { min: 1, max: 3, step: 0.05, recommended: 1.15, range: '1.0× – 3.0×', impact: 'Headroom on gas estimates.' },
  max_gas_limit: { min: 10000, max: Infinity, step: 1000, recommended: Infinity, range: '0 = no application ceiling', impact: 'No product gas ceiling; chain, RPC and bundler rules still apply.' },
  max_trade_size_usd: { min: 0, max: Infinity, step: 100, recommended: 0, range: '0 = no user cap', impact: '0 lets sizing use the available borrowable liquidity ceiling.' },
  min_trade_size_usd: { min: 0.01, max: 500, step: 0.01, recommended: 0.01, range: '0.01 – 100 USD', impact: 'Smallest notional considered by the sizing sweep.' },
  probe_size_usd: { min: 0.01, max: 1000, step: 0.10, recommended: 10, range: '0.01 – 1,000 USD', impact: 'Discovery quote size.' },
  size_grid_points: { min: 4, max: 24, step: 1, recommended: 14, range: '4 – 24 sizes', impact: 'Number of sizes quoted per route.' },
  verify_limit: { min: 8, max: 400, step: 8, recommended: 96, range: '8 – 400 loops', impact: 'Routes verified per scan.' },
  max_plans_per_chain: { min: 1, max: 40, step: 1, recommended: 12, range: '1 – 40 routes', impact: 'Routes sized per chain per cycle.' },
  price_cache_ms: { min: 0, max: 600000, step: 5000, recommended: 60000, range: '0 – 600,000 ms', impact: 'Price cache duration.' },
  dead_pool_ttl_ms: { min: 0, max: 3600000, step: 30000, recommended: 600000, range: '0 – 3,600,000 ms', impact: 'Retry interval for pools that return no quote.' },
  persistence_polls: { min: 1, max: 10, step: 1, recommended: 3, range: '1 – 10 polls', impact: 'Independent polls required to confirm a divergence.' },
  persistence_window_ms: { min: 0, max: 60000, step: 500, recommended: 6000, range: '0s – 60s', impact: 'Minimum confirmation window.' },
  persistence_retention_bps: { min: 1000, max: 10000, step: 100, recommended: 3000, range: '10% – 100%', impact: 'Opening spread retention required.' },
};

export const PROFITABLE_DEFAULTS = {
  max_hops: 4, slippage_tolerance_bps: 30, scan_interval_ms: 3000,
  gas_multiplier: 1.15, max_gas_limit: 0, persistence_polls: 3,
  persistence_window_ms: 6000, persistence_retention_bps: 6000,
  flash_loan_provider: 'balancer', auto_execute: true, dry_run_mode: false,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function sanitizeConfig(input) {
  const c = { ...input };
  c.config_name = (c.config_name || 'Default').toString();
  const validChains = SUPPORTED_CHAIN_IDS.filter(id => !!CHAINS[id]);
  c.chains_enabled = Array.isArray(c.chains_enabled) ? c.chains_enabled.filter(x => validChains.includes(x)) : [];
  if (!c.chains_enabled.length) c.chains_enabled = ['base'];
  delete c.min_profit_usd;
  delete c.max_gas_cost_usd;
  delete c.sim_candidates_per_chain;

  const sizeCap = Number(c.max_trade_size_usd);
  c.max_trade_size_usd = Number.isFinite(sizeCap) && sizeCap > 0 ? sizeCap : 0;
  const num = (v, d) => Number.isFinite(Number(v)) ? Number(v) : d;
  c.min_trade_size_usd = clamp(num(c.min_trade_size_usd, 0.01), 0.01, 500);
  c.probe_size_usd = clamp(num(c.probe_size_usd, 1.50), 0.10, 1000);
  c.size_grid_points = clamp(Math.floor(num(c.size_grid_points, 14)), 4, 24);
  c.verify_limit = clamp(Math.floor(num(c.verify_limit, 66)), 8, 400);
  c.max_plans_per_chain = clamp(Math.floor(num(c.max_plans_per_chain, 12)), 1, 40);
  c.price_cache_ms = clamp(Math.floor(num(c.price_cache_ms, 40000)), 0, 600000);
  c.dead_pool_ttl_ms = clamp(Math.floor(num(c.dead_pool_ttl_ms, 60000)), 0, 3600000);
  c.dynamic_params = c.dynamic_params !== false;
  c.max_hops = clamp(Math.floor(Number(c.max_hops) || 3), 2, 4);
  c.slippage_tolerance_bps = clamp(Math.floor(Number(c.slippage_tolerance_bps) || 30), 1, 150);
  c.scan_interval_ms = clamp(Math.floor(Number(c.scan_interval_ms) || 3000), 2000, 60000);
  c.gas_multiplier = clamp(Number(c.gas_multiplier) || 1.15, 1, 5);
  c.max_gas_limit = 0;
  c.persistence_polls = clamp(Math.floor(Number(c.persistence_polls) || 3), 1, 10);
  c.persistence_window_ms = clamp(Math.floor(Number(c.persistence_window_ms ?? 6000)), 0, 60000);
  c.persistence_retention_bps = clamp(Math.floor(Number(c.persistence_retention_bps) || 6000), 1000, 10000);
  c.flash_loan_provider = FLASH_LOAN_PROVIDERS.includes(c.flash_loan_provider) ? c.flash_loan_provider : 'balancer';
  c.gas_sponsorship_mode = 'cdp_paymaster';
  c.strategy_preset = STRATEGY_PRESETS.includes(c.strategy_preset) ? c.strategy_preset : 'custom';
  c.rpc_provider = RPC_PROVIDERS.includes(c.rpc_provider) ? c.rpc_provider : 'public';
  c.rpc_provider_key = (c.rpc_provider_key || '').toString().trim();
  c.dexes_enabled = Array.isArray(c.dexes_enabled) ? c.dexes_enabled.filter(d => DEFAULT_DEXES.includes(d)) : [];
  c.dexes_by_chain = Object.fromEntries(Object.entries(c.dexes_by_chain || {})
    .filter(([ch]) => validChains.includes(ch))
    .map(([ch, list]) => [ch, Array.isArray(list) ? list.filter(d => !!CHAINS[ch].dexes[d]) : []]));
  const chainBudget = Number(c.per_chain_call_budget ?? 1200);
  c.per_chain_call_budget = Number.isFinite(chainBudget) && chainBudget > 0 ? Math.min(20000, Math.floor(chainBudget)) : 0;
  c.token_whitelist = Array.isArray(c.token_whitelist) ? c.token_whitelist : [];
  c.token_blacklist = Array.isArray(c.token_blacklist) ? c.token_blacklist : [];
  c.auto_execute = !!c.auto_execute;
  c.dry_run_mode = c.dry_run_mode !== false;
  c.is_active = c.is_active !== false;
  c.rpc_urls = Object.fromEntries(validChains.map(ch => [ch, c.rpc_urls?.[ch]?.trim() || CHAINS[ch].rpcDefault]));
  c.ws_rpc_urls = Object.fromEntries(validChains.map(ch => [ch, c.ws_rpc_urls?.[ch] || '']));
  c.executor_contracts = Object.fromEntries(validChains.map(ch => [ch, c.executor_contracts?.[ch] || '']));
  c.executor_launch_registry = c.executor_launch_registry || {};
  c.profit_destination_wallet = (c.profit_destination_wallet || '').trim();
  c.cdp_project_id = (c.cdp_project_id || '').toString().trim();
  c.cdp_client_api_key = (c.cdp_client_api_key || '').toString().trim();
  c.cdp_policy_id = (c.cdp_policy_id || '').toString().trim();
  c.cdp_allowlist_confirmations = Object.fromEntries(Object.entries(c.cdp_allowlist_confirmations || {}).filter(([ch]) => validChains.includes(ch)));
  const urls = Object.fromEntries(validChains.map(ch => [ch, typeof c.cdp_paymaster_urls?.[ch] === 'string' ? c.cdp_paymaster_urls[ch].trim() : '']));
  if (!urls.base) urls.base = (c.cdp_paymaster_url || '').trim();
  c.cdp_paymaster_urls = urls;
  c.cdp_paymaster_url = urls.base || '';
  c.chain_execution_modes = Object.fromEntries(Object.entries(c.chain_execution_modes || {}).filter(([ch, mode]) => validChains.includes(ch) && EXECUTION_MODES.includes(mode)));
  c.signer_keystore = c.signer_keystore || '';
  c.executor_abi = c.executor_abi || '';
  c.custom_tokens = Object.fromEntries(validChains.map(ch => [ch, Array.isArray(c.custom_tokens?.[ch]) ? c.custom_tokens[ch] : []]));
  return c;
}

export function computeCostModel(config = {}) {
  const flashFeeBps = config.flash_loan_provider === 'aave_v3' ? 5 : 0;
  const slipBps = Number(config.slippage_tolerance_bps) || 0;
  return { sponsored: true, flashFeeBps, slipBps, gasUsd: 0, costBps: flashFeeBps + slipBps, floor: 0, reachable: true, note: 'Any above: "0.01" usd positive tradable net is executable. Gas never enters the net.' };
}
