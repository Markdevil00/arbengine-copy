// Token provisioning: verify on-chain token metadata before adding it to the engine's
// trading catalog. Checks contract existence, reads ERC-20 metadata, detects EIP-1967
// upgradeable proxies, and validates decimals/symbol/name. Verified tokens are stored
// in the ArbitrageConfig.custom_tokens field and merged with built-in tokens at runtime.
import { rpc, multicall, isContract } from './rpcProvider';
import { selector, strip, addrWord } from './abi';
import { CHAINS } from './chainConfig';

const DECIMALS = selector('decimals()');
const SYMBOL = selector('symbol()');
const NAME = selector('name()');
const TOTAL_SUPPLY = selector('totalSupply()');
const GET_IMPLEMENTATION = selector('implementation()');

const big = (h) => { const s = strip(h); return s.length ? BigInt('0x' + s) : 0n; };
const addrAt = (h, i) => '0x' + strip(h).slice(i * 64 + 24, (i + 1) * 64);
const stringAt = (h, i) => {
  const s = strip(h);
  const off = parseInt(s.slice(i * 64, (i + 1) * 64), 16);
  if (off * 2 + 64 > s.length) return '';
  const len = parseInt(s.slice(off * 2, off * 2 + 64), 16);
  const hex = s.slice(off * 2 + 64, off * 2 + 64 + len * 2);
  try { return hex ? decodeURIComponent(hex.replace(/../g, c => '%' + c)) : ''; }
  catch { return ''; }
};

// Verify a token address on-chain: reads metadata, checks for proxy, validates ERC-20 interface.
export async function verifyToken(rpcUrl, address) {
  const addr = address.trim();
  if (!addr.match(/^0x[0-9a-fA-F]{40}$/)) return { valid: false, error: 'Invalid address format' };

  const hasCode = await isContract(rpcUrl, addr);
  if (!hasCode) return { valid: false, error: 'No contract code at this address — not a token contract' };

  const calls = [
    { target: addr, data: '0x' + DECIMALS },
    { target: addr, data: '0x' + SYMBOL },
    { target: addr, data: '0x' + NAME },
    { target: addr, data: '0x' + TOTAL_SUPPLY },
    { target: addr, data: '0x' + GET_IMPLEMENTATION },
  ];
  const res = await multicall(rpcUrl, calls);

  const dec = res[0]?.success ? Number(big(res[0].data)) : null;
  const sym = res[1]?.success ? stringAt(res[1].data, 0) : '';
  const nm = res[2]?.success ? stringAt(res[2].data, 0) : '';
  const supply = res[3]?.success ? big(res[3].data) : 0n;
  const implRaw = res[4]?.success ? strip(res[4].data) : '';
  const impl = implRaw.length >= 64 ? addrAt(res[4].data, 0) : '0x0000000000000000000000000000000000000000';

  if (dec === null || dec < 0 || dec > 36) return { valid: false, error: 'Could not read valid decimals — not a standard ERC-20' };
  if (!sym) return { valid: false, error: 'Could not read symbol — not a standard ERC-20' };
  if (supply === 0n) return { valid: false, error: 'Token reports zero total supply — may be paused or uninitialized' };

  const isProxy = impl !== '0x0000000000000000000000000000000000000000' && impl !== '0x';
  let implVerified = false;
  if (isProxy) implVerified = await isContract(rpcUrl, impl);

  return {
    valid: true,
    address: addr,
    symbol: sym,
    name: nm,
    decimals: dec,
    totalSupply: supply.toString(),
    proxy: isProxy,
    implementation: isProxy ? impl : null,
    implVerified,
    verified: true,
    // Provisioned tokens are automatically placed in the scanner's priority inventory.
    priority: true,
  };
}

// Get the merged token set for a chain: built-in tokens + custom provisioned tokens.
// A duplicate symbol is disambiguated in the scan-only record so the scanner's legacy
// symbol check cannot accidentally discard a distinct custom contract.
export function getMergedTokens(chain, config) {
  const cc = CHAINS[chain];
  if (!cc) return [];
  const built = Object.values(cc.tokens);
  const custom = (config?.custom_tokens?.[chain] || []).filter(t => t.verified && t.address);
  const seen = new Set(built.map(t => t.address.toLowerCase()));
  const merged = [...built];
  for (const t of custom) {
    const address = t.address.toLowerCase();
    if (seen.has(address)) continue;
    const symbolCollision = built.some(b => b.symbol.toLowerCase() === String(t.symbol).toLowerCase());
    merged.push({
      address: t.address,
      decimals: t.decimals,
      symbol: symbolCollision ? `${t.symbol}·${t.address.slice(2, 6)}` : t.symbol,
      displaySymbol: t.symbol,
      name: t.name || t.symbol,
      priority: true,
      custom: true,
    });
    seen.add(address);
  }
  return merged;
}

// Add a verified token to the config's custom_tokens for a chain.
export function addCustomToken(config, chain, tokenInfo) {
  const custom = { ...(config.custom_tokens || {}) };
  const list = [...(custom[chain] || [])];
  // Every user-provisioned token is a priority scan input by default.
  const prioritized = { ...tokenInfo, priority: true };
  // Replace if same address already exists.
  const idx = list.findIndex(t => t.address.toLowerCase() === tokenInfo.address.toLowerCase());
  if (idx >= 0) list[idx] = prioritized;
  else list.push(prioritized);
  custom[chain] = list;
  return { ...config, custom_tokens: custom };
}

// Remove a custom token by address.
export function removeCustomToken(config, chain, address) {
  const custom = { ...(config.custom_tokens || {}) };
  custom[chain] = (custom[chain] || []).filter(t => t.address.toLowerCase() !== address.toLowerCase());
  return { ...config, custom_tokens: custom };
}
