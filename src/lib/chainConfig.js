// Chain + DEX catalog. Addresses verified on-chain.
export const CHAINS = {
  base: {
    id: 8453,
    name: 'Base',
    nativeToken: 'ETH',
    explorer: 'https://basescan.org',
    rpcDefault: 'https://base-rpc.publicnode.com',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    isOpStack: true,
    executor: '0x1b81D678ffb9C0263B24A9784EE6b733FFCFB9e9CeF7375518e25997',
    flashLoanProvider: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x2626664C2603336E57B271C5C0b26F421741e481', quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a', factory: '0x33128a8fC1786b876caEaAB68d1dCEa537ea8A79' },
      pancakeswap_v3: { name: 'PancakeSwap V3', kind: 'v3', router: '0x1b81D678ffb9C0263B24A9784EE6b733FFCFB9e9CeF7375518e25997' },
      aerodrome: { name: 'Aerodrome', kind: 'solidly4', router: '0xfC77a3Ba9A5CA399B7C97C74d54e5b1Beb874eB7' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x6BDED42c6DA8FBF0d2BA55B2fa120C5e0C8D7891' },
      baseswap: { name: 'BaseSwap', kind: 'v2', router: '0x327DF1E6De05895D2ab08513aaDD9313Fe505d86' },
    },
    tokens: {
      WETH: { address: '0x4200000000000000000000000000000000000006', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, symbol: 'USDC' },
      USDbC: { address: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', decimals: 6, symbol: 'USDbC' },
      DAI: { address: '0x50c5725949A6F0C72E6C4a641F24049A917DB0Cb', decimals: 18, symbol: 'DAI' },
      cbETH: { address: '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEC22', decimals: 18, symbol: 'cbETH' },
      cbBTC: { address: '0xCbb7C0000aB88B473b1f5aFD9ef808440eed33Bf', decimals: 8, symbol: 'cbBTC' },
      wstETH: { address: '0xc1CBa3Fcea344F9d9239C080568F6F2F0ee452', decimals: 18, symbol: 'wstETH' },
      VIRTUAL: { address: '0x0b3e328455C4059EEb9e3f84b5543F74E24e7e1b', decimals: 18, symbol: 'VIRTUAL' },
      DEGEN: { address: '0x4ed4e862860bed51a9570b96d89af5e1b0efefed', decimals: 18, symbol: 'DEGEN' },
      AERO: { address: '0x940181a94A35A4569E4529A3CDFb74e38FD98631', decimals: 18, symbol: 'AERO' },
      USDT: { address: '0xfde4C96C8593536E31F229EA8f37b2Ada2699bb2', decimals: 6, symbol: 'USDT' },
    },
  },
  arbitrum: {
    id: 42161,
    name: 'Arbitrum',
    nativeToken: 'ETH',
    explorer: 'https://arbiscan.io',
    rpcDefault: 'https://arbitrum-one-rpc.publicnode.com',
    wrappedNative: '0x82af49447D8a07e3bd95BD0d56f35241523fBab1',
    executor: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997',
    flashLoanProvider: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
      pancakeswap_v3: { name: 'PancakeSwap V3', kind: 'v3', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
      camelot: { name: 'Camelot', kind: 'camelot', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
    },
    tokens: {
      WETH: { address: '0x82af49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6, symbol: 'USDC' },
      USDCe: { address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', decimals: 6, symbol: 'USDC.e' },
      USDT: { address: '0xFd086bc7CD5C481dCC9C85ebeE47A014273FB262', decimals: 6, symbol: 'USDT' },
      DAI: { address: '0xDA1009CcbD5D0D3DCE249B9d157cb6044749f96d', decimals: 18, symbol: 'DAI' },
    },
  },
  polygon: {
    id: 137,
    name: 'Polygon',
    nativeToken: 'POL',
    explorer: 'https://polygonscan.com',
    rpcDefault: 'https://polygon-bor-rpc.publicnode.com',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    executor: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997',
    flashLoanProvider: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
      quickswap: { name: 'QuickSwap', kind: 'v3', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x1b81d678ffb9c0263b24a9784ee6b733ffcfb9e9cef7375518e25997' },
    },
    tokens: {
      WMATIC: { address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', decimals: 18, symbol: 'WMATIC' },
      USDC: { address: '0x2791Bca1f2de4661ed88A30C90A7a54e3aa5c035', decimals: 6, symbol: 'USDC' },
    },
  },
};

export const SUPPORTED_CHAIN_IDS = Object.keys(CHAINS).map(key => String(key));

export const FLASH_LOAN_PROVIDERS = ['balancer', 'aave_v3'];
export const EXECUTION_MODES = ['none', 'scan_only', 'cdp_paymaster', 'direct_eoa'];

export const DEFAULT_DEXES = [
  'uniswap_v3', 'pancakeswap_v3', 'aerodrome', 'velodrome', 'sushiswap',
<<<<<<< HEAD
  'baseswap', 'camelot', 'quickswap', 'uniswap_v2', 'pancakeswap_v2'];
=======
  'baseswap', 'camelot', 'quickswap', 'uniswap_v2', 'trader_joe'
];
>>>>>>> 1c37f36 (Optimize executor, simulation, and config limits)

export const DEFAULT_CONFIG = {
  config_name: 'Default',
  chains_enabled: ['base', 'arbitrum', 'polygon'],
  max_hops: 3,
  slippage_tolerance_bps: 20,
  flash_loan_provider: 'balancer',
  scan_interval_ms: 3000,
  gas_multiplier: 1.18,
  max_gas_limit: 2000000,
  ceiling_profile: 'balanced',
  max_trade_size_usd: 500000,
<<<<<<< HEAD
  min_trade_size_usd: 1.00,
=======
  min_trade_size_usd: 1,
>>>>>>> 1c37f36 (Optimize executor, simulation, and config limits)
  probe_size_usd: 1.25,
  size_grid_points: 14,
  verify_limit: 76,
  max_plans_per_chain: 12,
  price_cache_ms: 60000,
  dead_pool_ttl_ms: 60000,
  dynamic_params: true,
  persistence_polls: 2,
  persistence_window_ms: 6000,
  persistence_retention_bps: 6000,
  dexes_enabled: DEFAULT_DEXES,
  dexes_by_chain: {},
  per_chain_call_budget: 350,
  token_whitelist: [],
  token_blacklist: [],
  auto_execute: true,
  dry_run_mode: false,
  profit_destination_wallet: '0x7c01cb41b0945826ae8d893a8a261ef90f8ed6b7',
  rpc_urls: { base: '', arbitrum: '', polygon: '' },
  executor_contracts: {
    base: '0x1b81D678ffb9C0263B24A9784EE6b733FFCFB9e9CeF7375518e25997',
    arbitrum: '0x1b81D678ffb9C0263B24A9784EE6b733FFCFB9e9CeF7375518e25997',
    polygon: '0x1b81D678ffb9C0263B24A9784EE6b733FFCFB9e9CeF7375518e25997'
  },
  cdp_paymaster_urls: {
    base: 'https://api.developer.coinbase.com/rpc/v1/base/YOUR_CDP_API_KEY',
    arbitrum: 'https://api.developer.coinbase.com/rpc/v1/arbitrum/YOUR_CDP_API_KEY',
    polygon: 'https://api.developer.coinbase.com/rpc/v1/polygon/YOUR_CDP_API_KEY'
  },
  chain_execution_modes: {
    base: 'cdp_paymaster',
    arbitrum: 'cdp_paymaster',
    polygon: 'cdp_paymaster'
  },
  signer_keystore: '',
  is_active: true,
  strategy_preset: 'custom',
};
