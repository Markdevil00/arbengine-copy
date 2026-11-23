import { CHAINS } from './chainConfig';

// How a chain may be executed, chosen by the user per chain. Nothing is locked:
// a chain with an endpoint and an executor can submit, and `bridged` routes profit
// home to the Base smart account that your CDP policy sponsors.
export const EXECUTION_MODES = ['scan_only', 'cdp_paymaster', 'bridged', 'custom_paymaster'];

export const EXECUTION_MODE_LABELS = {
  scan_only: 'Scan only',
  cdp_paymaster: 'CDP paymaster',
  bridged: 'Bridged via Base',
  custom_paymaster: 'Own paymaster',
};

export const EXECUTION_MODE_HELP = {
  scan_only: 'Quotes and trips the profit floor, but never submits a transaction.',
  cdp_paymaster: 'Submits ERC-4337 operations sponsored by the paymaster endpoint you set for this chain.',
  bridged: 'Executes here with your own bundler and consolidates profit on the Base smart account, which your Base CDP policy then settles and sweeps.',
  custom_paymaster: 'Submits through a third-party paymaster or bundler you configure for this chain.',
};

export function paymasterUrl(config, chain) {
  const per = config?.cdp_paymaster_urls?.[chain];
  if (per && per.trim()) return per.trim();
  return chain === 'base' ? (config?.cdp_paymaster_url || '').trim() : '';
}

// Explicit choice wins; otherwise a chain executes when it already has an endpoint.
export function chainMode(config, chain) {
  const explicit = config?.chain_execution_modes?.[chain];
  if (EXECUTION_MODES.includes(explicit)) return explicit;
  return paymasterUrl(config, chain) ? 'cdp_paymaster' : 'scan_only';
}

export const executesOnChain = (config, chain) => chainMode(config, chain) !== 'scan_only';

export const executingChains = (config) => (config?.chains_enabled || []).filter(c => executesOnChain(config, c));

// The Base side of any bridged route: the CDP policy that settles and sweeps.
export const baseSettlementUrl = (config) => paymasterUrl(config, 'base');

// Every reason a chain still cannot submit, so the UI can name it instead of
// quietly downgrading the chain or skipping the trade.
export function executionBlockers(config, chain) {
  const mode = chainMode(config, chain);
  const name = CHAINS[chain]?.name || chain;
  if (mode === 'scan_only') return [`${name} is set to scan only — pick an execution mode.`];
  const blockers = [];
  if (!config?.executor_contracts?.[chain]) blockers.push(`Deploy an ArbExecutor on ${name}.`);
  if (!paymasterUrl(config, chain)) blockers.push(`Add a paymaster or bundler endpoint for ${name}.`);
  if (!config?.profit_destination_wallet) blockers.push('Save a profit destination wallet.');
  if (mode === 'bridged' && chain !== 'base') {
    if (!baseSettlementUrl(config)) blockers.push('Add your Base paymaster endpoint so bridged profit can settle.');
    if (!paymasterUrl(config, chain)) blockers.push(`${name} still needs its own bundler — a Base paymaster cannot pay gas on ${name}.`);
  }
  return blockers;
}