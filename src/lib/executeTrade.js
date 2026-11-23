// All state-changing calls use the user's CDP policy; no paid fallback.
import { strip, addrWord, selector } from './abi';
import { keccak_256 } from 'js-sha3';
import { CHAINS } from './chainConfig';
import { rpc, getTxReceipt } from './rpcProvider';
import { encodeExecuteCall, PROVIDER_NUM } from './executorAbi';
import { submitSponsoredCall, getSmartAccountAddress } from './paymaster';
import { cdpEndpoint, isWalletAddress, requirePolicyConfirmation } from '@/lib/cdpPolicy';
import { chainMode } from '@/lib/chainExecution';

const EXEC = selector('execute(uint8,address,uint256,uint256,(uint8,address,address,address,uint24,bool,address,uint256)[])');
const OPERATOR = selector('operator()');

export async function executeTrade({ candidate, config, signer, addLog }) {
  const cc = CHAINS[candidate.chain];
  const rpcUrl = config.rpc_urls[candidate.chain];
  const executor = (config.executor_contracts || {})[candidate.chain];
  if (!executor) throw new Error(`No executor on ${candidate.chain}`);

  const mode = chainMode(config, candidate.chain);
  if (mode === 'scan_only') throw new Error(`${candidate.chain} is set to scan only. Choose an execution mode for it in Settings.`);

  const cdpUrl = cdpEndpoint(config, candidate.chain);
  const account = await getSmartAccountAddress(rpcUrl, signer.address);
  requirePolicyConfirmation(config, candidate.chain, account, executor);
  const op = await rpc(rpcUrl, 'eth_call', [{ to: executor, data: '0x' + OPERATOR }, 'latest']);
  const owner = await rpc(rpcUrl, 'eth_call', [{ to: executor, data: '0x' + selector('owner()') }, 'latest']);
  const accountAddr = account.toLowerCase();
  const isOwner = '0x' + owner.slice(-40).toLowerCase() === accountAddr;
  const isOperator = '0x' + op.slice(-40).toLowerCase() === accountAddr;
  if (!isOwner && !isOperator) throw new Error('Executor must authorize the CDP smart account, not the signer EOA. Redeploy through the sponsored deployment flow.');
  if (!isWalletAddress(config.profit_destination_wallet)) throw new Error('Save a valid profit destination wallet first.');
  // Bridged: the remote leg sends profit to the Base smart account address, which your
  // Base CDP policy already sponsors — so bridged profit lands where it can be swept,
  // without a third-party bridge contract.
  const bridged = mode === 'bridged' && candidate.chain !== 'base';
  const receiverTarget = bridged
    ? await getSmartAccountAddress(config.rpc_urls.base, signer.address)
    : config.profit_destination_wallet;
  const calls = [];
  const receiver = await rpc(rpcUrl, 'eth_call', [{ to: executor, data: '0x' + selector('profitReceiver()') }, 'latest']);
  if (('0x' + receiver.slice(-40)).toLowerCase() !== receiverTarget.toLowerCase()) {
    if (!isOwner) throw new Error('Only the executor owner can change its profit destination. Redeploy with the saved destination.');
    calls.push({ target: executor, data: '0x' + selector('setProfitReceiver(address)') + addrWord(receiverTarget) });
  }

  // Require half the expected net profit — safe against quote drift, still profitable.
  const minProfit = candidate.netUsd > 0 ? BigInt(Math.floor(Number(candidate.steps[0].amountIn) * candidate.netUsd / Math.max(candidate.sizeUsd, 1) / 2)) : 1n;
  const callData = encodeExecuteCall(
    PROVIDER_NUM[candidate.provider] ?? 0,
    candidate.startToken.address,
    candidate.steps[0].amountIn,
    minProfit,
    candidate.steps
  );

  calls.push({ target: executor, data: callData });
  addLog?.('info', `Submitting ${calls.length} call(s) on ${candidate.chain} via ${mode}${bridged ? ' — profit consolidates on the Base smart account' : ''}…`);
  const txHash = await submitSponsoredCall({
    config, chain: candidate.chain, cdpUrl, rpcUrl,
    owner: signer.address, ownerPriv: signer.priv,
    calls, chainId: cc.id, addLog,
  });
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
  return { txHash, success, gasUsed, blockNumber, settledProfit, sponsored: true, mode, bridged };
}