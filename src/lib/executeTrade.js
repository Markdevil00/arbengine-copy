// Exact atomic execution. The receipt event is the authoritative settled-profit source.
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

async function feeData(rpcUrl) {
  let tip = 1000000n;
  try { tip = BigInt(await rpc(rpcUrl, 'eth_maxPriorityFeePerGas', [])); } catch { /* default tip */ }
  const block = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  const base = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
  const maxFee = base > 0n ? base * 2n + tip : BigInt(await rpc(rpcUrl, 'eth_gasPrice', []));
  return { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip };
}

function readSettledProfit(receipt, executor, asset, provider) {
  const signature = `0x${keccak_256('ArbExecuted(address,uint256,uint256,uint8)')}`.toLowerCase();
  const assetTopic = `0x${addrWord(asset)}`.toLowerCase();
  for (const log of receipt?.logs || []) {
    if (log.address?.toLowerCase() !== executor.toLowerCase()) continue;
    if (log.topics?.[0]?.toLowerCase() !== signature || log.topics?.[1]?.toLowerCase() !== assetTopic) continue;
    const data = strip(log.data);
    if (data.length < 128) continue;
    const emittedProvider = Number(BigInt(`0x${data.slice(128, 192)}`));
    if (emittedProvider !== provider) continue;
    return BigInt(`0x${data.slice(64, 128)}`).toString();
  }
  return null;
}

export async function executeTrade({ candidate, config, signer, addLog }) {
  const cc = CHAINS[candidate.chain];
  if (!cc) throw new Error(`Unsupported chain ${candidate.chain}`);
  const rpcUrl = config.rpc_urls[candidate.chain];
  const executor = (config.executor_contracts || {})[candidate.chain];
  if (!executor) throw new Error(`No executor on ${candidate.chain}`);
  if (!signer?.address || !signer?.priv) throw new Error('Unlock the matching signer before execution.');

  const mode = chainMode(config, candidate.chain);
  if (mode === 'scan_only') throw new Error(`${candidate.chain} is set to scan only. Choose an execution mode for it in Settings.`);
  if (!isWalletAddress(config.profit_destination_wallet)) throw new Error('Save a valid profit receiver wallet first.');

  const direct = mode === 'direct_eoa';
  const account = direct ? signer.address : await getSmartAccountAddress(rpcUrl, signer.address);
  const [opRes, ownerRes, recvRes] = await batchCall(rpcUrl, [
    { target: executor, data: '0x' + OPERATOR },
    { target: executor, data: '0x' + OWNER },
    { target: executor, data: '0x' + RECEIVER },
  ]);
  if (!opRes?.ok || !ownerRes?.ok || !recvRes?.ok) throw new Error(`Executor ${executor} did not return its authorization and receiver state on ${candidate.chain}.`);
  const accountAddr = account.toLowerCase();
  const isOwner = addressAt(ownerRes.data) === accountAddr;
  const isOperator = addressAt(opRes.data) === accountAddr;
  if (!isOwner && !isOperator) throw new Error(direct
    ? 'The executor does not authorize the signer EOA. Relaunch it from the Chain Launch panel so the EOA owns it.'
    : 'The executor must authorize the CDP smart account. Relaunch it through the sponsored launch flow.');
  if (!direct) requirePolicyConfirmation(config, candidate.chain, account, executor);

  // Do not insert a receiver mutation as a separate direct transaction in the trade path.
  // Configure the receiver before trading; otherwise this creates a nonce/race window.
  const configuredReceiver = addressAt(recvRes.data);
  if (configuredReceiver !== config.profit_destination_wallet.toLowerCase()) {
    throw new Error('Executor profit receiver differs from Settings. Update it in Executor Management before trading.');
  }

  const providerNum = PROVIDER_NUM[candidate.provider];
  if (providerNum !== 0 && providerNum !== 1) throw new Error(`Unsupported flash-loan provider: ${candidate.provider}`);
  const callData = encodeExecuteCall(providerNum, candidate.startToken.address, candidate.steps[0].amountIn, 0n, candidate.steps);
  addLog?.('info', `Submitting atomic trade on ${candidate.chain} via ${mode}…`);
  let txHash;
  if (direct) {
    const fees = await feeData(rpcUrl);
    const congestion = congestionFromFees(fees);
    const gas = await estimateGas(rpcUrl, { from: signer.address, to: executor, data: callData })
      || estimateGasForRoute(candidate.steps, candidate.provider, { chain: candidate.chain });
    const { gasLimit, overCeiling, ceiling } = dynamicGasLimit(gas, config, {
      hops: candidate.steps.length, congestion, latencyMs: candidate.confirmationLagMs ?? 0,
    });
    if (overCeiling) throw new Error(gasCeilingError(gasLimit, ceiling, candidate.chain));
    const nonce = await getNonce(rpcUrl, signer.address);
    const sent = await sendAndWait(rpcUrl, signer.priv, {
      nonce, maxPriorityFeePerGas: fees.maxPriorityFeePerGas, maxFeePerGas: fees.maxFeePerGas,
      gasLimit, to: executor, value: 0n, data: callData,
    }, cc.id);
    txHash = sent.hash;
    if (!sent.receipt || sent.receipt.status !== '0x1') {
      const err = new Error(`Transaction failed on ${candidate.chain}: ${sent.hash}`);
      err.revertedOnChain = !!sent.receipt;
      err.txHash = sent.hash;
      throw err;
    }
  } else {
    txHash = await submitSponsoredCall({
      config, chain: candidate.chain, cdpUrl: cdpEndpoint(config, candidate.chain), rpcUrl,
      owner: signer.address, ownerPriv: signer.priv,
      calls: [{ target: executor, data: callData }], chainId: cc.id, addLog, enforceGasCeiling: true,
    });
  }
  addLog?.('success', `Trade sent: ${txHash}`);
  const receipt = await getTxReceipt(rpcUrl, txHash);
  const success = !!receipt && receipt.status === '0x1';
  const gasUsed = receipt?.gasUsed ? parseInt(receipt.gasUsed, 16) : 0;
  const blockNumber = receipt?.blockNumber ? parseInt(receipt.blockNumber, 16) : 0;
  const settledProfit = success ? readSettledProfit(receipt, executor, candidate.startToken.address, providerNum) : null;
  if (success && settledProfit == null) {
    const err = new Error(`Transaction ${txHash} succeeded but its ArbExecuted profit event was missing or did not match the trade asset/provider.`);
    err.txHash = txHash;
    err.blockNumber = blockNumber;
    err.gasUsed = gasUsed;
    err.settlementUnverified = true;
    throw err;
  }
  return { txHash, success, gasUsed, blockNumber, settledProfit, sponsored: !direct, mode };
}
