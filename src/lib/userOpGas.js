// ERC-4337 v0.7 gas fields, including the paymaster verification and post-op budgets
// that v0.7 moved out of a single paymasterAndData blob. There is no artificial cap on
// verification gas: the bundler's estimate decides, with the configured multiplier as
// headroom.
import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'paymasterVerificationGasLimit', 'paymasterPostOpGasLimit'];
export const INITIAL_GAS = {
  callGasLimit: qty(5000000),
  verificationGasLimit: qty(1000000),
  preVerificationGas: qty(150000),
  paymasterVerificationGasLimit: qty(200000),
  paymasterPostOpGasLimit: qty(100000),
};
export const MIN_GAS = {
  callGasLimit: 1500000n,
  verificationGasLimit: 300000n,
  preVerificationGas: 100000n,
  paymasterVerificationGasLimit: 100000n,
  paymasterPostOpGasLimit: 50000n,
};
const max = (a, b) => a > b ? a : b;
const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

export function applyGasEstimate(op, estimated, config) {
  const multiplier = BigInt(Math.ceil(Math.max(1.1, Number(config?.gas_multiplier) || 1.15) * 1000));
  for (const field of GAS_FIELDS) {
    if (estimated?.[field] == null) continue;
    const estimate = positive(estimated[field], field);
    const buffered = (estimate * multiplier + 999n) / 1000n;
    op[field] = qty(max(MIN_GAS[field], buffered));
  }
  // A bundler that omits a paymaster field still needs a non-zero budget for the signed op.
  for (const field of GAS_FIELDS) if (op[field] == null) op[field] = qty(MIN_GAS[field]);
}

function parsePaymasterAndData(blob) {
  const s = String(blob || '').replace(/^0x/, '');
  if (s.length < 40) throw new Error('CDP returned a malformed paymasterAndData blob.');
  const paymaster = '0x' + s.slice(0, 40);
  const verification = s.length >= 72 ? BigInt('0x' + s.slice(40, 72)) : 0n;
  const postOp = s.length >= 104 ? BigInt('0x' + s.slice(72, 104)) : 0n;
  const data = s.length > 104 ? '0x' + s.slice(104) : '0x';
  return { paymaster, verification, postOp, data };
}

export function applyFinalPaymasterData(op, final) {
  let paymaster = final?.paymaster;
  let paymasterData = final?.paymasterData;
  let verification = final?.paymasterVerificationGasLimit;
  let postOp = final?.paymasterPostOpGasLimit;

  if (!paymaster && final?.paymasterAndData) {
    const parsed = parsePaymasterAndData(final.paymasterAndData);
    paymaster = parsed.paymaster;
    paymasterData = parsed.data;
    verification = verification ?? parsed.verification;
    postOp = postOp ?? parsed.postOp;
  }
  if (!paymaster || /^0x0{40}$/i.test(paymaster) || !/^0x[\da-f]{40}$/i.test(paymaster)) {
    throw new Error('CDP did not authorize sponsorship; no transaction was sent.');
  }
  op.paymaster = paymaster;
  op.paymasterData = paymasterData || '0x';
  for (const [field, value] of [['paymasterVerificationGasLimit', verification], ['paymasterPostOpGasLimit', postOp]]) {
    if (value == null) continue;
    op[field] = qty(positive(value, field));
  }
  if (final.maxFeePerGas != null) op.maxFeePerGas = qty(positive(final.maxFeePerGas, 'maxFeePerGas'));
  if (final.maxPriorityFeePerGas != null) op.maxPriorityFeePerGas = qty(requireUint(final.maxPriorityFeePerGas));
  if (op.maxPriorityFeePerGas != null && op.maxFeePerGas != null && BigInt(op.maxPriorityFeePerGas) > BigInt(op.maxFeePerGas)) {
    throw new Error('Priority fee cannot exceed the maximum fee.');
  }
}

export function verifyFinalGas(op, estimated) {
  for (const field of GAS_FIELDS) {
    if (estimated?.[field] == null) continue;
    if (positive(estimated[field], field) > BigInt(op[field])) throw new Error(`Final signed simulation requires more ${field}; nothing was submitted.`);
  }
}

const hex128 = (v) => BigInt(v).toString(16).padStart(32, '0');

// v0.7 paymasterAndData = paymaster(20) ‖ verificationGas(16) ‖ postOpGas(16) ‖ data.
export function packPaymasterAndData(op) {
  if (!op.paymaster) return '0x';
  return '0x' + op.paymaster.replace(/^0x/, '').padStart(40, '0')
    + hex128(op.paymasterVerificationGasLimit || 0n)
    + hex128(op.paymasterPostOpGasLimit || 0n)
    + (op.paymasterData || '0x').replace(/^0x/, '');
}