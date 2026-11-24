// Atomic execution. Every mode runs the same executor calldata: flash loan → swaps →
// repay in one transaction. Profit always stays with the executor's configured receiver;
// nothing is bridged or diverted to another chain.
import { strip, addrWord, selector } from './abi';
import { keccak_256 } from 'js-sha3';
import { CHAINS } from './chainConfig';
import { rpc, getTxReceipt, getNonce, estimateGas } from './rpcProvider';
import { batchCall, addressAt } from './batchCall';
import { encodeExecuteCall, PROVIDER_NUM } from './executorAbi';
import { submitSponsoredCall, getSmartAccountAddress } from './paymaster';
import { cdpEndpoint, isWalletAddress, requirePolicyConfirmation } from '@/lib/cdpPolicy';
import { chainMode } from '@/lib/chainExecution';
import { sendAndWait } from '@/lib/tx';
import { estimateGasForRoute } from '@/lib/gas';
import { congestionFromFees, dynamicGasLimit, gasCeilingError } from '@/lib/dynamicParams';

const OPERATOR = selector('operator()');
const OWNER = selector('owner()');
const RECEIVER = selector('profitReceiver()');
const SET_RECEIVER = selector('setProfitReceiver(address)');

async function feeData(rpcUrl) {
  let tip = 1000000n;
  try { tip = BigInt(await rpc(rpcUrl, 'eth_maxPriorityFeePerGas', [])); } catch { /* default tip */ }
  const block = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  const base = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
  const maxFee = base > 0n ? base * 2n + tip : BigInt(await rpc(rpcUrl, 'eth_gasPrice', []));
  return { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip };
}

export async function executeTrade({ candidate, config, signer, addLog }) {
  const cc = CHAINS[candidate.chain];
  const rpcUrl = config.rpc_urls[candidate.chain];
  const executor = (config.executor_contracts || {})[candidate.chain];
  if (!executor) throw new Error(`No executor on ${candidate.chain}`);

  const mode = chainMode(config, candidate.chain);
  if (mode === 'scan_only') throw new Error(`${candidate.chain} is set to scan only. Choose an execution mode for it in Settings.`);
  if (!isWalletAddress(config.profit_destination_wallet)) throw new Error('Save a valid profit receiver wallet first.');

  const direct = mode === 'direct_eoa';
  const account = direct ? signer.address : await getSmartAccountAddress(rpcUrl, signer.address);
  // The three executor reads are independent, so they go out as one batched round trip on
  // the latency-critical path instead of three sequential eth_calls.
  const [opRes, ownerRes, recvRes] = await batchCall(rpcUrl, [
    { target: executor, data: '0x' + OPERATOR },
    { target: executor, data: '0x' + OWNER },
    { target: executor, data: '0x' + RECEIVER },
  ]);
  if (!opRes?.ok || !ownerRes?.ok) throw new Error(`Executor ${executor} did not answer on ${candidate.chain}. Check its launch on this chain.`);
  if (!recvRes?.ok) throw new Error(`Could not read the profit receiver of ${executor} on ${candidate.chain}.`);
  const accountAddr = account.toLowerCase();
  const isOwner = addressAt(ownerRes.data) === accountAddr;
  const isOperator = addressAt(opRes.data) === accountAddr;
  if (!isOwner && !isOperator) {
    throw new Error(direct
      ? 'The executor does not authorize the signer EOA. Relaunch it from the Chain Launch panel so the EOA owns it.'
      : 'The executor must authorize the CDP smart account. Relaunch it through the sponsored launch flow.');
  }
  if (!direct) requirePolicyConfirmation(config, candidate.chain, account, executor);

  const calls = [];
  const receiver = addressAt(recvRes.data);
  const receiverTarget = config.profit_destination_wallet;
  if (receiver !== receiverTarget.toLowerCase()) {
    if (!isOwner) throw new Error('Only the executor owner can change its profit receiver. Relaunch with the saved receiver.');
    calls.push({ target: executor, data: '0x' + SET_RECEIVER + addrWord(receiverTarget) });
  }

  // No profit guard: the atomic route either repays and leaves a positive balance or it
  // reverts. minProfit = 0 lets sub-cent settlements through.
  const callData = encodeExecuteCall(
    PROVIDER_NUM[candidate.provider] ?? 0,
    candidate.startToken.address,
    candidate.steps[0].amountIn,
    0n,
    candidate.steps
  );
  calls.push({ target: executor, data: callData });

  addLog?.('info', `Submitting ${calls.length} call(s) on ${candidate.chain} via ${mode}…`);
  let txHash;
  if (direct) {
    const fees = await feeData(rpcUrl);
    const congestion = congestionFromFees(fees);
    for (const call of calls) {
      const gas = await estimateGas(rpcUrl, { from: signer.address, to: call.target, data: call.data })
        || estimateGasForRoute(candidate.steps, candidate.provider, { chain: candidate.chain });
      const { gasLimit, overCeiling, ceiling } = dynamicGasLimit(gas, config, {
        hops: candidate.steps.length, congestion, latencyMs: candidate.confirmationLagMs ?? 0,
      });
      if (overCeiling) throw new Error(gasCeilingError(gasLimit, ceiling, candidate.chain));
      const nonce = await getNonce(rpcUrl, signer.address);
      const sent = await sendAndWait(rpcUrl, signer.priv, {
        nonce,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
        maxFeePerGas: fees.maxFeePerGas,
        gasLimit,
        to: call.target,
        value: 0n,
        data: call.data,
      }, cc.id);
      txHash = sent.hash;
      if (!sent.receipt || sent.receipt.status !== '0x1') {
        // Tagged so the caller can cool this route down: the path reverted on chain, which is
        // a broken path, not a configuration problem.
        const err = new Error(`Transaction failed on ${candidate.chain}: ${sent.hash}`);
        err.revertedOnChain = true;
        throw err;
      }
    }
  } else {
    txHash = await submitSponsoredCall({
      config, chain: candidate.chain, cdpUrl: cdpEndpoint(config, candidate.chain), rpcUrl,
      owner: signer.address, ownerPriv: signer.priv,
      calls, chainId: cc.id, addLog,
      // A trade is the only operation the max-gas ceiling governs.
      enforceGasCeiling: true,
    });
  }
  addLog?.('success', `Trade sent: ${txHash}`);

  const receipt = await getTxReceipt(rpcUrl, txHash);
  const success = receipt && receipt.status === '0x1';
  const gasUsed = receipt ? parseInt(receipt.gasUsed, 16) : 0;
  const blockNumber = receipt ? parseInt(receipt.blockNumber, 16) : 0;

  // Parse ArbExecuted(asset, amount, profit, provider) for the real settled profit.
  let settledProfit = '0';
  if (receipt && receipt.logs) {
    const SIG = '0x' + keccak_256('ArbExecuted(address,uint256,uint256,uint8)');
    for (const log of receipt.logs) {
      if (log.address?.toLowerCase() === executor.toLowerCase() && log.topics[0]?.toLowerCase() === SIG.toLowerCase() && log.topics[1]?.toLowerCase() === ('0x' + addrWord(candidate.startToken.address)).toLowerCase()) {
        settledProfit = BigInt('0x' + strip(log.data).slice(64, 128)).toString();
        break;
      }
    }
  }
  return { txHash, success, gasUsed, blockNumber, settledProfit, sponsored: !direct, mode };
}