// Deploy only through the user's CDP-sponsored smart account; never a paid EOA.
import { strip, kek } from './abi';
import { CHAINS } from './chainConfig';
import { rpc, isContract, getTxReceipt, getCode } from './rpcProvider';
import { encodeConstructorArgs } from './executorAbi';
import { submitSponsoredCall, getSmartAccountAddress } from './paymaster';
import { cdpEndpoint, isWalletAddress } from '@/lib/cdpPolicy';
import { loadArtifact } from './contracts/artifact';

const CREATE2_PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';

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

export async function deployViaCdp({ config, chain = 'base', cdpUrl, rpcUrl, owner, ownerPriv, bytecode, aavePool, balancerVault, profitReceiver, addLog, chainId = 8453 }) {
  const salt = '0x' + '0'.repeat(63) + '1';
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
  // fall back to scanning: the CREATE2 proxy emits no event, so use the predicted addr.
  if (await isContract(rpcUrl, predicted)) return predicted;
  throw new Error('Deploy transaction failed or timed out');
}


export async function deployExecutor({ chain, config, signer, bytecode, addLog }) {
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls[chain];
  const aave = cc.flashLoanProviders.aave_v3?.pool || '0x0000000000000000000000000000000000000000';
  const bal = cc.flashLoanProviders.balancer?.vault || '0x0000000000000000000000000000000000000000';
  const profitReceiver = config.profit_destination_wallet;
  if (!isWalletAddress(profitReceiver)) throw new Error('Save a valid profit destination wallet before deploying.');
  const cdpUrl = cdpEndpoint(config, chain);
  return deployViaCdp({
    config, chain, cdpUrl, rpcUrl, owner: signer.address, ownerPriv: signer.priv,
    bytecode, aavePool: aave, balancerVault: bal, profitReceiver, addLog, chainId: cc.id,
  });
}