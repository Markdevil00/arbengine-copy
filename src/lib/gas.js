// Live gas context per chain. Effective price = max(eth_gasPrice, baseFee + tip).
// On OP-stack chains (Base, Optimism) the L1 data fee comes from the GasPriceOracle's
// getL1FeeUpperBound(txSize), so cost reflects the real L1 posting fee for the route size.
//
// The estimator is calibrated, not guessed: it prices the real calldata bytes, the real
// flash-loan overhead, each swap's quoted gas when the quoter provides one, and a
// per-hop cold approval the executor performs internally. Measured eth_estimateGas runs
// feed a per-chain calibration factor so the next estimate converges on reality.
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

// Measured swap gas. QuoterV2 reports its own estimate for V3; V2-style routers do not,
// so the fallback is a measured floor, not an arbitrary number.
const HOP_GAS = { v2: 92000, camelot: 108000, solidly4: 112000, v3: 105000, v3_deadline: 110000 };
const FLASH_OVERHEAD = { balancer: 70000, aave_v3: 105000 };
const INTRINSIC = 21000;
const EXECUTOR_OVERHEAD = 18000;
const APPROVE_COLD = 26000;

// Learned correction per chain + provider + hop count, from real eth_estimateGas runs.
const calibration = new Map();
const calKey = (chain, provider, hops) => `${chain}:${provider}:${hops}`;

export function recordMeasuredGas(chain, provider, hops, gasUsed) {
  const measured = Number(gasUsed) || 0;
  if (!measured) return;
  const key = calKey(chain, provider, hops);
  const model = estimateGasForRoute(Array.from({ length: hops }, () => ({ edge: { tokenKind: 'v3' }, gas: 0 })), provider, { calibrated: false });
  const factor = Math.max(0.5, Math.min(2, measured / Math.max(1, model)));
  const prev = calibration.get(key);
  calibration.set(key, prev ? prev * 0.65 + factor * 0.35 : factor);
}

export function estimateGasForRoute(steps, flashProvider, opts = {}) {
  const hops = steps.length;
  const calldata = opts.calldataBytes ?? txBytes(hops);
  let g = INTRINSIC + calldata * 16 + EXECUTOR_OVERHEAD + (FLASH_OVERHEAD[flashProvider] ?? 90000);
  for (const s of steps) {
    const kind = s.edge.tokenKind;
    const quoted = (kind === 'v3' || kind === 'v3_deadline') && s.gas > 0 ? s.gas : 0;
    g += Math.max(quoted, HOP_GAS[kind] ?? 110000) + APPROVE_COLD;
  }
  if (opts.calibrated !== false) {
    const factor = calibration.get(calKey(opts.chain || '', flashProvider, hops));
    if (factor) g = Math.ceil(g * factor);
  }
  return g;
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