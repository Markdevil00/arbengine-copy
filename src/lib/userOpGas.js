// ERC-4337 v0.6 gas fields and paymaster data. Every limit is the bundler's own
// eth_estimateUserOperationGas result, verbatim: nothing is added, scaled, floored or capped.
import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];
const ZERO_ADDRESS = /^0x0{40}$/i;

const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

// The operation carries no gas allocation until the bundler supplies one, and each field then
// becomes exactly the number the bundler measured. Nothing is added, scaled or capped on top.
export function applyGasEstimate(op, estimated) {
  if (!estimated || typeof estimated !== 'object') {
    throw new Error('Bundler returned no UserOperation gas estimate; operation blocked.');
  }
  for (const field of GAS_FIELDS) {
    if (estimated[field] == null) {
      throw new Error(`Bundler omitted ${field}; no fallback gas limit is allowed.`);
    }
    const base = positive(estimated[field], field);
    op[field] = qty(base);
  }
}

// EntryPoint v0.6 has no gas-limit header inside paymasterAndData: the field is the paymaster
// address followed by exactly the bytes that paymaster signed (its validity window and
// signature). Only v0.7 prepends verificationGasLimit and postOpGasLimit words, so the tail is
// never read as limits here — doing that turned a paymaster's validity window into gas figures
// in the trillions and made the bundler refuse the operation. The blob is carried byte for byte
// and the paymaster's own gas/fee fields, when it returns them, are taken verbatim.
export function applyFinalPaymasterData(op, final) {
  const blob = String(final?.paymasterAndData || '').toLowerCase();
  if (!/^0x(?:[\da-f]{2})+$/.test(blob)) {
    throw new Error('The paymaster returned no valid paymasterAndData; no transaction was sent.');
  }
  const paymaster = blob.slice(0, 42);
  if (!/^0x[\da-f]{40}$/.test(paymaster) || ZERO_ADDRESS.test(paymaster)) {
    throw new Error('The paymaster returned the zero address; no transaction was sent.');
  }
  op.paymasterAndData = blob;

  for (const field of GAS_FIELDS) {
    if (final[field] == null) continue;
    // The paymaster's own number for its sponsored operation, carried verbatim; the bundler
    // estimate that follows corrects it before anything is signed for submission.
    op[field] = qty(positive(final[field], field));
  }
  if (final.maxFeePerGas != null) op.maxFeePerGas = qty(positive(final.maxFeePerGas, 'maxFeePerGas'));
  if (final.maxPriorityFeePerGas != null) op.maxPriorityFeePerGas = qty(requireUint(final.maxPriorityFeePerGas));
  if (op.maxPriorityFeePerGas != null && op.maxFeePerGas != null && BigInt(op.maxPriorityFeePerGas) > BigInt(op.maxFeePerGas)) {
    throw new Error('Priority fee cannot exceed the maximum fee.');
  }
}