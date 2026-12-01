// ERC-4337 v0.6 gas fields. Every limit is taken directly from the bundler's
// eth_estimateUserOperationGas result: no pre-allocated values, floors, ceilings or multipliers.
import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];

const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

// The operation carries no gas allocation until the bundler supplies one. Every field
// becomes the bundler's own number, unchanged; a missing field is never guessed.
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

// Fields the latest bundler estimate requires above what the signed op already carries.
export function gasShortfall(op, estimated) {
  return GAS_FIELDS.filter((field) => {
    if (estimated?.[field] == null) return false;
    return positive(estimated[field], field) > BigInt(op[field] ?? 0);
  });
}

export function applyFinalPaymasterData(op, final) {
  const blob = String(final?.paymasterAndData || '');
  if (!/^0x(?:[\da-f]{2}){20,}$/i.test(blob) || /^0x0{40}/i.test(blob)) {
    throw new Error('The paymaster returned no valid v0.6 paymasterAndData; no transaction was sent.');
  }
  for (const field of GAS_FIELDS) {
    if (final[field] == null) continue;
    const value = positive(final[field], field);
    if (value < BigInt(op[field] ?? 0)) throw new Error(`The paymaster would remove the estimated ${field}; operation blocked.`);
    op[field] = qty(value);
  }
  op.paymasterAndData = blob;
  if (final.maxFeePerGas != null) op.maxFeePerGas = qty(positive(final.maxFeePerGas, 'maxFeePerGas'));
  if (final.maxPriorityFeePerGas != null) op.maxPriorityFeePerGas = qty(requireUint(final.maxPriorityFeePerGas));
  if (op.maxPriorityFeePerGas != null && op.maxFeePerGas != null && BigInt(op.maxPriorityFeePerGas) > BigInt(op.maxFeePerGas)) {
    throw new Error('Priority fee cannot exceed the maximum fee.');
  }
}