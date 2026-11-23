import { CHAINS } from './chainConfig';

// How a chain may be executed, chosen per chain. Nothing is locked and no profit is
// diverted to another chain: a direct-EOA executor sends profit to the receiver set at
// deploy, and a sponsored executor does the same through the smart account.
export const EXECUTION_MODES = ['scan_only', 'cdp_paymaster', 'direct_eoa', 'custom_paymaster'];

export const EXECUTION_MODE_LABELS = {
  scan_only: 'Scan only',
  cdp_paymaster: 'CDP paymaster',
  direct_eoa: 'Direct EOA',
  custom_paymaster: 'Own paymaster',
};

export const EXECUTION_MODE_HELP = {
  scan_only: 'Quotes only, never submits.',
  cdp_paymaster: 'Submits ERC-4337 operations sponsored by the endpoint saved for this chain.',
  direct_eoa: 'Sends the atomic execute() transaction from the unlocked signer EOA, which pays that chain’s gas. No CDP portal needed.',
  custom_paymaster: 'Submits through a third-party paymaster or bundler you configure for this chain.',
};

export function paymasterUrl(config, chain) {
  const per = config?.cdp_paymaster_urls?.[chain];
  if (per && per.trim()) return per.trim();
  return chain === 'base' ? (config?.cdp_paymaster_url || '').trim() : '';
}

// Explicit choice wins; otherwise a chain with an endpoint executes through it, and a
// chain with an executor but no endpoint stays scan-only until a mode is chosen.
export function chainMode(config, chain) {
  const explicit = config?.chain_execution_modes?.[chain];
  if (EXECUTION_MODES.includes(explicit)) return explicit;
  return paymasterUrl(config, chain) ? 'cdp_paymaster' : 'scan_only';
}

export const executesOnChain = (config, chain) => chainMode(config, chain) !== 'scan_only';

export const executingChains = (config) => (config?.chains_enabled || []).filter(c => executesOnChain(config, c));

// Every reason a chain still cannot submit, so the UI can name it instead of quietly
// downgrading the chain or skipping the trade.
export function executionBlockers(config, chain) {
  const mode = chainMode(config, chain);
  const name = CHAINS[chain]?.name || chain;
  if (mode === 'scan_only') return [`${name} is set to scan only — pick an execution mode.`];
  const blockers = [];
  if (!config?.executor_contracts?.[chain]) blockers.push(`Launch an ArbExecutor on ${name}.`);
  if ((mode === 'cdp_paymaster' || mode === 'custom_paymaster') && !paymasterUrl(config, chain)) {
    blockers.push(`Add a paymaster or bundler endpoint for ${name}, or switch it to Direct EOA.`);
  }
  return blockers;
}