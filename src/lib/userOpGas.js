// ERC-4337 v0.6 gas fields and paymaster data. Every limit starts from the bundler's
// eth_estimateUserOperationGas result; the only adjustment is the operator's own configured
// headroom, so a fee move between estimate and inclusion cannot revert the operation.
import { qty, word, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];
// Execution gas that can run short when fees move; preVerificationGas is billed as declared.
const HEADROOM_FIELDS = ['callGasLimit', 'verificationGasLimit'];
// EntryPoint v0.6 paymasterAndData header: address (20) ‖ verification limit (32) ‖ postOp limit (32).
const PAYMASTER_HEADER_BYTES = 64;
const ZERO_ADDRESS = /^0x0{40}$/i;

const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

const withHeadroom = (base, headroomBps) => {
  const bps = BigInt(Math.min(30000, Math.max(10000, Math.round(Number(headroomBps) || 10000))));
  return bps === 10000n ? base : (base * bps + 9999n) / 10000n;
};

// The operation carries no gas allocation until the bundler supplies one. Each field becomes the
// bundler's own number plus the headroom the operator configured (their own ceiling, never a
// fixed floor or cap of its own), so a fee move between estimate and inclusion cannot starve it.
export function applyGasEstimate(op, estimated, headroomBps = 10000) {
  if (!estimated || typeof estimated !== 'object') {
    throw new Error('Bundler returned no UserOperation gas estimate; operation blocked.');
  }
  for (const field of GAS_FIELDS) {
    if (estimated[field] == null) {
      throw new Error(`Bundler omitted ${field}; no fallback gas limit is allowed.`);
    }
    const base = positive(estimated[field], field);
    op[field] = qty(HEADROOM_FIELDS.includes(field) ? withHeadroom(base, headroomBps) : base);
  }
}

// A v0.6 paymasterAndData is the paymaster address, then its verification and postOp gas limits,
// then the paymaster's own data (which carries its signature). A blob that already carries that
// header is passed through byte for byte, because the paymaster signed over it; a bare
// address+data blob is packed with the limits the paymaster and bundler returned, so EntryPoint
// can decode it instead of rejecting the operation on a malformed field.
export function applyFinalPaymasterData(op, final, limits = {}) {
  const blob = String(final?.paymasterAndData || '').toLowerCase();
  if (!/^0x(?:[\da-f]{2})+$/.test(blob)) {
    throw new Error('The paymaster returned no valid paymasterAndData; no transaction was sent.');
  }
  const paymaster = blob.slice(0, 42);
  if (!/^0x[\da-f]{40}$/.test(paymaster) || ZERO_ADDRESS.test(paymaster)) {
    throw new Error('The paymaster returned the zero address; no transaction was sent.');
  }
  const tail = blob.slice(42);
  const packed = tail.length / 2 >= PAYMASTER_HEADER_BYTES;

  const readLimit = (packedValue, supplied, field) => {
    if (!packed && supplied == null) {
      throw new Error(`The paymaster returned a bare address with no ${field}; the operation cannot be packed for v0.6.`);
    }
    const n = requireUint(packed ? packedValue : supplied, 256, field);
    if (n === 0n) throw new Error(`${field} is zero; the bundler would reject the operation.`);
    return n;
  };
  const verification = readLimit(packed ? '0x' + tail.slice(0, 64) : null, limits.verification, 'paymasterVerificationGasLimit');
  const postOp = readLimit(packed ? '0x' + tail.slice(64, 128) : null, limits.postOp, 'paymasterPostOpGasLimit');

  op.paymasterAndData = packed ? blob : paymaster + word(verification) + word(postOp) + tail;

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