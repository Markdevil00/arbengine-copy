// Live gas context per chain. Effective price = max(eth_gasPrice, baseFee + tip).
// On OP-stack chains (Base, Optimism) the L1 data fee comes from the GasPriceOracle's
// getL1FeeUpperBound(txSize), so cost reflects the real L1 posting fee for the route size.
import { rpc, multicall } from './rpcProvider';
import { selector, word, strip } from './abi';
import { CHAINS } from './chainConfig';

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
  const baseFee = block?.baseFeePerGas ? big(block.baseFeePerGas) : null;
  const viaBase = baseFee != null ? baseFee + big(tip) : 0n;
  const effective = viaBase > gasPrice ? viaBase : gasPrice;

  const l1FeeByHops = {};
  if (CHAINS[chain]?.isOpStack) {
    const res = await multicall(rpcUrl, HOPS.map(h => ({ target: GPO, data: '0x' + L1_UPPER + word(txBytes(h)) }))).catch(() => []);
    HOPS.forEach((h, i) => { l1FeeByHops[h] = res[i]?.success ? big(res[i].data) : 0n; });
  }
  return {
    gasPrice: effective,
    l1FeeByHops,
    blockNumber: block ? parseInt(block.number, 16) : 0,
    timestamp: block ? parseInt(block.timestamp, 16) : 0,
  };
}

// Per-hop execution gas: V3 uses the QuoterV2 gasEstimate; V2-style routers use measured constants.
const HOP_GAS = { v2: 105000, camelot: 120000, solidly4: 125000, v3: 110000, v3_deadline: 115000 };
const FLASH_OVERHEAD = { balancer: 75000, aave_v3: 110000 };
const TX_BASE = 21000 + 30000; // intrinsic + calldata/dispatch
const APPROVE_PER_HOP = 30000;

export function estimateGasForRoute(steps, flashProvider) {
  let g = TX_BASE + (FLASH_OVERHEAD[flashProvider] || 100000);
  for (const s of steps) {
    const kind = s.edge.tokenKind;
    const quoted = (kind === 'v3' || kind === 'v3_deadline') && s.gas > 0 ? s.gas + 20000 : 0;
    g += (quoted || HOP_GAS[kind] || 120000) + APPROVE_PER_HOP;
  }
  return g;
}

export function gasCostUsd(gas, gasCtx, hops, nativeUsd, multiplier = 1) {
  const l2 = BigInt(Math.ceil(gas * multiplier)) * gasCtx.gasPrice;
  const total = l2 + (gasCtx.l1FeeByHops?.[hops] || 0n);
  return (Number(total) / 1e18) * (nativeUsd || 0);
}