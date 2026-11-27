import { CHAINS } from './chainConfig';
import { paymasterUrl } from './chainExecution';

// CDP natively sponsors Base; every other chain executes through the endpoint you
// configure for it (or stays scan-only). No chain is locked in the policy layer —
// the per-chain execution mode decides what is allowed to submit.
export const CDP_CHAINS = ['base'];

const CDP_HOST = 'api.developer.coinbase.com';
const CDP_NETWORKS = { 8453: 'base', 1: 'ethereum', 42161: 'arbitrum', 137: 'polygon', 10: 'optimism', 56: 'bsc', 43114: 'avalanche' };

export const isWalletAddress = (value) => /^0x[\da-f]{40}$/i.test(value || '') && !/^0x0{40}$/i.test(value);

export function validateCdpUrl(url, chainId = 8453) {
  let parsed;
  try { parsed = new URL((url || '').trim()); } catch { throw new Error('Paste a valid paymaster or bundler URL for this chain.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('The endpoint must be an https URL without embedded credentials.');
  if (parsed.hostname === CDP_HOST) {
    const match = parsed.pathname.match(/^\/rpc\/v1\/([a-z0-9-]+)\/([^/]+)\/?$/i);
    if (!match) throw new Error('Use the paymaster/bundler URL copied from your CDP project.');
    const network = match[1].toLowerCase().replace(/-mainnet$/, '');
    const expected = CDP_NETWORKS[chainId];
    if (expected && network !== expected) throw new Error(`This CDP endpoint sponsors ${network}, not ${expected}.`);
  }
  return parsed.href;
}

export function cdpEndpoint(config, chain) {
  const url = paymasterUrl(config, chain);
  if (!url) throw new Error(`No paymaster or bundler endpoint saved for ${chain}. Add one in Settings, or set ${chain} to scan only.`);
  return validateCdpUrl(url, CHAINS[chain]?.id);
}

export function policyConfirmed(config, chain, sender, target) {
  const confirmation = config?.cdp_allowlist_confirmations?.[chain];
  const endpoint = paymasterUrl(config, chain);
  return !!(sender && target && confirmation?.sender?.toLowerCase() === sender.toLowerCase()
    && confirmation.endpoint === endpoint && (confirmation.policy_id || '') === (config.cdp_policy_id || '')
    && confirmation.targets?.some(t => t.toLowerCase() === target.toLowerCase()));
}

// Only a CDP-hosted endpoint has a CDP sponsorship policy to acknowledge locally. A
// third-party bundler (Pimlico, Alchemy, a custom paymaster) governs sponsorship in its own
// dashboard, so the local allowlist step must not block it.
export const isCdpEndpoint = (url) => {
  try { return new URL((url || '').trim()).hostname === CDP_HOST; } catch { return false; }
};

export function requirePolicyConfirmation(config, chain, sender, target) {
  const url = cdpEndpoint(config, chain);
  if (isCdpEndpoint(url) && !policyConfirmed(config, chain, sender, target)) throw new Error(`Allowlist confirmation missing for ${chain}: add the displayed account and targets to your paymaster policy, then confirm in Contract Management.`);
  return url;
}