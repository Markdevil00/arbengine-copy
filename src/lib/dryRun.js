// Composite dry-run: (1) re-quote at the latest block, (2) atomic EVM simulation of the
// full flash-loan → swaps → repayment against live chain state (no deploy needed), and
// (3) if a real executor is deployed, an eth_call through it. Works before any contract
// is deployed, so the engine shows real verification activity from cycle one.
import { getGasContext } from './gas';
import { getFlashTerms, pickProvider } from './flashLoan';
import { simulateBatch, priceResult } from './simulate';
import { usdToBaseUnits } from './pricing';
import { atomicSimulate } from './atomicSim';
import { encodeExecuteCall, PROVIDER_NUM } from './executorAbi';
import { rpc } from './rpcProvider';
import { CHAINS } from './chainConfig';
import { decodeRevert } from './revertDecoder';
import { getSmartAccountAddress } from '@/lib/paymaster';
import { executesOnChain } from '@/lib/chainExecution';

export async function dryRun({ candidate, config, signer }) {
  const t0 = Date.now();
  const rpcUrl = config.rpc_urls[candidate.chain];
  const stages = [];

  // Stage 1: fresh quote at the latest block. ok = route still quotes; profitable = net > 0.
  try {
    const gasCtx = await getGasContext(rpcUrl, candidate.chain);
    const flashTerms = await getFlashTerms(rpcUrl, candidate.chain, [candidate.startToken.address]);
    const raw = await simulateBatch(rpcUrl, [{ route: candidate.route, amountIn: BigInt(candidate.amountIn) }]);
    const r = priceResult(raw[0], {
      start: candidate.startToken, startUsd: candidate.startUsd, nativeUsd: candidate.nativeUsd,
      flashTerms, gasCtx, config, sponsored: candidate.sponsored,
    });
    if (!r) stages.push({ name: 'fresh_quote', ok: false, failed: true, reason: 'route no longer quotes' });
    else stages.push({ name: 'fresh_quote', ok: true, profitable: r.netUsd > 0, netUsd: r.netUsd, grossUsd: r.grossUsd, gasUsd: r.gasUsd, block: gasCtx.blockNumber });
  } catch (err) {
    stages.push({ name: 'fresh_quote', ok: false, failed: true, reason: err.message });
  }

  // Stage 2: atomic EVM simulation (no deploy required). ok = sim settled; profitable = profit > 0.
  try {
    const sim = await atomicSimulate({ candidate, config, from: signer?.address });
    if (!sim.ok) stages.push({ name: 'atomic_sim', ok: false, failed: true, reason: sim.reason });
    else {
      const d = candidate.startToken.decimals;
      const profitUsd = (Number(sim.profit) / 10 ** d) * candidate.startUsd;
      const gasUsd = candidate.sponsored ? 0 : sim.gasUsed ? (sim.gasUsed / 1e6) * (candidate.nativeUsd || 0) * 0.001 : 0;
      const net = profitUsd - gasUsd;
      stages.push({ name: 'atomic_sim', ok: true, profitable: sim.profit > 0n, profitUsd, gasUsd, netUsd: net, gasUsed: sim.gasUsed, finalBalance: sim.finalBalance.toString(), debt: sim.debt.toString(), gasNote: sim.gasNote });
    }
  } catch (err) {
    stages.push({ name: 'atomic_sim', ok: false, failed: true, reason: err.message });
  }

  // Stage 3: eth_call through the deployed executor (if any).
  const executor = (config.executor_contracts || {})[candidate.chain];
  if (executor && signer) {
    try {
      const minProfit = candidate.netUsd > 0 ? BigInt(Math.floor(Number(candidate.amountIn) * 0.0005)) : 1n;
      const data = encodeExecuteCall(PROVIDER_NUM[candidate.provider] ?? 0, candidate.startToken.address, candidate.amountIn, minProfit, candidate.steps);
      const from = executesOnChain(config, candidate.chain) ? await getSmartAccountAddress(rpcUrl, signer.address) : signer.address;
      await rpc(rpcUrl, 'eth_call', [{ from, to: executor, data }, 'latest']);
      stages.push({ name: 'deployed_call', ok: true });
    } catch (err) {
      const rev = err.data ? decodeRevert(err.data) : null;
      stages.push({ name: 'deployed_call', ok: false, reason: rev ? rev.text : err.message });
    }
  } else {
    stages.push({ name: 'deployed_call', ok: true, skipped: true, reason: 'no executor deployed yet (atomic sim is authoritative)' });
  }

  const atomic = stages.find(s => s.name === 'atomic_sim');
  const verified = !!(atomic?.ok && atomic.profitable && atomic.netUsd >= config.min_profit_usd);
  return {
    ok: verified,
    verified,
    stages,
    netUsd: atomic?.netUsd ?? candidate.netUsd,
    profitUsd: atomic?.profitUsd ?? 0,
    durationMs: Date.now() - t0,
    candidateId: candidate.id,
    chain: candidate.chain,
    tokenPath: candidate.tokenPath,
  };
}