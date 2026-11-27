// Chain + DEX catalog. Addresses verified on-chain (2026-10). All quotes use real
// pool routers/quoters; fee tiers are per-DEX so PancakeSwap V3 (2500) is not misquoted
// at the Uniswap V3 3000 tier (which was returning zero and silently killing scans).

export const CHAINS = {
  base: {
    id: 8453, name: 'Base', nativeToken: 'ETH', explorer: 'https://basescan.org',
    rpcDefault: 'https://base-rpc.publicnode.com',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    isOpStack: true,
    flashLoanProviders: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x2626664c2603336E57B271c5C0b26F421741e481', quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a', feeTiers: [100, 500, 3000, 10000] },
      pancakeswap_v3: { name: 'PancakeSwap V3', kind: 'v3_deadline', router: '0x1b81D678ffb9C0263b24A97847620C99d213eB14', quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997', feeTiers: [100, 500, 2500, 10000] },
      aerodrome: { name: 'Aerodrome', kind: 'solidly4', router: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43', factory: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x6BDED42c6DA8FBf0d2bA55B2fa120C5e0c8D7891' },
      baseswap: { name: 'BaseSwap', kind: 'v2', router: '0x327Df1E6de05895d2ab08513aaDD9313Fe505d86' },
    },
    tokens: {
      WETH: { address: '0x4200000000000000000000000000000000000006', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, symbol: 'USDC' },
      USDbC: { address: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', decimals: 6, symbol: 'USDbC' },
      DAI: { address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18, symbol: 'DAI' },
      cbETH: { address: '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', decimals: 18, symbol: 'cbETH' },
      cbBTC: { address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', decimals: 8, symbol: 'cbBTC' },
      wstETH: { address: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452', decimals: 18, symbol: 'wstETH' },
      VIRTUAL: { address: '0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b', decimals: 18, symbol: 'VIRTUAL' },
      DEGEN: { address: '0x4ed4e862860bed51a9570b96d89af5e1b0efefed', decimals: 18, symbol: 'DEGEN' },
      AERO: { address: '0x940181a94A35A4569E4529A3CDfB74e38FD98631', decimals: 18, symbol: 'AERO' },
      USDT: { address: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', decimals: 6, symbol: 'USDT' },
      EURC: { address: '0x60a3e35cC302bFA44cB288Bc5A4F316FdB1adB42', decimals: 6, symbol: 'EURC' },
      USDe: { address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34', decimals: 18, symbol: 'USDe' }, MIM: { address: '0x4A3A6Dd60A34bB2Aba60D73B4C88315E9CeB6A3D', decimals: 18, symbol: 'MIM' }, MIGGLES: { address: '0xB1a03EdA10342529bBF8EB700a06C60441fEf25d', decimals: 18, symbol: 'MIGGLES' },
    },
  },
  arbitrum: {
    id: 42161, name: 'Arbitrum', nativeToken: 'ETH', explorer: 'https://arbiscan.io',
    rpcDefault: 'https://arbitrum-one-rpc.publicnode.com',
    wrappedNative: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    flashLoanProviders: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', feeTiers: [100, 500, 3000, 10000] },
      pancakeswap_v3: { name: 'PancakeSwap V3', kind: 'v3_deadline', router: '0x1b81D678ffb9C0263b24A97847620C99d213eB14', quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997', feeTiers: [100, 500, 2500, 10000] },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506' },
      camelot: { name: 'Camelot', kind: 'camelot', router: '0xc873fEcbd354f5A56E00E710B90EF4201db2448d' },
    },
    tokens: {
      WETH: { address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6, symbol: 'USDC' },
      'USDC.e': { address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', decimals: 6, symbol: 'USDC.e' },
      USDT: { address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6, symbol: 'USDT' },
      DAI: { address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18, symbol: 'DAI' },
      ARB: { address: '0x912CE59144191C1204E64559FE8253a0e49E6548', decimals: 18, symbol: 'ARB' },
      WBTC: { address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8, symbol: 'WBTC' },
      MIM: { address: '0xFEa7a6a0B346362BF88A9E4a88416B77A57d6C2a', decimals: 18, symbol: 'MIM' },
      FRAX: { address: '0x17FC002b466eec40DAE837fc4Be5B6769D981f5dF', decimals: 18, symbol: 'FRAX' },
    },
  },
  polygon: {
    id: 137, name: 'Polygon', nativeToken: 'POL', explorer: 'https://polygonscan.com',
    rpcDefault: 'https://polygon-bor-rpc.publicnode.com',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    flashLoanProviders: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', feeTiers: [100, 500, 3000, 10000] },
      quickswap: { name: 'QuickSwap', kind: 'v2', router: '0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506' },
    },
    tokens: {
      WMATIC: { address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', decimals: 18, symbol: 'WMATIC' },
      WETH: { address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6, symbol: 'USDC' },
      'USDC.e': { address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', decimals: 6, symbol: 'USDC.e' },
      USDT: { address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, symbol: 'USDT' },
      DAI: { address: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', decimals: 18, symbol: 'DAI' },
      WBTC: { address: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', decimals: 8, symbol: 'WBTC' },
      FRAX: { address: '0x45c32fa6df82ead1e2ef74d17b76547eddfaff89', decimals: 18, symbol: 'FRAX' },
      LUSD: { address: '0x23001f892c0c82b79303edc9b9033cd190bb21c7', decimals: 18, symbol: 'LUSD' },
    },
  },
  optimism: {
    id: 10, name: 'Optimism', nativeToken: 'ETH', explorer: 'https://optimistic.etherscan.io',
    rpcDefault: 'https://optimism-rpc.publicnode.com',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    isOpStack: true,
    flashLoanProviders: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', feeTiers: [100, 500, 3000, 10000] },
      velodrome: { name: 'Velodrome', kind: 'solidly4', router: '0xa062aE8A9c5e11aaA026fc2670B0D65cCc8B2858', factory: '0xF1046053aa5682b4F9a81b5481394DA16BE5FF5a' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506' },
    },
    tokens: {
      WETH: { address: '0x4200000000000000000000000000000000000006', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6, symbol: 'USDC' },
      'USDC.e': { address: '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', decimals: 6, symbol: 'USDC.e' },
      USDT: { address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', decimals: 6, symbol: 'USDT' },
      DAI: { address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18, symbol: 'DAI' },
      OP: { address: '0x4200000000000000000000000000000000000042', decimals: 18, symbol: 'OP' },
      WBTC: { address: '0x68f180fcCe6836688e9084f035309E29Bf0A2095', decimals: 8, symbol: 'WBTC' },
      FRAX: { address: '0x2e3D870790DC77A83DD1D18184acc7439a53f475', decimals: 18, symbol: 'FRAX' },
      LUSD: { address: '0x50D006Bc656Fce4799f1bFd5934cE6873A7E4af7', decimals: 18, symbol: 'LUSD' },
    },
  },
  ethereum: {
    id: 1, name: 'Ethereum', nativeToken: 'ETH', explorer: 'https://etherscan.io',
    rpcDefault: 'https://ethereum-rpc.publicnode.com',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    flashLoanProviders: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', feeTiers: [100, 500, 3000, 10000] },
      uniswap_v2: { name: 'Uniswap V2', kind: 'v2', router: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D' },
      sushiswap: { name: 'SushiSwap', kind: 'v2', router: '0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F' },
    },
    tokens: {
      WETH: { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18, symbol: 'WETH' },
      USDC: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, symbol: 'USDC' },
      USDT: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6, symbol: 'USDT' },
      DAI: { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18, symbol: 'DAI' },
      WBTC: { address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', decimals: 8, symbol: 'WBTC' },
      FRAX: { address: '0x853d955aCEf822Db058eb8505911ED77F175B99e', decimals: 18, symbol: 'FRAX' },
      LUSD: { address: '0x5f98805A4E8be255a32880FDeC7F6728C6568bA0', decimals: 18, symbol: 'LUSD' },
      MIM: { address: '0x99D8a9C45b2ECa8864373A26D1459E3Dff1e17F3', decimals: 18, symbol: 'MIM' },
    },
  },
  bsc: {
    id: 56, name: 'BNB Chain', nativeToken: 'BNB', explorer: 'https://bscscan.com',
    rpcDefault: 'https://bsc-rpc.publicnode.com',
    wrappedNative: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    flashLoanProviders: {
      aave_v3: { pool: '0x6807dc923806fE8Fd134338EABCA509979a7e0cB' },
    },
    dexes: {
      pancakeswap_v3: { name: 'PancakeSwap V3', kind: 'v3_deadline', router: '0x13F4EA234d8fA3FfA42771B0aDd54a5d3d99728B', quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997', feeTiers: [100, 500, 2500, 10000] },
      pancakeswap_v2: { name: 'PancakeSwap V2', kind: 'v2', router: '0x10ED43C718714eb63d5aA57B78B54704E256024E' },
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2', quoter: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077', feeTiers: [100, 500, 3000, 10000] },
    },
    tokens: {
      WBNB: { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18, symbol: 'WBNB' },
      USDT: { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, symbol: 'USDT' },
      USDC: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18, symbol: 'USDC' },
      BTCB: { address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', decimals: 18, symbol: 'BTCB' },
      ETH: { address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18, symbol: 'ETH' },
      CAKE: { address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', decimals: 18, symbol: 'CAKE' },
    },
  },
  avalanche: {
    id: 43114, name: 'Avalanche', nativeToken: 'AVAX', explorer: 'https://snowtrace.io',
    rpcDefault: 'https://avalanche-c-chain-rpc.publicnode.com',
    wrappedNative: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
    flashLoanProviders: {
      balancer: { vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8' },
      aave_v3: { pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD' },
    },
    dexes: {
      uniswap_v3: { name: 'Uniswap V3', kind: 'v3', router: '0xbb00FF08d01D300023C629E8fFfFcb65A5a578cE', quoter: '0xbe0F5544EC67e9B3b2D979aaA43f18Fd87E6257F', feeTiers: [100, 500, 3000, 10000] },
      trader_joe: { name: 'Trader Joe', kind: 'v2', router: '0x60aE616a2155Ee3d9A68541Ba4544862310933d4' },
      pangolin: { name: 'Pangolin', kind: 'v2', router: '0xE54Ca86531e17Ef3616d22Ca28b0D458b6C89106' },
    },
    tokens: {
      WAVAX: { address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', decimals: 18, symbol: 'WAVAX' },
      USDC: { address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', decimals: 6, symbol: 'USDC' },
      USDT: { address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', decimals: 6, symbol: 'USDT' },
      WETHe: { address: '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB', decimals: 18, symbol: 'WETHe' },
      BTCb: { address: '0x152b9d0FdC40C096757F570A51E494bd4b943E50', decimals: 8, symbol: 'BTCb' },
    },
  },
};

export const FLASH_LOAN_PROVIDERS = ['balancer', 'aave_v3'];
export const GAS_SPONSORSHIP_MODES = ['none', 'cdp_paymaster'];
export const STRATEGY_PRESETS = ['long_tail', 'high_value', 'aggressive', 'conservative', 'custom'];

// RPC providers. A single provider key covers every supported chain, and each
// chain exposes HTTPS + WSS on the same host. Public endpoints work but rate-limit
// hard under a 3s scan loop, which silently drops cycles — a paid key is required
// for sustained scanning.
export const RPC_PROVIDERS = ['public', 'alchemy', 'infura', 'custom'];

const PROVIDER_NETWORKS = {
  alchemy: {
    base: 'base-mainnet', arbitrum: 'arb-mainnet', polygon: 'polygon-mainnet',
    optimism: 'opt-mainnet', ethereum: 'eth-mainnet', bsc: 'bnb-mainnet', avalanche: 'avax-mainnet',
  },
  infura: {
    base: 'base-mainnet', arbitrum: 'arbitrum-mainnet', polygon: 'polygon-mainnet',
    optimism: 'optimism-mainnet', ethereum: 'mainnet', bsc: 'bsc-mainnet', avalanche: 'avalanche-mainnet',
  },
};

export function buildProviderUrls(provider, apiKey) {
  const key = (apiKey || '').trim();
  const out = { https: {}, wss: {} };
  const nets = PROVIDER_NETWORKS[provider];
  if (!key || !nets) return out;
  for (const [chain, net] of Object.entries(nets)) {
    const host = provider === 'alchemy' ? `${net}.g.alchemy.com/v2/${key}` : `${net}.infura.io/v3/${key}`;
    out.https[chain] = `https://${host}`;
    out.wss[chain] = `wss://${host}`;
  }
  return out;
}

export const DEFAULT_DEXES = [
  'uniswap_v3', 'pancakeswap_v3', 'aerodrome', 'velodrome', 'sushiswap',
  'baseswap', 'camelot', 'quickswap', 'uniswap_v2', 'pancakeswap_v2', 'trader_joe'];

export const DEFAULT_CONFIG = {
  config_name: 'Default',
  chains_enabled: ['base', 'arbitrum', 'polygon', 'optimism', 'bsc', 'avalanche', 'ethereum'],
  max_hops: 3,
  slippage_tolerance_bps: 20,
  flash_loan_provider: 'balancer',
  scan_interval_ms: 3000,
  gas_multiplier: 1.18,
  max_gas_limit: 10000000,
  ceiling_profile: 'balanced',
  max_trade_size_usd: 50000,
  min_trade_size_usd: 0.01,
  probe_size_usd: 1.25,
  size_grid_points: 14,
  verify_limit: 96,
  max_plans_per_chain: 12,
  price_cache_ms: 60000,
  dead_pool_ttl_ms: 60000,
  dynamic_params: true,
  persistence_polls: 2,
  persistence_window_ms: 6000,
  persistence_retention_bps: 6000,
  dexes_enabled: DEFAULT_DEXES,
  dexes_by_chain: {},
  per_chain_call_budget: 1200,
  token_whitelist: [],
  token_blacklist: [],
  auto_execute: true,
  dry_run_mode: false,
  profit_destination_wallet: '0x7c01cb41b0945826ae8d893a8a261e6789c82da8',
  rpc_urls: { base: '', arbitrum: '', polygon: '', optimism: '', bsc: '', avalanche: '', ethereum: '' },
  executor_contracts: { base: '', arbitrum: '', polygon: '', optimism: '', bsc: '', avalanche: '', ethereum: '' },
  executor_launch_registry: {},
  executor_abi: '',
  cdp_paymaster_url: '',
  cdp_project_id: '',
  cdp_policy_id: '',
  cdp_allowlist_confirmations: {},
  gas_sponsorship_mode: 'cdp_paymaster',
  cdp_client_api_key: '',
  cdp_paymaster_urls: { base: '', arbitrum: '', polygon: '', optimism: '', ethereum: '', bsc: '', avalanche: '' },
  chain_execution_modes: {},
  rpc_provider: 'public',
  rpc_provider_key: '',
  ws_rpc_urls: { base: '', arbitrum: '', polygon: '', optimism: '', ethereum: '', bsc: '', avalanche: '' },
  signer_keystore: '',
  custom_tokens: {},
  is_active: true,
  strategy_preset: 'custom',
};

export const getExplorerTxUrl = (chain, tx) => `${CHAINS[chain].explorer}/tx/${tx}`;
export const getExplorerAddressUrl = (chain, a) => `${CHAINS[chain].explorer}/address/${a}`;
export const getExplorerBlockUrl = (chain, n) => `${CHAINS[chain].explorer}/block/${n}`;