// CREATE2 deployment helpers for the existing executor artifact. Existing Base deployment,
// bytecode, smart-account, settings, and nonce state are not mutated by prediction.
import { strip, kek } from './abi';
import { CHAINS } from './chainConfig';
import { rpc, isContract, getTxReceipt, getNonce, estimateGas, chainId as getChainId } from './rpcProvider';
import { encodeConstructorArgs } from './executorAbi';
import { submitSponsoredCall, getSmartAccountAddress, CREATE2_PROXY } from './paymaster';
import { cdpEndpoint, isWalletAddress } from '@/lib/cdpPolicy';
import { chainMode, paymasterUrl } from '@/lib/chainExecution';
import { sendAndWait } from '@/lib/tx';
import { loadArtifact } from './contracts/artifact';
import { SUPPORTED_CHAIN_IDS } from './supportedChains';

// Keep the existing salt stable to avoid changing Base's already-deployed address.
export const LAUNCH_SALT = '0x' + '0'.repeat(63) + '1';
export const launchSalt = () => LAUNCH_SALT;
const ZERO = '0x0000000000000000000000000000000000000000';
const ADDRESS = /^0x[\da-f]{40}$/i;
const BYTECODE = /^0x(?:[\da-f]{2})+$/i;

export function compileContract() {
  return loadArtifact().then(a => ({ bytecode: a.bytecode, abi: a.abi, version: a.version + ' (verified build)' }));
}

function validateLaunchInputs(owner, aavePool, balancerVault, profitReceiver, bytecode, salt) {
  for (const [label, address] of Object.entries({ owner, aavePool, balancerVault, profitReceiver })) {
    if (!ADDRESS.test(address || '')) throw new Error(`Invalid ${label} address for CREATE2 deployment.`);
  }
  if (!isWalletAddress(owner) || !isWalletAddress(profitReceiver)) throw new Error('Owner and profit destination must be valid, nonzero wallet addresses.');
  if (!BYTECODE.test(bytecode || '')) throw new Error('The verified executor bytecode is missing or malformed.');
  if (!/^0x[\da-f]{64}$/i.test(salt || '')) throw new Error('CREATE2 salt must be exactly 32 bytes.');
}

export async function predictCreate2Address(_rpcUrl, owner, aavePool, balancerVault, profitReceiver, bytecode, salt) {
  validateLaunchInputs(owner, aavePool, balancerVault, profitReceiver, bytecode, salt);
  const initCode = strip(bytecode) + strip(encodeConstructorArgs(owner, aavePool, balancerVault, profitReceiver));
  const initHash = kek(initCode);
  return '0x' + kek('ff' + strip(CREATE2_PROXY) + strip(salt) + initHash).slice(-40);
}

async function requireCreate2Factory(rpcUrl, chain) {
  const expected = CHAINS[chain]?.id;
  if (!expected || !SUPPORTED_CHAIN_IDS.includes(chain)) throw new Error(`Unsupported mainnet ${chain}; deployment is blocked.`);
  const actual = await getChainId(rpcUrl);
  if (actual !== expected) throw new Error(`RPC network mismatch for ${chain}: expected chain ${expected}, received ${actual}. No transaction was submitted.`);
  if (!(await isContract(rpcUrl, CREATE2_PROXY))) {
    throw new Error(`CREATE2 factory ${CREATE2_PROXY} is not deployed on this mainnet. Deployment is blocked; use a verified factory for that chain.`);
  }
}

function providerAddresses(chain) {
  const providers = CHAINS[chain]?.flashLoanProviders || {};
  const aavePool = providers.aave_v3?.pool || ZERO;
  const balancerVault = providers.balancer?.vault || ZERO;
  if (aavePool === ZERO && balancerVault === ZERO) {
    throw new Error(`No configured production flash-loan provider on ${chain}; refusing to deploy an executor that cannot execute arbitrage.`);
  }
  return { aavePool, balancerVault };
}

async function feeData(rpcUrl) {
  let tip = 1000000n;
  try { tip = BigInt(await rpc(rpcUrl, 'eth_maxPriorityFeePerGas', [])); } catch { /* use fallback tip */ }
  const block = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  const base = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
  const maxFeePerGas = base > 0n ? base * 2n + tip : BigInt(await rpc(rpcUrl, 'eth_gasPrice', []));
  return { maxFeePerGas, maxPriorityFeePerGas: tip };
}

export async function deployViaCdp({ config, chain = 'base', cdpUrl, rpcUrl, owner, ownerPriv, bytecode, aavePool, balancerVault, profitReceiver, addLog, chainId = 8453 }) {
  if (CHAINS[chain]?.id !== chainId) throw new Error(`Selected chain ${chain} does not match configured chain ID ${chainId}.`);
  if (!ADDRESS.test(owner || '') || !ownerPriv) throw new Error('Unlock the existing signer before requesting sponsored deployment.');
  await requireCreate2Factory(rpcUrl, chain);
  const account = await getSmartAccountAddress(rpcUrl, owner);
  const predicted = await predictCreate2Address(rpcUrl, account, aavePool, balancerVault, profitReceiver, bytecode, LAUNCH_SALT);
  if (await isContract(rpcUrl, predicted)) {
    addLog?.('info', `Executor already deployed at ${predicted}`);
    return predicted;
  }
  const initCode = strip(bytecode) + strip(encodeConstructorArgs(account, aavePool, balancerVault, profitReceiver));
  const callData = LAUNCH_SALT + initCode;
  addLog?.('execute', `Deploying existing ArbExecutor artifact through CREATE2 (${predicted.slice(0, 10)}…)…`);
  const txHash = await submitSponsoredCall({
    config, chain, cdpUrl, rpcUrl, owner, ownerPriv,
    calls: [{ target: CREATE2_PROXY, data: callData }], chainId, addLog,
  });
  const receipt = await getTxReceipt(rpcUrl, txHash);
  if (receipt?.status === '0x1' && await isContract(rpcUrl, predicted)) return predicted;
  if (await isContract(rpcUrl, predicted)) return predicted;
  throw new Error(`CREATE2 deployment did not produce code at predicted address ${predicted}.`);
}

export async function deployViaEoa({ chain, config, signer, bytecode, aavePool, balancerVault, profitReceiver, addLog }) {
  const cc = CHAINS[chain];
  if (!cc || !SUPPORTED_CHAIN_IDS.includes(chain)) throw new Error(`Unsupported mainnet ${chain}.`);
  const rpcUrl = config.rpc_urls[chain];
  if (!signer?.address || !signer?.priv) throw new Error('Unlock the existing signer for this session before deployment.');
  await requireCreate2Factory(rpcUrl, chain);
  const owner = signer.address;
  const predicted = await predictCreate2Address(rpcUrl, owner, aavePool, balancerVault, profitReceiver, bytecode, LAUNCH_SALT);
  if (await isContract(rpcUrl, predicted)) return { address: predicted, txHash: '', alreadyLaunched: true };
  const initCode = strip(bytecode) + strip(encodeConstructorArgs(owner, aavePool, balancerVault, profitReceiver));
  const data = LAUNCH_SALT + initCode;
  const estimatedGas = await estimateGas(rpcUrl, { from: owner, to: CREATE2_PROXY, data });
  if (!estimatedGas) throw new Error('RPC gas estimation failed; no deployment was submitted.');
  const fees = await feeData(rpcUrl);
  const nonce = await getNonce(rpcUrl, owner);
  const sent = await sendAndWait(rpcUrl, signer.priv, {
    nonce, maxPriorityFeePerGas: fees.maxPriorityFeePerGas, maxFeePerGas: fees.maxFeePerGas,
    gasLimit: Math.ceil(estimatedGas * (Number(config.gas_multiplier) || 1.15)),
    to: CREATE2_PROXY, value: 0n, data,
  }, cc.id);
  if (!sent.receipt || sent.receipt.status !== '0x1' || !(await isContract(rpcUrl, predicted))) {
    throw new Error(`CREATE2 deployment failed on ${chain}; check its mainnet RPC and native gas balance.`);
  }
  addLog?.('success', `Executor deployed on ${chain}: ${predicted}`);
  return { address: predicted, txHash: sent.hash, alreadyLaunched: false };
}

export async function deployExecutor({ chain, config, signer, bytecode, addLog }) {
  if (!SUPPORTED_CHAIN_IDS.includes(chain) || !CHAINS[chain]) throw new Error(`${chain} is not enabled for production deployment.`);
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls?.[chain];
  if (!rpcUrl) throw new Error(`No mainnet RPC configured for ${chain}.`);
  const { aavePool, balancerVault } = providerAddresses(chain);
  const profitReceiver = config.profit_destination_wallet;
  if (!isWalletAddress(profitReceiver)) throw new Error('Save a valid profit destination wallet before deploying.');
  if (!signer?.address || !signer?.priv) throw new Error('Unlock the existing signer for this session before deployment.');
  const endpoint = paymasterUrl(config, chain);
  const mode = chainMode(config, chain);
  const canSponsor = mode !== 'direct_eoa' && !!endpoint;
  if (canSponsor) {
    return deployViaCdp({
      config, chain, cdpUrl: cdpEndpoint(config, chain), rpcUrl, owner: signer.address,
      ownerPriv: signer.priv, bytecode, aavePool, balancerVault, profitReceiver,
      addLog, chainId: cc.id,
    });
  }
  const out = await deployViaEoa({ chain, config, signer, bytecode, aavePool, balancerVault, profitReceiver, addLog });
  return out.address;
}
