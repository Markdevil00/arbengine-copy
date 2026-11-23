// ERC-4337 v0.6 through the CDP Paymaster/Bundler endpoint, matching CDP's documented
// JSON-RPC shape exactly (docs.cdp.coinbase.com/api-reference/json-rpc-api/paymaster):
//   • EntryPoint v0.6 0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789 — the EntryPoint CDP
//     Paymaster sponsors, so eth_supportedEntryPoints must list it
//   • SimpleAccountFactory v0.6; initCode = factory (20 bytes) ++ factoryData
//   • UserOperation carries initCode and paymasterAndData, not v0.7 packed fields
//   • pm_getPaymasterStubData / pm_getPaymasterData params:
//     [userOp, entryPoint, chainId (hex), { policyId }] and both return paymasterAndData
//   • the signed hash packs paymasterAndData as paymaster ‖ validUntil ‖ validAfter ‖ data
import { rpc } from '@/lib/rpcProvider';
import { strip, addrWord, word, selector, qty, requireAddress } from '@/lib/abi';
import { CHAINS } from '@/lib/chainConfig';
import { validateCdpUrl, requirePolicyConfirmation } from '@/lib/cdpPolicy';
import { signHash, eip191Hash, addressFromPriv } from '@/lib/secp256k1';
import { normalizeAccountCalls, encodeAccountCalls, verifyAccountCalls } from '@/lib/accountCalls';
import { INITIAL_GAS, applyGasEstimate, applyFinalPaymasterData, verifyFinalGas } from '@/lib/userOpGas';
import { congestionFromFees, dynamicGasMultiplier, gasCeilingError } from '@/lib/dynamicParams';

export const ENTRY_POINT = '0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789'; // v0.6
export const ACCOUNT_FACTORY = '0x9406Cc6185a346906296840746125a0E44976454'; // SimpleAccountFactory v0.6
export const CREATE2_PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
export const SUPPORTED_CHAINS = Object.keys(CHAINS);
export const DEFAULT_SALT = 0n;

const submissionQueues = new Map();
const entryPointCache = new Map();
const sel = (s) => selector(s);

export async function getSmartAccountAddress(rpcUrl, owner) {
  const data = '0x' + sel('getAddress(address,uint256)') + addrWord(owner) + word(DEFAULT_SALT);
  const out = await rpc(rpcUrl, 'eth_call', [{ to: ACCOUNT_FACTORY, data }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(out || '') || /^0x0{64}$/i.test(out)) {
    throw new Error('SimpleAccount v0.6 factory returned no valid account address. Check the chain RPC.');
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
  if (!eps.map(e => String(e).toLowerCase()).includes(ENTRY_POINT.toLowerCase())) {
    throw new Error(`EntryPoint v0.6 (${ENTRY_POINT}) is not supported by this bundler.`);
  }
  return { chainId: id, entryPoints: eps };
}

// A v0.7-only endpoint rejects a v0.6 op with an opaque "failed to trace calls". Check the
// advertised EntryPoint first (cached per endpoint) so the cause is named, not guessed.
async function assertEntryPoint(endpoint) {
  const hit = entryPointCache.get(endpoint);
  if (hit && Date.now() - hit.at < 300000) return;
  let eps;
  try {
    const r = await rpc(endpoint, 'eth_supportedEntryPoints', []);
    eps = (Array.isArray(r) ? r : [r]).map(e => String(e).toLowerCase());
  } catch {
    return; // an endpoint without the method gets its chance at the stub call
  }
  if (!eps.includes(ENTRY_POINT.toLowerCase())) {
    throw new Error(`This sponsorship endpoint does not list EntryPoint v0.6 (${ENTRY_POINT}). CDP Paymaster sponsors v0.6 only: point the endpoint at a v0.6 bundler or update the EntryPoint.`);
  }
  entryPointCache.set(endpoint, { at: Date.now() });
}

// initCode = factory (20 bytes) ++ factoryData, and empty once the account exists.
// factoryData = createAccount(owner, salt).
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

// EntryPoint.getUserOpHash(UserOperation) — the authority on how a v0.6 op is packed.
function encodeUserOpArgs(op) {
  const blobs = {
    initCode: encodeBytes(op.initCode),
    callData: encodeBytes(op.callData),
    paymasterAndData: encodeBytes(op.paymasterAndData),
    signature: encodeBytes(op.signature),
  };
  const headLen = 11 * 32;
  let off = headLen;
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
    word(BigInt(op.callGasLimit)),
    word(BigInt(op.verificationGasLimit)),
    word(BigInt(op.preVerificationGas)),
    word(BigInt(op.maxFeePerGas)),
    word(BigInt(op.maxPriorityFeePerGas)),
    word(offsets.paymasterAndData),
    word(offsets.signature),
  ].join('');
  return '0x' + head + blobs.initCode + blobs.callData + blobs.paymasterAndData + blobs.signature;
}

export async function computeUserOpHash(rpcUrl, op) {
  const data = '0x' + sel('getUserOpHash((address,uint256,bytes,bytes,uint256,uint256,uint256,uint256,uint256,bytes,bytes))') + word(32) + strip(encodeUserOpArgs(op));
  const out = await rpc(rpcUrl, 'eth_call', [{ to: ENTRY_POINT, data }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(out || '') || /^0x0{64}$/i.test(out)) throw new Error('EntryPoint v0.6 returned no valid UserOperation hash; operation blocked.');
  return out;
}

// An unsigned object exists locally only, and is signed before any remote request.
export function buildUserOp({ sender, nonce, initCode, callData, fees, signature = '0x', paymasterAndData = '0x' }) {
  return {
    sender,
    nonce: qty(nonce),
    initCode: initCode || '0x',
    callData,
    ...INITIAL_GAS,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    paymasterAndData,
    signature,
  };
}

// The documented request body: no empty paymasterAndData before the paymaster supplies one.
function rpcOp(op) {
  const { paymasterAndData, ...rest } = op;
  return paymasterAndData && paymasterAndData !== '0x' ? { ...rest, paymasterAndData } : rest;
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
  await assertEntryPoint(endpoint);
  const readChain = Number(BigInt(await rpc(rpcUrl, 'eth_chainId', [])));
  if (readChain !== chainId) throw new Error('Read RPC and CDP sponsorship chain do not match.');
  const sender = await getSmartAccountAddress(rpcUrl, owner);
  if (!preview) for (const call of requested) requirePolicyConfirmation(config, chain, sender, call.target);
  const deployed = await accountDeployed(rpcUrl, sender);
  if (deployed) {
    const [accountOwner, accountEntryPoint] = await Promise.all(['owner()', 'entryPoint()'].map(signature => rpc(rpcUrl, 'eth_call', [{ to: sender, data: '0x' + sel(signature) }, 'latest'])));
    if (strip(accountOwner).slice(-40) !== strip(owner) || strip(accountEntryPoint).slice(-40) !== strip(ENTRY_POINT)) {
      throw new Error('Smart-account owner or EntryPoint does not match this signer and v0.6 execution.');
    }
  }
  const init = buildInitCode(owner, deployed);
  const nonceRaw = await rpc(rpcUrl, 'eth_call', [{ to: ENTRY_POINT, data: '0x' + sel('getNonce(address,uint192)') + addrWord(sender) + word(0) }, 'latest']);
  const fees = await feeData(rpcUrl, endpoint);
  const op = buildUserOp({ sender, nonce: BigInt(nonceRaw), initCode: init.initCode, callData: encoded, fees });
  const signCurrent = async () => {
    const hash = await computeUserOpHash(rpcUrl, op);
    const sig = await signHash(ownerPriv, eip191Hash(hash));
    if (sig.v !== 0 && sig.v !== 1) throw new Error('Signer produced an unsupported recovery ID.');
    op.signature = '0x' + strip(sig.r) + strip(sig.s) + (27 + sig.v).toString(16);
    return hash;
  };
  const context = config?.cdp_policy_id ? { policyId: config.cdp_policy_id } : {};
  const params = () => [rpcOp(op), ENTRY_POINT, qty(chainId), context];

  await signCurrent();
  addLog?.('info', `Requesting CDP sponsorship for ${sender.slice(0, 10)}… (EntryPoint v0.6)`);
  const stub = await rpc(endpoint, 'pm_getPaymasterStubData', params(), 30000);
  applyFinalPaymasterData(op, stub);
  if (stub.maxFeePerGas) op.maxFeePerGas = qty(BigInt(stub.maxFeePerGas));
  if (stub.maxPriorityFeePerGas) op.maxPriorityFeePerGas = qty(BigInt(stub.maxPriorityFeePerGas));
  await signCurrent(); // Stub data changes the hash; sign BEFORE trace simulation.
  const estimated = await rpc(endpoint, 'eth_estimateUserOperationGas', [rpcOp(op), ENTRY_POINT], 45000);
  // Headroom follows the live fee market, capped by the user's own multiplier.
  const headroom = dynamicGasMultiplier(config, {
    hops: Number(config?.max_hops) || 4, congestion: congestionFromFees(fees),
  });
  applyGasEstimate(op, estimated, { ...config, gas_multiplier: headroom }, deployed);
  // The user's max-gas ceiling: refuse before sponsorship rather than send a route that
  // cannot fit under it.
  const gasCeiling = Math.max(0, Math.floor(Number(config?.max_gas_limit) || 0));
  // Only an estimated call gas is a requirement: when the bundler omits the field the op
  // keeps its initial budget, and measuring that placeholder against the ceiling refused
  // calls that were never priced (a settings op needs ~50k, not 5M).
  if (gasCeiling > 0 && estimated?.callGasLimit != null && BigInt(op.callGasLimit) > BigInt(gasCeiling)) {
    throw new Error(gasCeilingError(op.callGasLimit, gasCeiling));
  }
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
  const finalEstimate = await rpc(endpoint, 'eth_estimateUserOperationGas', [rpcOp(op), ENTRY_POINT], 45000);
  verifyFinalGas(op, finalEstimate); // Never mutate the final signed, sponsored payload.
  addLog?.('info', `Signed v0.6 batch verified (${requested.length} calls). Gas: call ${BigInt(op.callGasLimit)}, verification ${BigInt(op.verificationGasLimit)}, pre-verification ${BigInt(op.preVerificationGas)}`);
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

  addLog?.('info', `UserOp signed (${prepared.opHash.slice(0, 10)}…) — submitting to the v0.6 bundler`);
  const opHash = await rpc(endpoint, 'eth_sendUserOperation', [prepared.op, ENTRY_POINT], 30000);
  addLog?.('info', `UserOp ${opHash.slice(0, 10)}… submitted — waiting for inclusion`);

  for (let i = 0; i < 90; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const r = await rpc(endpoint, 'eth_getUserOperationReceipt', [opHash]).catch(() => null);
    if (r) {
      if (!r.success) {
        // Included and reverted: the path failed on chain, so the caller may cool it down.
        // A rejected submission or an inclusion timeout stays untagged, because that is the
        // client or transport failing, not the route.
        const err = new Error(`UserOp reverted (tx ${r.receipt?.transactionHash})`);
        err.revertedOnChain = true;
        throw err;
      }
      return r.receipt.transactionHash;
    }
  }
  throw new Error('UserOp inclusion timeout');
}