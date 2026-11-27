// Deploy through the CDP-sponsored smart account, or directly from the unlocked signer
// EOA on chains where the user chose Direct EOA. Both paths use the same canonical
// CREATE2 factory address, so a launch is verifiable and predictable on every chain.
import { strip, kek } from './abi';
import { CHAINS } from './chainConfig';
import { rpc, isContract, getTxReceipt, getNonce, estimateGas } from './rpcProvider';
import { encodeConstructorArgs } from './executorAbi';
import { submitSponsoredCall, getSmartAccountAddress, CREATE2_PROXY } from './paymaster';
import { cdpEndpoint, isWalletAddress } from '@/lib/cdpPolicy';
import { chainMode, paymasterUrl } from '@/lib/chainExecution';
import { sendAndWait } from '@/lib/tx';
import { loadArtifact } from './contracts/artifact';

// One launch salt and one CREATE2 factory on every chain, with identical bytecode. A
// chain's executor address differs only because its flash-loan providers do, since the
// constructor takes that chain's own pools — nothing about the launch itself is
// chain-specific, so Base, Arbitrum, Polygon, BSC and the rest share the same recipe.
export const LAUNCH_SALT = '0x' + '0'.repeat(63) + '1';
export const launchSalt = () => LAUNCH_SALT;

// Returns the precompiled, integrity-checked ArbExecutor build (no in-browser compile needed).
export function compileContract() {
  return loadArtifact().then(a => ({ bytecode: a.bytecode, abi: a.abi, version: a.version + ' (verified build)' }));
}

export async function predictCreate2Address(rpcUrl, owner, aavePool, balancerVault, profitReceiver, bytecode, salt) {
  const init = strip(bytecode) + strip(encodeConstructorArgs(owner, aavePool, balancerVault, profitReceiver));
  const initHash = kek(init);
  const s = strip(salt).padStart(64, '0');
  const raw = 'ff' + strip(CREATE2_PROXY) + s + initHash;
  return '0x' + kek(raw).slice(-40);
}

async function feeData(rpcUrl) {
  let tip = 1000000n;
  try { tip = BigInt(await rpc(rpcUrl, 'eth_maxPriorityFeePerGas', [])); } catch { /* default tip */ }
  const block = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  const base = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
  const maxFee = base > 0n ? base * 2n + tip : BigInt(await rpc(rpcUrl, 'eth_gasPrice', []));
  return { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip };
}

export async function deployViaCdp({ config, chain = 'base', cdpUrl, rpcUrl, owner, ownerPriv, bytecode, aavePool, balancerVault, profitReceiver, addLog, chainId = 8453 }) {
  const salt = LAUNCH_SALT;
  const account = await getSmartAccountAddress(rpcUrl, owner);
  const predicted = await predictCreate2Address(rpcUrl, account, aavePool, balancerVault, profitReceiver, bytecode, salt);
  if (await isContract(rpcUrl, predicted)) {
    addLog?.('info', `Executor already deployed at ${predicted}`);
    return predicted;
  }
  const initCode = strip(bytecode) + strip(encodeConstructorArgs(account, aavePool, balancerVault, profitReceiver));
  // The 0x4e59 proxy accepts raw salt || creation code, not a Solidity ABI call.
  const callData = salt + initCode;
  addLog?.('execute', `Deploying ArbExecutor via CREATE2 (predicted ${predicted.slice(0, 10)}…)…`);
  const txHash = await submitSponsoredCall({
    config, chain, cdpUrl, rpcUrl, owner, ownerPriv,
    target: CREATE2_PROXY, callData, chainId, addLog,
  });
  const r = await getTxReceipt(rpcUrl, txHash);
  if (r && r.status === '0x1' && await isContract(rpcUrl, predicted)) return predicted;
  if (await isContract(rpcUrl, predicted)) return predicted;
  throw new Error('Deploy transaction failed or timed out');
}

// Direct launch: the signer EOA owns the executor and pays the chain's gas. No CDP
// project, portal or paymaster policy is involved.
export async function deployViaEoa({ chain, config, signer, bytecode, aavePool, balancerVault, profitReceiver, addLog }) {
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls[chain];
  const owner = signer.address;
  const salt = LAUNCH_SALT;
  const predicted = await predictCreate2Address(rpcUrl, owner, aavePool, balancerVault, profitReceiver, bytecode, salt);
  if (await isContract(rpcUrl, predicted)) {
    addLog?.('info', `Executor already launched at ${predicted}`);
    return { address: predicted, txHash: '', alreadyLaunched: true };
  }
  const initCode = strip(bytecode) + strip(encodeConstructorArgs(owner, aavePool, balancerVault, profitReceiver));
  const data = salt + initCode;
  const gas = await estimateGas(rpcUrl, { from: owner, to: CREATE2_PROXY, data }) || 3500000;
  const fees = await feeData(rpcUrl);
  const nonce = await getNonce(rpcUrl, owner);
  addLog?.('execute', `Launching ArbExecutor from the signer EOA on ${chain} (predicted ${predicted.slice(0, 10)}…)…`);
  const sent = await sendAndWait(rpcUrl, signer.priv, {
    nonce,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    maxFeePerGas: fees.maxFeePerGas,
    gasLimit: Math.ceil(gas * (Number(config.gas_multiplier) || 1.15)),
    to: CREATE2_PROXY,
    value: 0n,
    data,
  }, cc.id);
  if (!sent.receipt || sent.receipt.status !== '0x1' || !(await isContract(rpcUrl, predicted))) {
    throw new Error(`Executor launch failed on ${chain}. Fund the signer with that chain's native gas and retry.`);
  }
  return { address: predicted, txHash: sent.hash, alreadyLaunched: false };
}

export async function deployExecutor({ chain, config, signer, bytecode, addLog }) {
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls[chain];
  const aave = cc.flashLoanProviders.aave_v3?.pool || '0x0000000000000000000000000000000000000000';
  const bal = cc.flashLoanProviders.balancer?.vault || '0x0000000000000000000000000000000000000000';
  const profitReceiver = config.profit_destination_wallet;
  if (!isWalletAddress(profitReceiver)) throw new Error('Save a valid profit destination wallet before deploying.');

  // A launch is never blocked by a missing sponsorship endpoint: a chain with its own
  // bundler (CDP, Pimlico, Alchemy, any ERC-4337 provider) deploys through the smart
  // account, and a chain without one deploys straight from the signer EOA, which pays that
  // chain's gas. Same CREATE2 factory, same salt, same bytecode on every chain.
  const endpoint = paymasterUrl(config, chain);
  const sponsored = chainMode(config, chain) !== 'direct_eoa' && !!endpoint;
  if (!sponsored) {
    if (!signer) throw new Error(`Unlock the signer to launch ${CHAINS[chain]?.name || chain}: no bundler endpoint is saved for it, so the signer EOA pays that chain's gas.`);
    const out = await deployViaEoa({ chain, config, signer, bytecode, aavePool: aave, balancerVault: bal, profitReceiver, addLog });
    return out.address;
  }

  return deployViaCdp({
    config, chain, cdpUrl: cdpEndpoint(config, chain), rpcUrl, owner: signer.address, ownerPriv: signer.priv,
    bytecode, aavePool: aave, balancerVault: bal, profitReceiver, addLog, chainId: cc.id,
  });
}