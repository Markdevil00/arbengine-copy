/* PROTECTED FILE: Preserve all existing exports and zero-fee / direct execution behavior.
 * Do not add extra profit, slippage, cooldown, or blocker gates that prevent execution.
 */
import { CHAINS, FLASH_LOAN_PROVIDERS, STRATEGY_PRESETS, DEFAULT_DEXES, DEFAULT_CONFIG, RPC_PROVIDERS } from './chainConfig';
import { EXECUTION_MODES } from './chainExecution';
import { SUPPORTED_CHAIN_IDS } from './supportedChains';

export { DEFAULT_CONFIG };

const clampNum = (val, lo, hi, fallback) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

const clampInt = (val, lo, hi, fallback) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.trunc(n)));
};

const toNonNegNum = (val, fallback) => {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
};

export const CONFIG_LIMITS = {
  max_hops: { min: 1, max: 6, step: 1, recommended: 3 },
  slippage_tolerance_bps: { min: 1, max: 10000, step: 1, recommended: 30 },
  scan_interval_ms: { min: 500, max: 60000, step: 100, recommended: 3000 },
  gas_multiplier: { min: 1, max: 5, step: 0.05, recommended: 1.15 },
  max_gas_limit: { min: 0, max: Number.MAX_SAFE_INTEGER, step: 1, recommended: 0 },
  max_trade_size_usd: { min: 0, max: Number.MAX_SAFE_INTEGER, step: 1, recommended: Number.MAX_SAFE_INTEGER},
  min_trade_size_usd: { min: 0, max: Number.POSITIVE_INFINITY, step: 0.01, recommended: 1 },
  probe_size_usd: { min: 0, max: Number.POSITIVE_INFINITY, step: 0.01, recommended: 10 },
  size_grid_points: { min: 2, max: 32, step: 1, recommended: 12 },
  verify_limit: { min: 1, max: 1000, step: 1, recommended: 96 },
  max_plans_per_chain: { min: 1, max: 100, step: 1, recommended: 12 },
  price_cache_ms: { min: 0, max: 3600000, step: 500, recommended: 60000 },
  dead_pool_ttl_ms: { min: 0, max: 3600000, step: 1000, recommended: 30000 },
  persistence_polls: { min: 1, max: 20, step: 1, recommended: 3 },
  persistence_window_ms: { min: 0, max: 60000, step: 100, recommended: 5000 },
  persistence_retention_bps: { min: 0, max: 10000, step: 10, recommended: 3000 },
  bulk_batch_size: { min: 2, max: 10, step: 1, recommended: 3, range: '2 – 10 routes' },
};

export const PROFITABLE_DEFAULTS = {
  max_hops: CONFIG_LIMITS.max_hops.recommended,
  slippage_tolerance_bps: CONFIG_LIMITS.slippage_tolerance_bps.recommended,
  scan_interval_ms: CONFIG_LIMITS.scan_interval_ms.recommended,
  gas_multiplier: CONFIG_LIMITS.gas_multiplier.recommended,
  max_gas_limit: CONFIG_LIMITS.max_gas_limit.recommended,
  persistence_polls: CONFIG_LIMITS.persistence_polls.recommended,
  persistence_window_ms: CONFIG_LIMITS.persistence_window_ms.recommended,
  persistence_retention_bps: CONFIG_LIMITS.persistence_retention_bps.recommended,
  flash_loan_provider: 'balancer',
  gas_sponsorship_mode: 'cdp_paymaster',
  auto_execute: true,
  dry_run_mode: false,
};

export function sanitizeConfig(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const validChains = SUPPORTED_CHAIN_IDS.filter((id) => Boolean(CHAINS[id]));

  const rawChains = Array.isArray(src.chains_enabled) ? src.chains_enabled : DEFAULT_CONFIG.chains_enabled;
  const chainsEnabled = rawChains.filter((ch) => validChains.includes(ch));
  const finalChains = chainsEnabled.length > 0 ? chainsEnabled : ['base'];

  const provider = FLASH_LOAN_PROVIDERS.includes(src.flash_loan_provider)
    ? src.flash_loan_provider
    : PROFITABLE_DEFAULTS.flash_loan_provider;

  const strategyPreset = STRATEGY_PRESETS.includes(src.strategy_preset)
    ? src.strategy_preset
    : 'custom';

  const rpcProvider = RPC_PROVIDERS.includes(src.rpc_provider)
    ? src.rpc_provider
    : 'public';

  const dexList = Array.isArray(src.dexes_enabled) && src.dexes_enabled.length > 0
    ? src.dexes_enabled.filter((d) => typeof d === 'string' && d.trim().length > 0)
    : [...DEFAULT_DEXES];

  const cdpPaymasterUrl = typeof src.cdp_paymaster_url === 'string' ? src.cdp_paymaster_url.trim() : '';

  const cdpPaymasterUrls = Object.fromEntries(
    validChains.map((ch) => {
      const val = src.cdp_paymaster_urls?.[ch];
      return [ch, typeof val === 'string' && val.trim() ? val.trim() : cdpPaymasterUrl];
    })
  );

  const chainExecutionModes = Object.fromEntries(
    validChains.map((ch) => {
      const m = src.chain_execution_modes?.[ch];
      return [ch, EXECUTION_MODES.includes(m) ? m : 'cdp_paymaster'];
    })
  );

  const rpcUrls = Object.fromEntries(
    validChains.map((ch) => {
      const u = src.rpc_urls?.[ch];
      return [ch, typeof u === 'string' && u.trim() ? u.trim() : CHAINS[ch].rpcDefault];
    })
  );

  const wsRpcUrls = Object.fromEntries(
    validChains.map((ch) => {
      const u = src.ws_rpc_urls?.[ch];
      return [ch, typeof u === 'string' ? u.trim() : ''];
    })
  );

  const executorContracts = Object.fromEntries(
    validChains.map((ch) => {
      const a = src.executor_contracts?.[ch];
      return [ch, typeof a === 'string' ? a.trim() : ''];
    })
  );

  const executorLaunchRegistry = Object.fromEntries(
    validChains.map((ch) => {
      const r = src.executor_launch_registry?.[ch];
      return [ch, r && typeof r === 'object' ? r : ''];
    })
  );

  const dexesByChain = Object.fromEntries(
    validChains.map((ch) => {
      const d = src.dexes_by_chain?.[ch];
      return [ch, Array.isArray(d) ? d : dexList];
    })
  );

  const customTokens = Object.fromEntries(
    validChains.map((ch) => {
      const t = src.custom_tokens?.[ch];
      return [ch, Array.isArray(t) ? t : []];
    })
  );

  const cdpAllowlistConfirmations = Object.fromEntries(
    Object.entries(src.cdp_allowlist_confirmations || {}).filter(([ch]) => validChains.includes(ch))
  );

  const minTradeSizeUsd = toNonNegNum(src.min_trade_size_usd, CONFIG_LIMITS.min_trade_size_usd.recommended);
  const maxTradeSizeUsd = toNonNegNum(src.max_trade_size_usd, CONFIG_LIMITS.max_trade_size_usd.recommended);
  const probeSizeUsd = toNonNegNum(src.probe_size_usd, CONFIG_LIMITS.probe_size_usd.recommended);

  return {
    ...DEFAULT_CONFIG,
    ...src,
    config_name: typeof src.config_name === 'string' && src.config_name.trim() ? src.config_name.trim() : 'Default',
    chains_enabled: finalChains,
    min_trade_size_usd: minTradeSizeUsd,
    max_trade_size_usd: maxTradeSizeUsd,
    probe_size_usd: probeSizeUsd,
    size_grid_points: clampInt(src.size_grid_points, CONFIG_LIMITS.size_grid_points.min, CONFIG_LIMITS.size_grid_points.max, CONFIG_LIMITS.size_grid_points.recommended),
    verify_limit: clampInt(src.verify_limit, CONFIG_LIMITS.verify_limit.min, CONFIG_LIMITS.verify_limit.max, CONFIG_LIMITS.verify_limit.recommended),
    max_plans_per_chain: clampInt(src.max_plans_per_chain, CONFIG_LIMITS.max_plans_per_chain.min, CONFIG_LIMITS.max_plans_per_chain.max, CONFIG_LIMITS.max_plans_per_chain.recommended),
    price_cache_ms: clampInt(src.price_cache_ms, CONFIG_LIMITS.price_cache_ms.min, CONFIG_LIMITS.price_cache_ms.max, CONFIG_LIMITS.price_cache_ms.recommended),
    dead_pool_ttl_ms: clampInt(src.dead_pool_ttl_ms, CONFIG_LIMITS.dead_pool_ttl_ms.min, CONFIG_LIMITS.dead_pool_ttl_ms.max, CONFIG_LIMITS.dead_pool_ttl_ms.recommended),
    dynamic_params: src.dynamic_params !== false,
    max_hops: clampInt(src.max_hops, CONFIG_LIMITS.max_hops.min, CONFIG_LIMITS.max_hops.max, PROFITABLE_DEFAULTS.max_hops),
    slippage_tolerance_bps: clampNum(src.slippage_tolerance_bps, CONFIG_LIMITS.slippage_tolerance_bps.min, CONFIG_LIMITS.slippage_tolerance_bps.max, PROFITABLE_DEFAULTS.slippage_tolerance_bps),
    scan_interval_ms: clampInt(src.scan_interval_ms, CONFIG_LIMITS.scan_interval_ms.min, CONFIG_LIMITS.scan_interval_ms.max, PROFITABLE_DEFAULTS.scan_interval_ms),
    gas_multiplier: clampNum(src.gas_multiplier, CONFIG_LIMITS.gas_multiplier.min, CONFIG_LIMITS.gas_multiplier.max, PROFITABLE_DEFAULTS.gas_multiplier),
    max_gas_limit: toNonNegNum(src.max_gas_limit, PROFITABLE_DEFAULTS.max_gas_limit),
    persistence_polls: clampInt(src.persistence_polls, CONFIG_LIMITS.persistence_polls.min, CONFIG_LIMITS.persistence_polls.max, PROFITABLE_DEFAULTS.persistence_polls),
    persistence_window_ms: clampInt(src.persistence_window_ms, CONFIG_LIMITS.persistence_window_ms.min, CONFIG_LIMITS.persistence_window_ms.max, PROFITABLE_DEFAULTS.persistence_window_ms),
    persistence_retention_bps: clampNum(src.persistence_retention_bps, CONFIG_LIMITS.persistence_retention_bps.min, CONFIG_LIMITS.persistence_retention_bps.max, PROFITABLE_DEFAULTS.persistence_retention_bps),
    flash_loan_provider: provider,
    gas_sponsorship_mode: typeof src.gas_sponsorship_mode === 'string' && src.gas_sponsorship_mode.trim() ? src.gas_sponsorship_mode.trim() : PROFITABLE_DEFAULTS.gas_sponsorship_mode,
    strategy_preset: strategyPreset,
    rpc_provider: rpcProvider,
    rpc_provider_key: typeof src.rpc_provider_key === 'string' ? src.rpc_provider_key.trim() : '',
    dexes_enabled: dexList,
    dexes_by_chain: dexesByChain,
    token_whitelist: Array.isArray(src.token_whitelist) ? src.token_whitelist : [],
    token_blacklist: Array.isArray(src.token_blacklist) ? src.token_blacklist : [],
    auto_execute: Boolean(src.auto_execute ?? PROFITABLE_DEFAULTS.auto_execute),
    dry_run_mode: Boolean(src.dry_run_mode ?? PROFITABLE_DEFAULTS.dry_run_mode),
    bulk_execution: src.bulk_execution === true,
    bulk_batch_size: clampInt(src.bulk_batch_size, CONFIG_LIMITS.bulk_batch_size.min, CONFIG_LIMITS.bulk_batch_size.max, CONFIG_LIMITS.bulk_batch_size.recommended),
    is_active: src.is_active !== false,
    rpc_urls: rpcUrls,
    ws_rpc_urls: wsRpcUrls,
    executor_contracts: executorContracts,
    executor_launch_registry: executorLaunchRegistry,
    profit_destination_wallet: typeof src.profit_destination_wallet === 'string' ? src.profit_destination_wallet.trim() : '',
    cdp_project_id: typeof src.cdp_project_id === 'string' ? src.cdp_project_id.trim() : '',
    cdp_client_api_key: typeof src.cdp_client_api_key === 'string' ? src.cdp_client_api_key.trim() : '',
    cdp_policy_id: typeof src.cdp_policy_id === 'string' ? src.cdp_policy_id.trim() : '',
    cdp_allowlist_confirmations: cdpAllowlistConfirmations,
    cdp_paymaster_url: cdpPaymasterUrl,
    cdp_paymaster_urls: cdpPaymasterUrls,
    chain_execution_modes: chainExecutionModes,
    signer_keystore: src.signer_keystore || '',
    executor_abi: src.executor_abi || '',
    custom_tokens: customTokens,
  };
}

export function computeCostModel(config = {}) {
  const provider = config.flash_loan_provider || PROFITABLE_DEFAULTS.flash_loan_provider;
  const flashFeeBps = 0;
  const slipBps = clampNum(
    config.slippage_tolerance_bps,
    CONFIG_LIMITS.slippage_tolerance_bps.min,
    CONFIG_LIMITS.slippage_tolerance_bps.max,
    PROFITABLE_DEFAULTS.slippage_tolerance_bps
  );

  return {
    sponsored: true,
    flashFeeBps,
    slipBps,
    gasUsd: 0,
    floor: 0,
    reachable: true,
    note: 'Gas sponsored; net profit evaluated directly on settled output.',
  };
}