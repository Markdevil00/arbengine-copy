// ERC-4337 v0.6 gas fields returned by eth_estimateUserOperationGas.
import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];

const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

// Keep the signed operation's gas fields exactly equal to the latest bundler result.
// A missing field is not replaced with a guessed limit: the estimate is unusable.
export function applyGasEstimate(op, estimated) {
  if (!estimated || typeof estimated !== 'object') {
    throw new Error('Bundler returned no UserOperation gas estimate; operation blocked.');
  }
  for (const field of GAS_FIELDS) {
    if (estimated[field] == null) {
      throw new Error(`Bundler omitted ${field}; no fallback gas limit is allowed.`);
    }
    op[field] = qty(positive(estimated[field], field));
  }
}

export function applyFinalPaymasterData(op, final, { requirePaymasterData = true } = {}) {
  const blob = String(final?.paymasterAndData || '');
  if (requirePaymasterData && (!/^0x(?:[\da-f]{2}){20,}$/i.test(blob) || /^0x0{40}/i.test(blob))) {
    throw new Error('The paymaster returned no valid v0.6 paymasterAndData; no transaction was sent.');
  }
  for (const field of GAS_FIELDS) {
    if (final?.[field] == null) continue;
    op[field] = qty(positive(final[field], field));
  }
  if (blob) op.paymasterAndData = blob;
  if (final?.maxFeePerGas != null) op.maxFeePerGas = qty(positive(final.maxFeePerGas, 'maxFeePerGas'));
  if (final?.maxPriorityFeePerGas != null) op.maxPriorityFeePerGas = qty(requireUint(final.maxPriorityFeePerGas));
  if (op.maxPriorityFeePerGas != null && op.maxFeePerGas != null && BigInt(op.maxPriorityFeePerGas) > BigInt(op.maxFeePerGas)) {
    throw new Error('Priority fee cannot exceed the maximum fee.');
  }
}

export function verifyFinalGas(op, estimated) {
  for (const field of GAS_FIELDS) {
    if (estimated?.[field] == null) continue;
    if (positive(estimated[field], field) > BigInt(op[field])) {
      throw new Error(`Final signed simulation requires more ${field}; nothing was submitted.`);
    }
  }
}
