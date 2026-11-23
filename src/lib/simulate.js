// Exact chained simulation: every hop's real output feeds the next hop's input, so price
// impact compounds across the route. Many (route, size) jobs run together — hop i of all
// jobs shares one multicall — so a full size sweep costs only `hops` RPC round-trips.
import { quoteBatch } from './quotes';
import { estimateGasForRoute, gasCostUsd } from './gas';
import { pickProvider } from './flashLoan';
import { hasSponsor } from './freeTier';

const toFloat = (v, d) => Number(v) / 10 ** d;

// A paymaster covers this chain's gas, so gas is post-paid by the sponsor and is
// never a cost of an individual trade. Resolved per chain.
export const isSponsored = (chain, config) => hasSponsor(chain, config);

// THE economics rule, in one place. A sponsored trade nets gross minus the flash
// fee only: the sponsor is billed monthly, so gas must not shrink the spread, the
// net, the floor comparison, or the recorded P&L.
export function netEconomics({ grossUsd, flashFeeUsd, gasUsd, sponsored }) {
  const gas = sponsored ? 0 : (gasUsd || 0);
  return { gasUsd: gas, netUsd: grossUsd - flashFeeUsd - gas };
}

export async function simulateBatch(rpcUrl, jobs) {
  return simulateBatchAtBlock(rpcUrl, jobs, 'latest');
}

// Simulate at a historical block — pass a hex block number as blockTag.
export async function simulateBatchAtBlock(rpcUrl, jobs, blockTag) {
  const state = jobs.map(j => ({ cur: BigInt(j.amountIn), steps: [], dead: BigInt(j.amountIn) === 0n }));
  const maxHops = Math.max(0, ...jobs.map(j => j.route.length));
  for (let h = 0; h < maxHops; h++) {
    const idx = jobs.map((_, i) => i).filter(i => !state[i].dead && h < jobs[i].route.length);
    if (idx.length === 0) break;
    const qs = await quoteBatch(rpcUrl, idx.map(i => ({ edge: jobs[i].route[h], amountIn: state[i].cur })), blockTag);
    idx.forEach((i, k) => {
      const out = BigInt(qs[k].amountOut);
      if (out === 0n) { state[i].dead = true; return; }
      state[i].steps.push({ edge: jobs[i].route[h], amountIn: state[i].cur.toString(), amountOut: out.toString(), gas: qs[k].gas });
      state[i].cur = out;
    });
  }
  return state.map((s, i) => (s.dead ? null : { amountIn: BigInt(jobs[i].amountIn), finalOut: s.cur, steps: s.steps }));
}

// Convert a raw simulation into USD economics with live flash fee, gas, and slippage-protected minOuts.
export function priceResult(raw, ctx) {
  if (!raw) return null;
  const { start, startUsd, nativeUsd, flashTerms, gasCtx, config, sponsored } = ctx;
  const provider = pickProvider(flashTerms, config.flash_loan_provider, start.address, raw.amountIn);
  if (!provider) return null;
  const slip = BigInt(config.slippage_tolerance_bps);
  const steps = raw.steps.map((s, i) => {
    const tol = slip * BigInt(i + 1) > 9999n ? 9999n : slip * BigInt(i + 1);
    return { ...s, minOut: ((BigInt(s.amountOut) * (10000n - tol)) / 10000n).toString() };
  });
  const flashFee = (raw.amountIn * BigInt(provider.feeBps)) / 10000n;
  const gross = raw.finalOut - raw.amountIn;
  const gas = estimateGasForRoute(steps, provider.provider);
  const d = start.decimals;
  const econ = netEconomics({
    grossUsd: toFloat(gross, d) * startUsd,
    flashFeeUsd: toFloat(flashFee, d) * startUsd,
    gasUsd: gasCostUsd(gas, gasCtx, steps.length, nativeUsd, config.gas_multiplier),
    sponsored,
  });
  return {
    provider: provider.provider,
    feeBps: provider.feeBps,
    amountIn: raw.amountIn.toString(),
    finalOut: raw.finalOut.toString(),
    sizeUsd: toFloat(raw.amountIn, d) * startUsd,
    grossUsd: toFloat(gross, d) * startUsd,
    flashFeeUsd: toFloat(flashFee, d) * startUsd,
    gasUsd: econ.gasUsd,
    gas,
    netUsd: econ.netUsd,
    sponsored: !!sponsored,
    steps,
  };
}

export function classify(netUsd, grossUsd, gasUsd, config) {
  if (netUsd >= config.min_profit_usd && netUsd > 0 && gasUsd <= config.max_gas_cost_usd) return 'executable';
  if (netUsd > 0) return 'below_threshold';
  if (grossUsd > 0) return 'gas_bound';
  return 'unprofitable';
}