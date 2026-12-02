// ERC-4337 v0.6 through the CDP Paymaster/Bundler endpoint.
import { rpc } from '@/lib/rpcProvider';
import { strip, addrWord, word, selector, qty, requireAddress } from '@/lib/abi';
import { CHAINS } from '@/lib/chainConfig';
import { validateCdpUrl, requirePolicyConfirmation } from '@/lib/cdpPolicy';
import { signHash, eip191Hash, addressFromPriv } from '@/lib/secp256k1';
import { normalizeAccountCalls, encodeAccountCalls, verifyAccountCalls } from '@/lib/accountCalls';
import { GAS_FIELDS, applyGasEstimate, applyFinalPaymasterData } from '@/lib/userOpGas';
import { readUserOperationEvent } from '@/lib/userOpReceipt';
import { dynamicGasMultiplier, congestionFromFees } from '@/lib/dynamicParams';

export const ENTRY_POINT = '0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789';
export const ACCOUNT_FACTORY = '0x9406Cc6185a346906296840746125a0E44976454';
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

async function assertEntryPoint(endpoint) {
  const hit = entryPointCache.get(endpoint);
  if (hit && Date.now() - hit.at < 300000) return;
  let eps;
  try {
    const r = await rpc(endpoint, 'eth_supportedEntryPoints', []);
    eps = (Array.isArray(r) ? r : [r]).map(e => String(e).toLowerCase());
  } catch {
    return;
  }
  if (!eps.includes(ENTRY_POINT.toLowerCase())) {
    throw new Error(`This sponsorship endpoint does not list EntryPoint v0.6 (${ENTRY_POINT}).`);
  }
  entryPointCache.set(endpoint, { at: Date.now() });
}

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
    addrWord(op.sender), word(op.nonce), word(offsets.initCode), word(offsets.callData),
    word(BigInt(op.callGasLimit ?? 0)), word(BigInt(op.verificationGasLimit ?? 0)), word(BigInt(op.preVerificationGas ?? 0)),
    word(BigInt(op.maxFeePerGas)), word(BigInt(op.maxPriorityFeePerGas)), word(offsets.paymasterAndData), word(offsets.signature),
  ].join('');
  return '0x' + head + blobs.initCode + blobs.callData + blobs.paymasterAndData + blobs.signature;
}

export async function computeUserOpHash(rpcUrl, op) {
  const data = '0x' + sel('getUserOpHash((address,uint256,bytes,bytes,uint256,uint256,uint256,uint256,uint256,bytes,bytes))') + word(32) + strip(encodeUserOpArgs(op));
  const out = await rpc(rpcUrl, 'eth_call', [{ to: ENTRY_POINT, data }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(out || '') || /^0x0{64}$/i.test(out)) throw new Error('EntryPoint v0.6 returned no valid UserOperation hash; operation blocked.');
  return out;
}

export function buildUserOp({ sender, nonce, initCode, callData, fees, signature = '0x', paymasterAndData = '0x' }) {
  return {
    sender,
    nonce: qty(nonce),
    initCode: initCode || '0x',
    callData,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    paymasterAndData,
    signature,
  };
}

const GAS_KEYS = [
  'callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas',
  'paymasterVerificationGasLimit', 'paymasterPostOpGasLimit',
];

// Every gas and fee figure a bundler or paymaster response carried, as exact decimal strings and
// otherwise untouched. Nothing is derived here: a key appears only if the response included it.
const bundlerFigures = (...sources) => {
  const out = {};
  for (const key of GAS_KEYS) {
    const hit = sources.find(source => source?.[key] != null);
    if (hit) out[key] = String(BigInt(hit[key]));
  }
  return out;
};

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
  // The node's own quote, used verbatim: no invented tip and no doubled base fee, so the
  // operation's limits match the price the chain charges instead of overstating it.
  const [gp, tip] = await Promise.all([
    rpc(rpcUrl, 'eth_gasPrice', []).catch(() => null),
    rpc(rpcUrl, 'eth_maxPriorityFeePerGas', []).catch(() => null),
  ]);
  if (!gp) throw new Error('The node returned no gas price; the operation was not built.');
  return { maxFeePerGas: qty(BigInt(gp)), maxPriorityFeePerGas: qty(tip ? BigInt(tip) : 0n) };
}

export async function prepareUserOperation({ config, chain = 'base', cdpUrl, rpcUrl, owner, ownerPriv, target, callData, calls, value = 0n, chainId = 8453, addLog, preview = false, enforceGasCeiling = false }) {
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
  // Headroom comes from the operator's own configured ceiling (gas_multiplier, dynamic when
  // enabled), never from a fixed constant, so execution gas cannot run short on a fee move.
  const headroomBps = Math.round(dynamicGasMultiplier(config, {
    hops: requested.length, congestion: congestionFromFees(fees), latencyMs: 0,
  }) * 10000);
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
  // Sponsorship is attached before any gas is measured: the account holds no deposit of its own,
  // so an unsponsored estimate is refused and the operation never receives limits. The stub
  // carries the paymaster's own gas fields, and the estimate that follows measures this exact
  // sponsored operation, so every limit still comes from the bundler.
  addLog?.('info', `Requesting sponsorship for ${sender.slice(0, 10)}… (EntryPoint v0.6)`);
  const stub = await rpc(endpoint, 'pm_getPaymasterStubData', params(), 30000);
  applyFinalPaymasterData(op, stub);
  if (stub.maxFeePerGas) op.maxFeePerGas = qty(BigInt(stub.maxFeePerGas));
  if (stub.maxPriorityFeePerGas) op.maxPriorityFeePerGas = qty(BigInt(stub.maxPriorityFeePerGas));
  await signCurrent();
  const estimated = await rpc(endpoint, 'eth_estimateUserOperationGas', [rpcOp(op), ENTRY_POINT], 45000);
  // Gas limits are the bundler's own numbers plus the configured headroom.
  applyGasEstimate(op, estimated, headroomBps);
  // No application, paymaster, or trade gas ceiling is enforced.
  void enforceGasCeiling;
  await signCurrent();
  const final = await rpc(endpoint, 'pm_getPaymasterData', params(), 45000);
  applyFinalPaymasterData(op, final);
  let opHash = await signCurrent();
  verifyAccountCalls(op.callData, requested);

  const recoveryData = eip191Hash(opHash) + word(parseInt(op.signature.slice(-2), 16)) + op.signature.slice(2, 130);
  const recovered = await rpc(rpcUrl, 'eth_call', [{ to: '0x0000000000000000000000000000000000000001', data: recoveryData }, 'latest']);
  if (!/^0x[\da-f]{64}$/i.test(recovered || '') || strip(recovered).slice(-40) !== strip(owner)) {
    throw new Error('UserOperation signature does not recover the system signer; operation blocked.');
  }
  const finalEstimate = await rpc(endpoint, 'eth_estimateUserOperationGas', [rpcOp(op), ENTRY_POINT], 45000);
  // The signed operation carries the bundler's latest estimate plus the configured headroom,
  // so the limits inside the UserOperation never drift from what the bundler just measured.
  const expected = {};
  applyGasEstimate(expected, finalEstimate, headroomBps);
  if (GAS_FIELDS.some(f => String(op[f]) !== String(expected[f]))) {
    for (const f of GAS_FIELDS) op[f] = expected[f];
    opHash = await signCurrent();
  }
  // Everything the bundler and paymaster reported about this operation's gas, kept verbatim so
  // the signed limits, the measured estimate and the paymaster's own limits are all on record.
  const bundlerGas = {
    signed: bundlerFigures(op),
    estimate: bundlerFigures(estimated),
    finalEstimate: bundlerFigures(finalEstimate),
    paymaster: bundlerFigures(stub, final, estimated),
  };
  const sponsored = bundlerGas.paymaster;
  addLog?.('info', `Signed v0.6 batch verified (${requested.length} calls). Bundler gas: call ${bundlerGas.signed.callGasLimit}, verification ${bundlerGas.signed.verificationGasLimit}, pre-verification ${bundlerGas.signed.preVerificationGas}`
    + `${sponsored.paymasterVerificationGasLimit ? `, paymaster verification ${sponsored.paymasterVerificationGasLimit}` : ''}`
    + `${sponsored.paymasterPostOpGasLimit ? `, paymaster postOp ${sponsored.paymasterPostOpGasLimit}` : ''}.`);
  return { op, opHash, signature: op.signature, sender, accountDeployed: deployed, ...init, estimated, finalEstimate, bundlerGas, chainId, calls: requested.map(call => ({ ...call, value: call.value.toString() })) };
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
      // The bundler's receipt is the only source for what the operation actually spent.
      const event = readUserOperationEvent(r.receipt, ENTRY_POINT);
      const actualGas = event?.actualGasUsed ?? (r.receipt?.gasUsed ? parseInt(r.receipt.gasUsed, 16) : 0);
      const actualCost = event?.actualGasCostWei ?? '—';
      const gasPrice = r.receipt?.effectiveGasPrice ? BigInt(r.receipt.effectiveGasPrice).toString() : '—';
      addLog?.('info', `Bundler receipt ${opHash.slice(0, 10)}…: actual gas ${actualGas}, cost ${actualCost} wei, effective gas price ${gasPrice} wei`);
      if (!r.success) {
        const err = new Error(`UserOp reverted (tx ${r.receipt?.transactionHash})`);
        err.revertedOnChain = true;
        throw err;
      }
      return r.receipt.transactionHash;
    }
  }
  throw new Error('UserOp inclusion timeout');
}