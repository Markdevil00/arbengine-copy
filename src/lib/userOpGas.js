import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];
// v0.6 bundlers commonly cap verificationGasLimit at 500,000.
export const INITIAL_GAS = { callGasLimit: qty(5000000), verificationGasLimit: qty(500000), preVerificationGas: qty(150000) };
export const MIN_GAS = { callGasLimit: 2000000n, verificationGasLimit: 300000n, preVerificationGas: 150000n };
const MAX_VERIFICATION_GAS = 500000n;
const max = (a, b) => a > b ? a : b;
const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

export function applyGasEstimate(op, estimated, config, deployed) {
  const multiplier = BigInt(Math.ceil(Math.max(1.5, Number(config?.gas_multiplier) || 1.5) * 1000));
  for (const field of GAS_FIELDS) {
    const estimate = positive(estimated?.[field], field);
    let buffered = (estimate * multiplier + 999n) / 1000n;
    let floor = MIN_GAS[field];
    if (field === 'verificationGasLimit') {
      if (estimate > MAX_VERIFICATION_GAS) throw new Error('Verification needs more than the v0.6 bundler gas allowance; operation blocked.');
      buffered = buffered > MAX_VERIFICATION_GAS ? MAX_VERIFICATION_GAS : buffered;
      if (!deployed) floor = MAX_VERIFICATION_GAS;
    }
    op[field] = qty(max(floor, buffered));
  }
}

export function applyFinalPaymasterData(op, final) {
  if (!/^0x(?:[\da-f]{2}){20,}$/i.test(final?.paymasterAndData || '') || /^0x0{40}/i.test(final.paymasterAndData)) throw new Error('CDP did not authorize sponsorship; no transaction was sent.');
  for (const field of GAS_FIELDS) {
    if (final[field] == null) continue;
    const value = positive(final[field], field);
    if (value < BigInt(op[field])) throw new Error(`CDP would remove the buffered ${field}; operation blocked.`);
    if (field === 'verificationGasLimit' && value > MAX_VERIFICATION_GAS) throw new Error('CDP verification gas exceeds the v0.6 bundler allowance.');
    op[field] = qty(value);
  }
  op.paymasterAndData = final.paymasterAndData;
  if (final.maxFeePerGas != null) op.maxFeePerGas = qty(positive(final.maxFeePerGas, 'maxFeePerGas'));
  if (final.maxPriorityFeePerGas != null) op.maxPriorityFeePerGas = qty(requireUint(final.maxPriorityFeePerGas));
  if (BigInt(op.maxPriorityFeePerGas) > BigInt(op.maxFeePerGas)) throw new Error('Priority fee cannot exceed the maximum fee.');
}

export function verifyFinalGas(op, estimated) {
  for (const field of GAS_FIELDS) if (positive(estimated?.[field], field) > BigInt(op[field])) throw new Error(`Final signed simulation requires more ${field}; nothing was submitted.`);
}