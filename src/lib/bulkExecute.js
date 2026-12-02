// Bulk execution: validated routes are queued and submitted together as one sponsored
// UserOperation batch. The batch goes through the same prepareUserOperation path as a single
// trade, so its gas comes from the bundler's estimate for the whole batch plus the configured
// headroom, and the paymaster data is validated and packed identically.
import { base44 } from '@/api/base44Client';
import { CHAINS } from './chainConfig';
import { getTxReceipt } from './rpcProvider';
import { encodeExecuteCall, PROVIDER_NUM } from './executorAbi';
import { submitSponsoredCall, getSmartAccountAddress, ENTRY_POINT } from './paymaster';
import { cdpEndpoint, isWalletAddress, requirePolicyConfirmation } from '@/lib/cdpPolicy';
import { chainMode } from '@/lib/chainExecution';
import { assertExecutorReady } from '@/lib/executorGuard';
import { readArbExecutions } from '@/lib/arbEvents';
import { readUserOperationEvent } from '@/lib/userOpReceipt';
import { estimateGasForRoute, recordMeasuredGas } from '@/lib/gas';
import { bookTrade, tradeRecordPayload } from '@/lib/tradeRecord';
import { executeTrade } from '@/lib/executeTrade';

export const MAX_BATCH_SIZE = 10;
const EXECUTABLE = ['executable', 'armed', 'profitable'];

export function routeKeyOf(route) {
  return `${route?.chain || ''}:${(route?.steps || []).map(s => `${s.edge?.router}:${s.edge?.tokenIn?.address}:${s.edge?.tokenOut?.address}`).join('>')}`;
}

// A batch lives on one chain, because it is one executor call set inside one UserOperation.
// Leftover routes stay queued for the next batch instead of being sent alone.
export function planBatches(candidates, batchSize = 3) {
  const size = Math.max(2, Math.min(10, Math.floor(Number(batchSize) || 3)));
  const seen = new Set();
  const byChain = new Map();
  for (const c of candidates || []) {
    if (!c || !EXECUTABLE.includes(c.status)) continue;
    const key = routeKeyOf(c);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!byChain.has(c.chain)) byChain.set(c.chain, []);
    byChain.get(c.chain).push(c);
  }
  const batches = [];
  for (const [chain, list] of byChain) {
    for (let i = 0; i + 1 < list.length; i += size) batches.push({ chain, routes: list.slice(i, i + size) });
  }
  return batches;
}

// Gas each route is charged inside the batch: the chain's measured figure for that route shape,
// split from the batch total the paymaster actually paid. An even split is used only when no
// measurement exists yet, and the parts always add up to the total.
function gasShares(routes, chain) {
  const estimates = routes.map(r => Math.max(0, Number(estimateGasForRoute(r.steps, r.provider, { chain })) || 0));
  const total = estimates.reduce((a, b) => a + b, 0);
  if (!total) return routes.map(() => 1 / routes.length);
  return estimates.map(e => e / total);
}

export async function executeBulk({ candidates, config, signer, addLog }) {
  if (!signer?.address || !signer?.priv) throw new Error('Unlock the matching signer before execution.');
  const batches = planBatches(candidates, config?.bulk_batch_size);
  if (!batches.length) throw new Error('Bulk execution needs at least two validated routes on the same chain.');
  const results = [];
  for (const batch of batches) {
    const mode = chainMode(config, batch.chain);
    if (mode === 'scan_only') {
      addLog?.('error', `${batch.chain} is set to scan only; its batch was not sent.`);
      continue;
    }
    const out = mode === 'direct_eoa'
      ? await runDirectBatch({ batch, config, signer, addLog })
      : await runSponsoredBatch({ batch, config, signer, addLog });
    results.push(...out);
  }
  if (!results.length) throw new Error('No chain in the queue has an execution mode that can send.');
  return results;
}

async function createRecords(routes, signer) {
  return base44.entities.ArbitrageTrade.bulkCreate(routes.map(r => tradeRecordPayload(r, signer.address)));
}

async function markAll(records, patch) {
  await Promise.all(records.map(rec => base44.entities.ArbitrageTrade.update(rec.id, patch)));
}

// Direct EOA pays gas per transaction, so a batch is processed route by route in one run.
async function runDirectBatch({ batch, config, signer, addLog }) {
  const results = [];
  for (const route of batch.routes) {
    const [record] = await createRecords([route], signer);
    try {
      const res = await executeTrade({ candidate: route, config, signer, addLog });
      const booked = await bookTrade({ tradeId: record.id, route, result: res });
      results.push({ route, routeKey: routeKeyOf(route), tradeId: record.id, ...res, netUnits: booked.netUnits });
    } catch (err) {
      await base44.entities.ArbitrageTrade.update(record.id, { status: 'failed', error_message: err.message });
      results.push({ route, routeKey: routeKeyOf(route), success: false, error: err.message, tradeId: record.id });
    }
  }
  return results;
}

async function runSponsoredBatch({ batch, config, signer, addLog }) {
  const cc = CHAINS[batch.chain];
  const rpcUrl = config.rpc_urls?.[batch.chain];
  const executor = config.executor_contracts?.[batch.chain];
  if (!executor) throw new Error(`No executor on ${batch.chain}`);
  if (!isWalletAddress(config.profit_destination_wallet)) throw new Error('Save a valid profit receiver wallet first.');

  const account = await getSmartAccountAddress(rpcUrl, signer.address);
  await assertExecutorReady({ rpcUrl, executor, account, chain: batch.chain, config, direct: false });
  requirePolicyConfirmation(config, batch.chain, account, executor);

  const calls = batch.routes.map(route => {
    const providerNum = PROVIDER_NUM[route.provider];
    if (providerNum !== 0 && providerNum !== 1) throw new Error(`Unsupported flash-loan provider: ${route.provider}`);
    return {
      target: executor,
      data: encodeExecuteCall(providerNum, route.startToken.address, route.steps[0].amountIn, 0n, route.steps),
    };
  });

  const records = await createRecords(batch.routes, signer);
  let txHash;
  try {
    addLog?.('info', `Submitting ${batch.routes.length} routes on ${batch.chain} as one sponsored batch…`);
    txHash = await submitSponsoredCall({
      config, chain: batch.chain, cdpUrl: cdpEndpoint(config, batch.chain), rpcUrl,
      owner: signer.address, ownerPriv: signer.priv,
      calls, chainId: cc.id, addLog, enforceGasCeiling: false,
    });
  } catch (err) {
    await markAll(records, { status: err.revertedOnChain ? 'reverted' : 'failed', error_message: err.message });
    addLog?.('error', `Batch on ${batch.chain} failed: ${err.message}`);
    return batch.routes.map((route, i) => ({ route, routeKey: routeKeyOf(route), success: false, error: err.message, tradeId: records[i].id }));
  }

  const receipt = await getTxReceipt(rpcUrl, txHash);
  const success = !!receipt && receipt.status === '0x1';
  const opEvent = readUserOperationEvent(receipt, ENTRY_POINT);
  const totalGas = opEvent?.actualGasUsed || (receipt?.gasUsed ? parseInt(receipt.gasUsed, 16) : 0);
  const totalCostWei = BigInt(opEvent?.actualGasCostWei
    ?? (receipt?.gasUsed && receipt?.effectiveGasPrice
      ? (BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)).toString()
      : '0'));
  const blockNumber = receipt?.blockNumber ? parseInt(receipt.blockNumber, 16) : 0;
  const events = success ? readArbExecutions(receipt, executor) : [];
  const shares = gasShares(batch.routes, batch.chain);
  const taken = new Set();
  const results = [];

  for (let i = 0; i < batch.routes.length; i++) {
    const route = batch.routes[i];
    const asset = String(route.startToken.address).toLowerCase();
    const providerNum = PROVIDER_NUM[route.provider];
    let at = events.findIndex((e, idx) => !taken.has(idx) && e.asset === asset && e.provider === providerNum);
    if (at < 0) at = events.findIndex((e, idx) => !taken.has(idx) && e.asset === asset);
    if (at >= 0) taken.add(at);
    const event = at >= 0 ? events[at] : null;

    const share = shares[i];
    const gasUsed = Math.round(totalGas * share);
    const gasCostWei = (totalCostWei * BigInt(Math.round(share * 1e6))) / 1000000n;
    recordMeasuredGas(batch.chain, route.provider, (route.steps || []).length, gasUsed);

    const verified = success && event != null;
    const booked = await bookTrade({
      tradeId: records[i].id,
      route,
      result: { success: verified, txHash, gasUsed, gasCostWei: gasCostWei.toString(), blockNumber, settledProfit: event?.profit ?? null, mode: 'cdp_paymaster' },
    });
    if (success && !verified) {
      await base44.entities.ArbitrageTrade.update(records[i].id, {
        error_message: `Batch ${txHash} confirmed but this route's ArbExecuted event was missing; profit not booked.`,
      });
    }
    results.push({
      route, routeKey: routeKeyOf(route), success: verified, txHash, gasUsed, blockNumber,
      settledProfit: event?.profit ?? null, netUnits: booked.netUnits, tradeId: records[i].id,
      error: success && !verified ? 'settlement event missing' : undefined,
    });
  }
  return results;
}