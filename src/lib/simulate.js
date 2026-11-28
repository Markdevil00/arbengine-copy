// Exact chained simulation: every hop's real output feeds the next hop's input, so price
// impact compounds across the route. Many (route, size) jobs run together — hop i of all
// jobs shares one multicall — so a full size sweep costs only `hops` RPC round-trips.
//
// Economics are BigInt end to end. Gas is sponsored and billed separately, so it is never
// part of a trade's net: gross − flash premium only. Gas is still measured for reporting
// and for the direct-EOA path, but it can never shrink a recorded profit.
import { quoteBatch } from './quotes';
import { estimateGasForRoute, gasCostUsdUnits } from './gas';
import { congestionIndex, dynamicSlippageBps, dynamicGasMultiplier } from './dynamicParams';
import { pickProvider } from './flashLoan';
import { hasSponsor } from './freeTier';
import { USD_SCALE, baseToUsd, unitsToNumber, usdUnits, formatUsd } from './precise';

const toFloat = (v, d) => Number(v) / 10 ** d;

// A paymaster covers this chain's gas, so gas is post-paid by the sponsor. Kept for the
// readiness UI; it never changes the economics.
export const isSponsored = (chain, config) => hasSponsor(chain, config);

// Compatibility wrapper for callers that still pass float USD. Gas is always zero here.
export function netEconomics({ grossUsd, flashFeeUsd }) {
  return { gasUsd: 0, netUsd: Number(grossUsd) - Number(flashFeeUsd) };
}

export function netEconomicsUnits({ grossUnits, flashFeeUnits }) {
  return { gasUnits: 0n, netUnits: BigInt(grossUnits || 0) - BigInt(flashFeeUnits || 0) };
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

// Convert a raw simulation into exact USD economics with live flash fee and slippage-protected minOuts.
export function priceResult(raw, ctx) {
  if (!raw) return null;
  const { start, startUsd, nativeUsd, flashTerms, gasCtx, config } = ctx;
  const provider = pickProvider(flashTerms, config.flash_loan_provider, start.address, raw.amountIn);
  if (!provider) return null;
  const priceUnits = BigInt(ctx.startPriceUnits ?? start.priceUnits ?? usdUnits(startUsd || 0));
  // Tolerance follows this trade: the edge it protects and how busy the block is, capped
  // by the user's own ceiling.
  const congestion = congestionIndex(gasCtx);
  const slipBps = dynamicSlippageBps(config, { hops: raw.steps.length, spreadBps: ctx.spreadBps, congestion });
  const slip = BigInt(slipBps);
  const steps = raw.steps.map((s, i) => {
    const tol = slip * BigInt(i + 1) > 9999n ? 9999n : slip * BigInt(i + 1);
    return { ...s, minOut: ((BigInt(s.amountOut) * (10000n - tol)) / 10000n).toString() };
  });
  const flashFee = (raw.amountIn * BigInt(provider.feeBps)) / 10000n;
  const gross = raw.finalOut - raw.amountIn;
  const netBase = raw.finalOut - raw.amountIn - flashFee;
  const d = start.decimals;
  const grossUnits = baseToUsd(gross, d, priceUnits);
  const flashFeeUnits = baseToUsd(flashFee, d, priceUnits);
  // Match settlement exactly: convert the final token-unit remainder once. Subtracting
  // separately floored USD gross and premium can create a phantom 1e-12 USD of profit.
  const netUnits = baseToUsd(netBase, d, priceUnits);
  const gas = estimateGasForRoute(steps, provider.provider, { chain: ctx.chain });
  const nativePriceUnits = BigInt(ctx.nativePriceUnits ?? usdUnits(nativeUsd || 0));
  const gasMultiplier = dynamicGasMultiplier(config, { hops: steps.length, congestion, latencyMs: ctx.latencyMs });
  const gasUnits = gasCostUsdUnits(gas, gasCtx, steps.length, nativePriceUnits, gasMultiplier);
  return {
    provider: provider.provider,
    feeBps: provider.feeBps,
    amountIn: raw.amountIn.toString(),
    finalOut: raw.finalOut.toString(),
    sizeUsd: toFloat(raw.amountIn, d) * unitsToNumber(priceUnits),
    sizeUsdUnits: baseToUsd(raw.amountIn, d, priceUnits).toString(),
    startPriceUnits: priceUnits.toString(),
    grossUsd: unitsToNumber(grossUnits),
    grossUsdUnits: grossUnits.toString(),
    flashFeeUsd: unitsToNumber(flashFeeUnits),
    flashFeeUsdUnits: flashFeeUnits.toString(),
    gasUsd: 0,
    gasUsdEstimate: unitsToNumber(gasUnits),
    gas,
    slipBps,
    gasMultiplier,
    netUsd: unitsToNumber(netUnits),
    netUsdUnits: netUnits.toString(),
    netUsdExact: formatUsd(netUnits, 12),
    sponsored: true,
    steps,
  };
}

// Profitability is the only gate. Any positive exact net is executable; nothing else is.
export function classify(netUnits) {
  const n = typeof netUnits === 'bigint' ? netUnits : usdUnits(netUnits);
  return n > 0n ? 'executable' : 'unprofitable';
}
