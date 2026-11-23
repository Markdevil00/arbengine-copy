import { CHAINS, FLASH_LOAN_PROVIDERS, STRATEGY_PRESETS, DEFAULT_DEXES, DEFAULT_CONFIG, RPC_PROVIDERS } from './chainConfig';
import { EXECUTION_MODES } from './chainExecution';
export { DEFAULT_CONFIG };

// Every knob the engine reads, with the hard range the schema accepts (min/max),
// the value that actually settles revenue after cost, and why the range matters.
export const CONFIG_LIMITS = {
  min_profit_usd: {
    min: 0.001, max: 50, step: 0.001, recommended: 0.05, range: '$0.001 – $50',
    impact: 'Hard floor for a settlement. Must clear gas + flash fee + slippage at the smallest size swept, otherwise trades revert to break-even.',
  },
  max_hops: {
    min: 2, max: 4, step: 1, recommended: 4, range: '2 – 4 hops',
    impact: 'More hops = more spread captured but more gas and more chances of a pool moving. 4 is the widest that still settles on L2s.',
  },
  max_gas_cost_usd: {
    min: 0.01, max: 25, step: 0.01, recommended: 2, range: '$0.01 – $25',
    impact: 'Never deducted from a sponsored trade — the paymaster is billed monthly, so gas does not shrink the spread. Only binds on chains with no paymaster URL.',
  },
  slippage_tolerance_bps: {
    min: 1, max: 150, step: 1, recommended: 30, range: '1 – 150 bps',
    impact: 'Paid on every settlement. 30 bps is the widest that still leaves room under a 0.30% pool fee; above it most cycles stop settling.',
  },
  scan_interval_ms: {
    min: 2000, max: 60000, step: 500, recommended: 3000, range: '2s – 60s',
    impact: 'How often a chain is re-quoted. Faster catches short-lived dislocations but multiplies RPC usage; below ~2s you only re-read the same block.',
  },
  max_trade_size_usd: {
    min: 10, max: 1000000, step: 10, recommended: 250000, range: '$10 – $1,000,000',
    impact: 'Upper bound for the size sweep. Too low leaves spread on the table; too high and the optimum sits far below the cap. The sweep finds the peak either way.',
  },
  gas_multiplier: {
    min: 1.0, max: 3.0, step: 0.05, recommended: 1.15, range: '1.0× – 3.0×',
    impact: 'Gas headroom on the estimate. Below 1.1 a Base/Arbitrum tx can under-price and drop out of the block; above 1.3 it starts eating the spread.',
  },
  sim_candidates_per_chain: {
    min: 1, max: 20, step: 1, recommended: 12, range: '1 – 20',
    impact: 'Loop simulations per chain per cycle, in spread order. Cutting it short misses the profitable tail; 12 covers it without exhausting the RPC budget.',
  },
};

// A configuration that actually settles: near-zero fixed cost, widest coverage,
// and enough simulation budget to reach the profitable tail of each chain.
export const PROFITABLE_DEFAULTS = {
  min_profit_usd: 0.05,
  max_hops: 4,
  max_gas_cost_usd: 2,
  slippage_tolerance_bps: 30,
  scan_interval_ms: 3000,
  max_trade_size_usd: 250000,
  gas_multiplier: 1.15,
  sim_candidates_per_chain: 12,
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
  c.min_profit_usd = clamp(Number(c.min_profit_usd) || 0.05, 0.001, 50);
  c.max_hops = clamp(Math.floor(Number(c.max_hops) || 4), 2, 4);
  c.max_gas_cost_usd = clamp(Number(c.max_gas_cost_usd) || 2, 0.01, 25);
  c.slippage_tolerance_bps = clamp(Math.floor(Number(c.slippage_tolerance_bps) || 30), 1, 150);
  c.scan_interval_ms = clamp(Math.floor(Number(c.scan_interval_ms) || 3000), 2000, 60000);
  c.max_trade_size_usd = clamp(Number(c.max_trade_size_usd) || 250000, 10, 1000000);
  c.gas_multiplier = clamp(Number(c.gas_multiplier) || 1.15, 1.0, 3.0);
  c.sim_candidates_per_chain = clamp(Math.floor(Number(c.sim_candidates_per_chain) || 12), 1, 20);
  c.flash_loan_provider = FLASH_LOAN_PROVIDERS.includes(c.flash_loan_provider) ? c.flash_loan_provider : 'balancer';
  c.gas_sponsorship_mode = 'cdp_paymaster';
  c.strategy_preset = STRATEGY_PRESETS.includes(c.strategy_preset) ? c.strategy_preset : 'custom';
  c.rpc_provider = RPC_PROVIDERS.includes(c.rpc_provider) ? c.rpc_provider : 'public';
  c.rpc_provider_key = (c.rpc_provider_key || '').toString().trim();
  c.dexes_enabled = Array.isArray(c.dexes_enabled) ? c.dexes_enabled.filter(d => DEFAULT_DEXES.includes(d)) : [];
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
  c.profit_destination_wallet = (c.profit_destination_wallet || '').trim();
  c.cdp_paymaster_url = (c.cdp_paymaster_url || '').trim();
  c.cdp_project_id = (c.cdp_project_id || '').toString().trim();
  c.cdp_client_api_key = (c.cdp_client_api_key || '').toString().trim();
  c.cdp_policy_id = (c.cdp_policy_id || '').toString().trim();
  // Every chain keeps its own endpoint and allowlist acknowledgement; a chain is
  // only prevented from submitting by its execution mode, not by its name.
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

// Break-even model for a settlement. Every trade pays the flash fee and the
// slippage tolerance as a share of size, plus fixed gas (zero when sponsored).
// A floor below `minimumViableUsd` can never be reached by a passing trade, so
// raising it only rejects revenue.
export function computeGuardrails(config = {}) {
  const sponsored = config.gas_sponsorship_mode === 'cdp_paymaster';
  const flashFeeBps = config.flash_loan_provider === 'aave_v3' ? 5 : 0;
  const slipBps = Number(config.slippage_tolerance_bps) || 0;
  const gasUsd = sponsored ? 0 : Number(config.max_gas_cost_usd) || 0;
  const size = Number(config.max_trade_size_usd) || 0;
  const costBps = flashFeeBps + slipBps;
  const costAt = (usd) => (usd * costBps) / 10000 + gasUsd;
  const minimumViableUsd = costAt(1);
  const costAtMaxUsd = costAt(size);
  const floor = Number(config.min_profit_usd) || 0;
  return {
    sponsored, flashFeeBps, slipBps, gasUsd, costBps,
    minimumViableUsd, costAtMaxUsd, floor,
    reachable: floor >= minimumViableUsd,
    // Profit left on a max-size cycle after every cost is paid.
    netAtMaxUsd: floor - costAtMaxUsd,
  };
}