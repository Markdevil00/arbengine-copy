// ERC-4337 v0.7 via CDP Paymaster/Bundler (current CDP JSON-RPC shape):
//   • EntryPoint v0.7 and SimpleAccountFactory v0.7
//   • PackedUserOperation: accountGasLimits / gasFees as bytes32
//   • factory + factoryData instead of a single initCode field
//   • pm_getPaymasterStubData / pm_getPaymasterData returning paymaster, paymasterData,
//     paymasterVerificationGasLimit and paymasterPostOpGasLimit
//   • paymasterAndData packed for the signed hash as paymaster ‖ verificationGas ‖ postOpGas ‖ data
import { rpc } from '@/lib/rpcProvider';
import { strip, addrWord, word, selector, qty, requireAddress } from '@/lib/abi';
import { CHAINS } from '@/lib/chainConfig';
import { validateCdpUrl, requirePolicyConfirmation } from '@/lib/cdpPolicy';
import { signHash, eip191Hash, addressFromPriv } from '@/lib/secp256k1';
import { normalizeAccountCalls, encodeAccountCalls, verifyAccountCalls } from '@/lib/accountCalls';
import { INITIAL_GAS, applyGasEstimate, applyFinalPaymasterData, verifyFinalGas, packPaymasterAndData } from '@/lib/userOpGas';

export const ENTRY_POINT = '0x0000000071727De22E5E9d8BAf0edAc6f37da032'; // v0.7
export const ACCOUNT_FACTORY = '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985'; // SimpleAccountFactory v0.7
export const CREATE2_PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
export const SUPPORTED_CHAINS = Object.keys(CHAINS);
export const DEFAULT_SALT = 0n;

const submissionQueues = new Map();
const sel = (s) => selector(s);

export async function getSmartAccountAddress(rpcUrl, owner) {
  const data = '0x' + sel('getAddress(address,uint256)') + addrWord(owner) + word(DEFAULT_SALT);
  const out = await rpc(rpcUrl, 'eth_call', [{ to: ACCOUNT_FACTORY, data }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(out || '') || /^0x0{64}$/i.test(out)) {
    throw new Error('SimpleAccount v0.7 factory returned no valid account address. Check the chain RPC.');
  }
  return '0x' + out.slice(-40);
}

export async function validateCdpEndpoint(url, expectedChainId) {
  const u = validateCdpUrl(url, expectedChainId || 8453);
  const cid = await rpc(u, 'eth_chainId', []).catch(() => null);
  if (!cid) throw new Error('Endpoint did not respond to eth_chainId');
  const id = parseInt(cid, 16);
  if (expectedChainId && id !== expectedChainId) throw new Error(`Endpoint is chain ${id}, expected chain ${expectedChainId}`);
  let eps;
  try {
    const r = await rpc(u, 'eth_supportedEntryPoints', []);
    eps = Array.isArray(r) ? r : [r];
  } catch {
    throw new Error('Endpoint does not support eth_supportedEntryPoints');
  }
  if (!eps.map(e => e.toLowerCase()).includes(ENTRY_POINT.toLowerCase())) {
    throw new Error(`EntryPoint v0.7 (${ENTRY_POINT}) is not supported by this bundler. Update the CDP endpoint or its EntryPoint setting.`);
  }
  return { chainId: id, entryPoints: eps };
}

// factoryData = createAccount(owner, salt); the op carries factory + factoryData, and the
// signed hash packs them back into initCode exactly as v0.7 specifies.
export function buildInitCode(owner, deployed, salt = DEFAULT_SALT) {
  if (deployed) return { initCode: '0x', factory: '', factoryData: '' };
  const factoryData = '0x' + sel('createAccount(address,uint256)') + addrWord(owner) + word(salt);
  return { initCode: '0x' + strip(ACCOUNT_FACTORY) + strip(factoryData), factory: ACCOUNT_FACTORY, factoryData };
}

async function accountDeployed(rpcUrl, sender) {
  const code = await rpc(rpcUrl, 'eth_getCode', [sender, 'latest']);
  return !!code && code !== '0x';
}

function encodeBytes(hex) {
  const s = strip(hex || '0x');
  const len = s.length / 2;
  const pad = (64 - (s.length % 64)) % 64;
  return word(len) + s + '0'.repeat(pad);
}

// EntryPoint.getUserOpHash(PackedUserOperation) — the authority on how a v0.7 op is packed.
function encodeUserOpArgs(op) {
  const initCode = op.factory ? op.factory + strip(op.factoryData) : '0x';
  const accountGasLimits = word((BigInt(op.verificationGasLimit) << 128n) | BigInt(op.callGasLimit));
  const gasFees = word((BigInt(op.maxPriorityFeePerGas) << 128n) | BigInt(op.maxFeePerGas));
  const paymasterAndData = op.paymaster ? packPaymasterAndData(op) : '0x';
  const blobs = {
    initCode: encodeBytes(initCode),
    callData: encodeBytes(op.callData),
    paymasterAndData: encodeBytes(paymasterAndData),
    signature: encodeBytes(op.signature),
  };
  let off = 9 * 32;
  const offsets = {};
  for (const key of ['initCode', 'callData', 'paymasterAndData', 'signature']) {
    offsets[key] = off;
    off += blobs[key].length / 2;
  }
  const head = [
    addrWord(op.sender),
    word(op.nonce),
    word(offsets.initCode),
    word(offsets.callData),
    accountGasLimits,
    word(op.preVerificationGas),
    gasFees,
    word(offsets.paymasterAndData),
    word(offsets.signature),
  ].join('');
  return '0x' + head + blobs.initCode + blobs.callData + blobs.paymasterAndData + blobs.signature;
}

export async function computeUserOpHash(rpcUrl, op) {
  const data = '0x' + sel('getUserOpHash((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes))') + word(32) + strip(encodeUserOpArgs(op));
  const out = await rpc(rpcUrl, 'eth_call', [{ to: ENTRY_POINT, data }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(out || '') || /^0x0{64}$/i.test(out)) throw new Error('EntryPoint v0.7 returned no valid UserOperation hash; operation blocked.');
  return out;
}

export function buildUserOp({ sender, nonce, factory, factoryData, callData, fees, signature = '0x' }) {
  return {
    sender,
    nonce: qty(nonce),
    ...(factory ? { factory, factoryData } : {}),
    callData,
    ...INITIAL_GAS,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    signature,
  };
}

// The JSON shape CDP's v0.7 bundler accepts: packed fields stay separate, quantities hex.
export function toRpcOp(op) {
  return {
    sender: op.sender,
    nonce: qty(op.nonce),
    ...(op.factory ? { factory: op.factory, factoryData: op.factoryData } : {}),
    callData: op.callData,
    callGasLimit: qty(op.callGasLimit),
    verificationGasLimit: qty(op.verificationGasLimit),
    preVerificationGas: qty(op.preVerificationGas),
    maxFeePerGas: qty(op.maxFeePerGas),
    maxPriorityFeePerGas: qty(op.maxPriorityFeePerGas),
    ...(op.paymaster ? {
      paymaster: op.paymaster,
      paymasterVerificationGasLimit: qty(op.paymasterVerificationGasLimit),
      paymasterPostOpGasLimit: qty(op.paymasterPostOpGasLimit),
      paymasterData: op.paymasterData || '0x',
    } : {}),
    signature: op.signature,
  };
}

async function feeData(rpcUrl, bundlerUrl) {
  try {
    const p = await rpc(bundlerUrl, 'pimlico_getUserOperationGasPrice', []);
    if (p?.fast?.maxFeePerGas) {
      return { maxFeePerGas: qty(BigInt(p.fast.maxFeePerGas)), maxPriorityFeePerGas: qty(BigInt(p.fast.maxPriorityFeePerGas)) };
    }
  } catch { /* not every bundler exposes it */ }
  let tip = 1000000n;
  try { tip = BigInt(await rpc(rpcUrl, 'eth_maxPriorityFeePerGas', [])); } catch { /* default tip */ }
  const block = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  const base = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
  if (base === 0n) {
    const gp = BigInt(await rpc(rpcUrl, 'eth_gasPrice', []));
    return { maxFeePerGas: qty(gp), maxPriorityFeePerGas: qty(tip) };
  }
  return { maxFeePerGas: qty(base * 2n + tip), maxPriorityFeePerGas: qty(tip) };
}

// Build and sign without submitting. Only preview may omit the local policy acknowledgement.
export async function prepareUserOperation({ config, chain = 'base', cdpUrl, rpcUrl, owner, ownerPriv, target, callData, calls, value = 0n, chainId = 8453, addLog, preview = false }) {
  if (!SUPPORTED_CHAINS.includes(chain)) throw new Error(`${chain} is not a supported execution chain.`);
  if (CHAINS[chain]?.id !== chainId) throw new Error('The selected chain and its network id do not match.');
  requireAddress(owner, 'Signer');
  if (!ownerPriv || addressFromPriv(ownerPriv).toLowerCase() !== owner.toLowerCase()) throw new Error('Unlock the matching system signer to sign this UserOperation.');
  const requested = normalizeAccountCalls(calls ?? [{ target, data: callData, value }]);
  const encoded = encodeAccountCalls(requested);
  verifyAccountCalls(encoded, requested);
  const endpoint = validateCdpUrl(cdpUrl || '', chainId);
  const readChain = Number(BigInt(await rpc(rpcUrl, 'eth_chainId', [])));
  if (readChain !== chainId) throw new Error('Read RPC and CDP sponsorship chain do not match.');
  const sender = await getSmartAccountAddress(rpcUrl, owner);
  if (!preview) for (const call of requested) requirePolicyConfirmation(config, chain, sender, call.target);
  const deployed = await accountDeployed(rpcUrl, sender);
  if (deployed) {
    const [accountOwner, accountEntryPoint] = await Promise.all(['owner()', 'entryPoint()'].map(signature => rpc(rpcUrl, 'eth_call', [{ to: sender, data: '0x' + sel(signature) }, 'latest'])));
    if (strip(accountOwner).slice(-40) !== strip(owner) || strip(accountEntryPoint).slice(-40) !== strip(ENTRY_POINT)) {
      throw new Error('Smart-account owner or EntryPoint does not match this signer and v0.7 execution.');
    }
  }
  const init = buildInitCode(owner, deployed);
  const nonceRaw = await rpc(rpcUrl, 'eth_call', [{ to: ENTRY_POINT, data: '0x' + sel('getNonce(address,uint192)') + addrWord(sender) + word(0) }, 'latest']);
  const fees = await feeData(rpcUrl, endpoint);
  const op = buildUserOp({ sender, nonce: BigInt(nonceRaw), factory: init.factory, factoryData: init.factoryData, callData: encoded, fees });
  const signCurrent = async () => {
    const hash = await computeUserOpHash(rpcUrl, op);
    const sig = await signHash(ownerPriv, eip191Hash(hash));
    if (sig.v !== 0 && sig.v !== 1) throw new Error('Signer produced an unsupported recovery ID.');
    op.signature = '0x' + strip(sig.r) + strip(sig.s) + (27 + sig.v).toString(16);
    return hash;
  };
  const context = config?.cdp_policy_id ? { policyId: config.cdp_policy_id } : {};
  const params = () => [toRpcOp(op), ENTRY_POINT, qty(chainId), context];

  await signCurrent();
  addLog?.('info', `Requesting CDP sponsorship for ${sender.slice(0, 10)}… (EntryPoint v0.7)`);
  const stub = await rpc(endpoint, 'pm_getPaymasterStubData', params(), 30000);
  applyFinalPaymasterData(op, stub);
  if (stub.maxFeePerGas) op.maxFeePerGas = qty(BigInt(stub.maxFeePerGas));
  if (stub.maxPriorityFeePerGas) op.maxPriorityFeePerGas = qty(BigInt(stub.maxPriorityFeePerGas));
  await signCurrent(); // Stub data changes the hash; sign BEFORE trace simulation.
  const estimated = await rpc(endpoint, 'eth_estimateUserOperationGas', [toRpcOp(op), ENTRY_POINT], 45000);
  applyGasEstimate(op, estimated, config);
  await signCurrent(); // Gas changes the hash; sign BEFORE requesting final sponsorship.
  const final = await rpc(endpoint, 'pm_getPaymasterData', params(), 45000);
  applyFinalPaymasterData(op, final);
  const opHash = await signCurrent(); // Final paymaster data changes the hash again.
  verifyAccountCalls(op.callData, requested);

  // Verify the actual recovery byte and ECDSA signature using Ethereum's ecrecover precompile.
  const recoveryData = eip191Hash(opHash) + word(parseInt(op.signature.slice(-2), 16)) + op.signature.slice(2, 130);
  const recovered = await rpc(rpcUrl, 'eth_call', [{ to: '0x0000000000000000000000000000000000000001', data: recoveryData }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(recovered || '') || strip(recovered).slice(-40) !== strip(owner)) {
    throw new Error('UserOperation signature does not recover the system signer; operation blocked.');
  }
  const finalEstimate = await rpc(endpoint, 'eth_estimateUserOperationGas', [toRpcOp(op), ENTRY_POINT], 45000);
  verifyFinalGas(op, finalEstimate); // Never mutate the final signed, sponsored payload.
  addLog?.('info', `Signed v0.7 batch verified (${requested.length} calls). Gas: call ${BigInt(op.callGasLimit)}, verification ${BigInt(op.verificationGasLimit)}, pre-verification ${BigInt(op.preVerificationGas)}, paymaster ${BigInt(op.paymasterVerificationGasLimit)}/${BigInt(op.paymasterPostOpGasLimit)}`);
  return { op, opHash, signature: op.signature, sender, accountDeployed: deployed, ...init, estimated, finalEstimate, chainId, calls: requested.map(call => ({ ...call, value: call.value.toString() })) };
}

export function submitSponsoredCall(args) {
  const key = `${args.chainId || 8453}:${args.owner}`;
  const next = (submissionQueues.get(key) || Promise.resolve()).catch(() => {}).then(() => sendSponsoredCall(args));
  submissionQueues.set(key, next);
  return next;
}

async function sendSponsoredCall(args) {
  const { cdpUrl, chainId = 8453, addLog } = args;
  const prepared = await prepareUserOperation({ ...args, preview: false });
  const endpoint = validateCdpUrl(cdpUrl, chainId);
  if (!prepared.signature) throw new Error('UserOperation was not signed.');

  addLog?.('info', `UserOp signed (${prepared.opHash.slice(0, 10)}…) — submitting to the v0.7 bundler`);
  const opHash = await rpc(endpoint, 'eth_sendUserOperation', [toRpcOp(prepared.op), ENTRY_POINT], 30000);
  addLog?.('info', `UserOp ${opHash.slice(0, 10)}… submitted — waiting for inclusion`);

  for (let i = 0; i < 90; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const r = await rpc(endpoint, 'eth_getUserOperationReceipt', [opHash]).catch(() => null);
    if (r) {
      if (!r.success) throw new Error(`UserOp reverted (tx ${r.receipt?.transactionHash})`);
      return r.receipt.transactionHash;
    }
  }
  throw new Error('UserOp inclusion timeout');
}