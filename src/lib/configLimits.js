import { CHAINS, FLASH_LOAN_PROVIDERS, STRATEGY_PRESETS, DEFAULT_DEXES, DEFAULT_CONFIG, RPC_PROVIDERS } from './chainConfig';
import { EXECUTION_MODES } from './chainExecution';
import { matchCeilingProfile } from './ceilingProfiles';
export { DEFAULT_CONFIG };

// Every knob the engine reads, with the range the schema accepts. There is deliberately
// no minimum-profit floor, no gas-cost ceiling and no daily cap: a trade is executed when
// its exact net is positive. The limits left are physical (hop count, chain bounds),
// confirmation timing on the settlement plane, and the user's own ceilings.
export const CONFIG_LIMITS = {
  max_hops: {
    min: 2, max: 4, step: 1, recommended: 4, range: '2 – 4 hops',
    impact: 'More hops capture more spread but add gas and pool risk. 4 is the widest the executor encodes.',
  },
  slippage_tolerance_bps: {
    min: 1, max: 150, step: 1, recommended: 30, range: '1 – 150 bps',
    impact: 'Per-hop minimum output. Protects the atomic swap leg; it is not a profit gate.',
  },
  scan_interval_ms: {
    min: 2000, max: 60000, step: 500, recommended: 3000, range: '2s – 60s',
    impact: 'How often a chain is re-quoted. The settlement plane needs consecutive polls, so this is also the confirmation cadence.',
  },
  gas_multiplier: {
    min: 1.0, max: 3.0, step: 0.05, recommended: 1.15, range: '1.0× – 3.0×',
    impact: 'Headroom on the gas estimate for reporting and the direct-EOA path. It never changes a sponsored trade net.',
  },
  max_gas_limit: {
    min: 100000, max: 5000000, step: 50000, recommended: 1000000, range: '100k – 5M gas',
    impact: 'Gas units one trade may reserve. A route that needs more is not sent, so this caps how heavy a route the engine will take.',
  },
  max_trade_size_usd: {
    min: 0, max: Infinity, step: 100, recommended: 0, range: '0 = no cap',
    impact: 'Your own ceiling on the flash-loaned notional. 0 lets the sweep run to the pool liquidity ceiling; any other value caps it. The app imposes no maximum.',
  },
  min_trade_size_usd: {
    min: 0.01, max: 100, step: 0.01, recommended: 0.01, range: '0.01 – 100 USD',
    impact: 'Smallest notional the size sweep quotes. The grid runs from here up to the pool liquidity ceiling, so a few cents of borrowable liquidity is still scanned, sized and traded.',
  },
  probe_size_usd: {
    min: 0.01, max: 1000, step: 1, recommended: 10, range: '0.01 – 1,000 USD',
    impact: 'Size of the discovery quote on every pool. A larger probe reads price impact better on deep pools; a smaller one keeps thin pools answering.',
  },
  size_grid_points: {
    min: 4, max: 24, step: 1, recommended: 14, range: '4 – 24 sizes',
    impact: 'How many sizes the sweep quotes per route. More points find a sharper profit peak and larger captures, at the cost of extra quotes.',
  },
  verify_limit: {
    min: 8, max: 400, step: 8, recommended: 96, range: '8 – 400 loops',
    impact: 'Loops chained hop by hop each cycle. Higher coverage costs RPC calls; the settlement plane still decides what executes.',
  },
  max_plans_per_chain: {
    min: 1, max: 40, step: 1, recommended: 12, range: '1 – 40 routes',
    impact: 'Routes sized per chain per cycle. The rest keep being observed and can arm on a later cycle.',
  },
  price_cache_ms: {
    min: 0, max: 600000, step: 5000, recommended: 60000, range: '0 – 600,000 ms',
    impact: 'How long a price sweep is reused inside the same block. 0 re-probes every cycle; a longer window saves RPC calls.',
  },
  dead_pool_ttl_ms: {
    min: 0, max: 3600000, step: 30000, recommended: 600000, range: '0 – 3,600,000 ms',
    impact: 'How long a pool that quoted nothing is skipped. 0 re-quotes every pool every cycle.',
  },
  persistence_polls: {
    min: 1, max: 10, step: 1, recommended: 3, range: '1 – 10 polls',
    impact: 'Independent polls a divergence must survive before the route is sized and made executable.',
  },
  persistence_window_ms: {
    min: 0, max: 60000, step: 500, recommended: 6000, range: '0s – 60s',
    impact: 'Minimum wall-clock confirmation window. Together with the poll count this sizes the decision window to your hardware latency.',
  },
  persistence_retention_bps: {
    min: 1000, max: 10000, step: 100, recommended: 6000, range: '10% – 100%',
    impact: 'Share of the opening spread that must survive each poll. A sudden decay ends the run instead of inheriting its persistence.',
  },
};

// A configuration that actually settles: no artificial floor, a decision window larger
// than mobile RPC latency, and enough confirmation to filter single-block noise.
export const PROFITABLE_DEFAULTS = {
  max_hops: 4,
  slippage_tolerance_bps: 30,
  scan_interval_ms: 3000,
  gas_multiplier: 1.15,
  persistence_polls: 3,
  persistence_window_ms: 6000,
  persistence_retention_bps: 6000,
  flash_loan_provider: 'balancer',
  auto_execute: true,
  dry_run_mode: false,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function sanitizeConfig(input) {
  const c = { ...input };
  c.config_name = (c.config_name || 'Default').toString();
  const validChains = Object.keys(CHAINS);
  c.chains_enabled = Array.isArray(c.chains_enabled)
    ? c.chains_enabled.filter(x => validChains.includes(x))
    : [];
  if (c.chains_enabled.length === 0) c.chains_enabled = ['base'];
  // Legacy profit floors are removed, not clamped: an old saved config cannot re-impose
  // a threshold on the engine.
  delete c.min_profit_usd;
  delete c.max_gas_cost_usd;
  delete c.sim_candidates_per_chain;
  // The user's own trade-size ceiling is a setting, not a guardrail: 0 means no cap beyond
  // pool liquidity, and any positive value the user chooses is accepted unchanged.
  const sizeCap = Number(c.max_trade_size_usd);
  c.max_trade_size_usd = Number.isFinite(sizeCap) && sizeCap > 0 ? sizeCap : 0;
  // Scan and sizing budgets. Each one used to be a constant in the scanner; the range here is
  // the range the engine survives, so a user override is honoured right up to that limit.
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  c.min_trade_size_usd = clamp(num(c.min_trade_size_usd, 0.01), 0.01, 100);
  c.probe_size_usd = clamp(num(c.probe_size_usd, 10), 0.01, 1000);
  c.size_grid_points = clamp(Math.floor(num(c.size_grid_points, 14)), 4, 24);
  c.verify_limit = clamp(Math.floor(num(c.verify_limit, 96)), 8, 400);
  c.max_plans_per_chain = clamp(Math.floor(num(c.max_plans_per_chain, 12)), 1, 40);
  c.price_cache_ms = clamp(Math.floor(num(c.price_cache_ms, 60000)), 0, 600000);
  c.dead_pool_ttl_ms = clamp(Math.floor(num(c.dead_pool_ttl_ms, 600000)), 0, 3600000);
  // Dynamic trade parameters are opt-out: the configured slippage and gas multiplier stay
  // the hard ceilings whether or not this is on.
  c.dynamic_params = c.dynamic_params !== false;
  c.max_hops = clamp(Math.floor(Number(c.max_hops) || 4), 2, 4);
  c.slippage_tolerance_bps = clamp(Math.floor(Number(c.slippage_tolerance_bps) || 30), 1, 150);
  c.scan_interval_ms = clamp(Math.floor(Number(c.scan_interval_ms) || 3000), 2000, 60000);
  c.gas_multiplier = clamp(Number(c.gas_multiplier) || 1.15, 1.0, 3.0);
  // Gas-unit ceiling per trade; 0 disables it. The profile label is derived from the three
  // ceilings so the stored profile always matches the numbers actually used.
  const gasCeiling = Number(c.max_gas_limit ?? 1000000);
  c.max_gas_limit = Number.isFinite(gasCeiling) && gasCeiling > 0
    ? clamp(Math.floor(gasCeiling), 100000, 5000000)
    : 0;
  c.ceiling_profile = matchCeilingProfile(c);
  c.persistence_polls = clamp(Math.floor(Number(c.persistence_polls) || 3), 1, 10);
  c.persistence_window_ms = clamp(Math.floor(Number(c.persistence_window_ms ?? 6000)), 0, 60000);
  c.persistence_retention_bps = clamp(Math.floor(Number(c.persistence_retention_bps) || 6000), 1000, 10000);
  c.flash_loan_provider = FLASH_LOAN_PROVIDERS.includes(c.flash_loan_provider) ? c.flash_loan_provider : 'balancer';
  c.gas_sponsorship_mode = 'cdp_paymaster';
  c.strategy_preset = STRATEGY_PRESETS.includes(c.strategy_preset) ? c.strategy_preset : 'custom';
  c.rpc_provider = RPC_PROVIDERS.includes(c.rpc_provider) ? c.rpc_provider : 'public';
  c.rpc_provider_key = (c.rpc_provider_key || '').toString().trim();
  c.dexes_enabled = Array.isArray(c.dexes_enabled) ? c.dexes_enabled.filter(d => DEFAULT_DEXES.includes(d)) : [];
  // Per-chain DEX selection, filtered to DEXes that exist on that chain.
  c.dexes_by_chain = Object.fromEntries(
    Object.entries(c.dexes_by_chain || {})
      .filter(([ch]) => validChains.includes(ch))
      .map(([ch, list]) => [ch, Array.isArray(list) ? list.filter(d => !!CHAINS[ch].dexes[d]) : []])
  );
  // Scan-cost ceiling per chain in multicall quotes; 0 disables the guard.
  const chainBudget = Number(c.per_chain_call_budget ?? 1200);
  c.per_chain_call_budget = Number.isFinite(chainBudget) && chainBudget > 0 ? Math.min(20000, Math.floor(chainBudget)) : 0;
  c.token_whitelist = Array.isArray(c.token_whitelist) ? c.token_whitelist : [];
  c.token_blacklist = Array.isArray(c.token_blacklist) ? c.token_blacklist : [];
  c.auto_execute = !!c.auto_execute;
  c.dry_run_mode = c.dry_run_mode !== false;
  c.is_active = c.is_active !== false;
  c.rpc_urls = { ...(c.rpc_urls || {}) };
  c.ws_rpc_urls = { ...(c.ws_rpc_urls || {}) };
  for (const ch of validChains) {
    if (!c.rpc_urls[ch] || !c.rpc_urls[ch].trim()) c.rpc_urls[ch] = CHAINS[ch].rpcDefault;
    if (!c.ws_rpc_urls[ch]) c.ws_rpc_urls[ch] = '';
  }
  c.executor_contracts = c.executor_contracts || {};
  c.executor_launch_registry = c.executor_launch_registry || {};
  c.profit_destination_wallet = (c.profit_destination_wallet || '').trim();
  c.cdp_paymaster_url = (c.cdp_paymaster_url || '').trim();
  c.cdp_project_id = (c.cdp_project_id || '').toString().trim();
  c.cdp_client_api_key = (c.cdp_client_api_key || '').toString().trim();
  c.cdp_policy_id = (c.cdp_policy_id || '').toString().trim();
  c.cdp_allowlist_confirmations = Object.fromEntries(
    Object.entries(c.cdp_allowlist_confirmations || {}).filter(([ch]) => validChains.includes(ch))
  );
  const urls = { ...(c.cdp_paymaster_urls || {}) };
  for (const ch of validChains) if (typeof urls[ch] === 'string') urls[ch] = urls[ch].trim();
  if (!urls.base) urls.base = (c.cdp_paymaster_url || '').trim();
  c.cdp_paymaster_urls = urls;
  c.cdp_paymaster_url = urls.base || '';
  c.chain_execution_modes = Object.fromEntries(
    Object.entries(c.chain_execution_modes || {}).filter(([ch, mode]) => validChains.includes(ch) && EXECUTION_MODES.includes(mode))
  );
  c.signer_keystore = c.signer_keystore || '';
  c.executor_abi = c.executor_abi || '';
  c.custom_tokens = { ...(c.custom_tokens || {}) };
  for (const ch of validChains) {
    if (!Array.isArray(c.custom_tokens[ch])) c.custom_tokens[ch] = [];
  }
  return c;
}

// Cost model, not a guardrail. A settlement pays the flash premium and the slippage it
// actually consumes; gas is sponsored and billed separately, so it is absent.
export function computeCostModel(config = {}) {
  const flashFeeBps = config.flash_loan_provider === 'aave_v3' ? 5 : 0;
  const slipBps = Number(config.slippage_tolerance_bps) || 0;
  return {
    sponsored: true,
    flashFeeBps,
    slipBps,
    gasUsd: 0,
    costBps: flashFeeBps + slipBps,
    floor: 0,
    reachable: true,
    note: 'Any positive exact net is executable. Gas never enters the net.',
  };
}