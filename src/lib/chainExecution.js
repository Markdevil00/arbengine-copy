import { CHAINS } from './chainConfig';
import { SUPPORTED_CHAIN_IDS } from './supportedChains';

export const EXECUTION_MODES = ['scan_only', 'cdp_paymaster', 'direct_eoa', 'custom_paymaster'];

export const EXECUTION_MODE_LABELS = {
  scan_only: 'Scan only',
  cdp_paymaster: 'CDP paymaster',
  direct_eoa: 'Direct EOA',
  custom_paymaster: 'Own paymaster',
};

export const EXECUTION_MODE_HELP = {
  scan_only: 'Quotes only, never submits.',
  cdp_paymaster: 'Submits ERC-4337 user operations sponsored via CDP ERC-7677 paymaster endpoint.',
  direct_eoa: 'Sends from the unlocked signer EOA, which pays that chain gas.',
  custom_paymaster: 'Submits through a third-party or custom ERC-7677 paymaster configured for this chain.',
};

function isValidHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function paymasterUrl(config, chain) {
  if (!chain || !SUPPORTED_CHAIN_IDS?.includes?.(chain)) return '';
  const urls = config?.cdp_paymaster_urls;
  if (!urls || typeof urls !== 'object') return '';
  const candidate = urls[chain];
  if (!isValidHttpsUrl(candidate)) return '';
  return candidate.trim();
}

export function chainMode(config, chain) {
  if (!chain || !SUPPORTED_CHAIN_IDS?.includes?.(chain)) return 'scan_only';
  const explicit = config?.chain_execution_modes?.[chain] ?? config?.execution_modes?.[chain];
  if (typeof explicit === 'string' && EXECUTION_MODES.includes(explicit)) {
    return explicit;
  }
  return 'cdp_paymaster';
}

export function executesOnChain(config, chain) {
  return chainMode(config, chain) !== 'scan_only';
}

export function executionChains(config, chains) {
  const list = Array.isArray(chains) ? chains : Object.keys(CHAINS ?? {});
  return list.filter((chain) => executesOnChain(config, chain));
}

export function executionBlockers(config, chain) {
  const mode = chainMode(config, chain);
  const cc = CHAINS?.[chain] ?? {};
  const name = cc.name || chain;
  const blockers = [];
  if (mode === 'scan_only') {
    blockers.push(`Execution mode for ${name} is set to scan_only.`);
  }
  const executor = config?.executor_contracts?.[chain] || config?.executor_contract;
  if (!executor) {
    blockers.push(`No executor contract configured for ${name}.`);
  }
  if ((mode === 'cdp_paymaster' || mode === 'custom_paymaster') && !paymasterUrl(config, chain)) {
    blockers.push(`Missing or invalid HTTPS paymaster URL for ${name}.`);
  }
  return blockers;
}
