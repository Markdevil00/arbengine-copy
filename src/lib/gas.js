// Live gas context per chain. Effective price = max(eth_gasPrice, baseFee + tip).
// On OP-stack chains (Base, Optimism) the L1 data fee comes from the GasPriceOracle's
// getL1FeeUpperBound(txSize), so cost reflects the real L1 posting fee for the route size.
//
// Gas units are measured, never assumed: the bundler's own figure for the exact operation
// when one is supplied, otherwise the actualGasUsed the chain reported for the same chain,
// provider and hop count. There is no per-hop table and no assumed overhead.
import { rpc, multicall } from './rpcProvider';
import { selector, word, strip } from './abi';
import { CHAINS } from './chainConfig';
import { unitsToNumber } from './precise';

const GPO = '0x420000000000000000000000000000000000000F';
const L1_UPPER = selector('getL1FeeUpperBound(uint256)');
const HOPS = [2, 3, 4];

// Signed tx bytes: envelope + execute() head + 8 words per step.
export const txBytes = (hops) => 120 + 4 + 6 * 32 + hops * 8 * 32;

const big = (h) => { const s = strip(h); return s.length ? BigInt('0x' + s) : 0n; };

export async function getGasContext(rpcUrl, chain) {
  const [gp, tip, head] = await Promise.all([
    rpc(rpcUrl, 'eth_gasPrice', []).catch(() => '0x0'),
    rpc(rpcUrl, 'eth_maxPriorityFeePerGas', []).catch(() => '0x0'),
    rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]).catch(() => null),
  ]);
  // Public nodes can answer without a block body. Fall back to the height so the
  // block number stays a valid cache key and a truthful opportunity record.
  const block = head || await rpc(rpcUrl, 'eth_blockNumber', [])
    .then(h => ({ number: h })).catch(() => null);
  const gasPrice = big(gp);
  const tipValue = big(tip);
  const baseFee = block?.baseFeePerGas ? big(block.baseFeePerGas) : null;
  const viaBase = baseFee != null ? baseFee + tipValue : 0n;
  const effective = viaBase > gasPrice ? viaBase : gasPrice;

  const l1FeeByHops = {};
  if (CHAINS[chain]?.isOpStack) {
    const res = await multicall(rpcUrl, HOPS.map(h => ({ target: GPO, data: '0x' + L1_UPPER + word(txBytes(h)) }))).catch(() => []);
    HOPS.forEach((h, i) => { l1FeeByHops[h] = res[i]?.success ? big(res[i].data) : 0n; });
  }
  return {
    gasPrice: effective,
    baseFee: baseFee ?? 0n,
    tip: tipValue,
    l1FeeByHops,
    blockNumber: block ? parseInt(block.number, 16) : 0,
    timestamp: block ? parseInt(block.timestamp, 16) : 0,
  };
}

// Measured gas units per chain + provider + hop count, learned from the chain's own
// actualGasUsed. The newest measurement always moves the figure toward reality.
const measured = new Map();
const measuredKey = (chain, provider, hops) => `${chain || ''}:${provider || ''}:${hops}`;

export function recordMeasuredGas(chain, provider, hops, gasUsed) {
  const gas = Number(gasUsed) || 0;
  if (!gas || !hops) return;
  const key = measuredKey(chain, provider, hops);
  const prev = measured.get(key);
  measured.set(key, { gas: prev ? prev.gas * 0.65 + gas * 0.35 : gas, samples: (prev?.samples || 0) + 1 });
}

export function measuredGasForRoute(chain, provider, hops) {
  const m = measured.get(measuredKey(chain, provider, hops));
  return m ? Math.round(m.gas) : null;
}

// null means "not measured yet": callers must not substitute a guessed figure.
export function estimateGasForRoute(steps, flashProvider, opts = {}) {
  const hops = Array.isArray(steps) ? steps.length : 0;
  const bundled = Number(opts.estimate) || 0;
  if (bundled > 0) return bundled;
  return measuredGasForRoute(opts.chain, flashProvider, hops);
}

// Gas cost in exact USD units. Informational only for sponsored execution: it never
// enters a trade's net. Used to price the direct-EOA path and to report real cost.
export function gasCostUsdUnits(gas, gasCtx, hops, nativePriceUnits, multiplier = 1) {
  const scaled = BigInt(Math.ceil(Number(gas) * (Number(multiplier) || 1)));
  const l2 = scaled * (gasCtx?.gasPrice || 0n);
  const total = l2 + (gasCtx?.l1FeeByHops?.[hops] || 0n);
  return (total * BigInt(nativePriceUnits || 0)) / 10n ** 18n;
}

export function gasCostUsd(gas, gasCtx, hops, nativeUsd, multiplier = 1) {
  return unitsToNumber(gasCostUsdUnits(gas, gasCtx, hops, BigInt(Math.round((Number(nativeUsd) || 0) * 1e12)), multiplier));
}