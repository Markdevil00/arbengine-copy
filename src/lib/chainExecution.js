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
  cdp_paymaster: 'Submits ERC-4337 operations sponsored by the saved endpoint.',
  direct_eoa: 'Sends from the unlocked signer EOA, which pays that chain’s gas.',
  custom_paymaster: 'Submits through a third-party paymaster or bundler configured for this chain.',
};

export function paymasterUrl(config, chain) {
  if (!SUPPORTED_CHAIN_IDS.includes(chain)) return '';
  const per = config?.cdp_paymaster_urls?.[chain];
  if (per && per.trim()) return per.trim();
  return chain === 'base' ? (config?.cdp_paymaster_url || '').trim() : '';
}

export function chainMode(config, chain) {
  if (!SUPPORTED_CHAIN_IDS.includes(chain) || !CHAINS[chain]) return 'scan_only';
  const explicit = config?.chain_execution_modes?.[chain];
  if (EXECUTION_MODES.includes(explicit)) return explicit;
  return paymasterUrl(config, chain) ? 'cdp_paymaster' : 'scan_only';
}

export const executesOnChain = (config, chain) => chainMode(config, chain) !== 'scan_only';
export const executingChains = (config) => (config?.chains_enabled || []).filter(c => executesOnChain(config, c));

export function executionBlockers(config, chain) {
  const mode = chainMode(config, chain);
  const name = CHAINS[chain]?.name || chain;
  if (mode === 'scan_only') return [`${name} is unavailable for execution or set to scan only.`];
  const blockers = [];
  if (!config?.executor_contracts?.[chain]) blockers.push(`Launch an ArbExecutor on ${name}.`);
  if ((mode === 'cdp_paymaster' || mode === 'custom_paymaster') && !paymasterUrl(config, chain)) {
    blockers.push(`Add a compatible paymaster/bundler endpoint for ${name}, or switch to Direct EOA.`);
  }
  return blockers;
}
