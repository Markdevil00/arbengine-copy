// ERC-4337 v0.6 gas fields.
import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];
export const INITIAL_GAS = { callGasLimit: qty(5000000), verificationGasLimit: qty(1000000), preVerificationGas: qty(150000) };
export const MIN_GAS = { callGasLimit: 2000000n, verificationGasLimit: 300000n, preVerificationGas: 150000n };
export const DEPLOY_VERIFICATION_GAS = 500000n;

const max = (a, b) => a > b ? a : b;
const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

export function applyGasEstimate(op, estimated, config, deployed) {
  const configured = Math.min(3, Math.max(1, Number(config?.gas_multiplier) || 1.15));
  const multiplier = BigInt(Math.ceil(configured * 1000));
  for (const field of GAS_FIELDS) {
    if (estimated?.[field] == null) continue;
    const estimate = positive(estimated[field], field);
    const buffered = (estimate * multiplier + 999n) / 1000n;
    const raw = field === "verificationGasLimit" && !deployed ? DEPLOY_VERIFICATION_GAS : MIN_GAS[field];
    op[field] = qty(max(raw, buffered));
  }
}

export function applyFinalPaymasterData(op, final) {
  const blob = String(final?.paymasterAndData || '');
  if (!/^0x(?:[\da-f]{2}){20,}$/i.test(blob) || /^0x0{40}/i.test(blob)) {
    throw new Error('The paymaster returned no valid v0.6 paymasterAndData; no transaction was sent.');
  }
  for (const field of GAS_FIELDS) {
    if (final[field] == null) continue;
    const value = positive(final[field], field);
    if (value < BigInt(op[field])) throw new Error(`The paymaster would remove the buffered ${field}; operation blocked.`);
    op[field] = qty(value);
  }
  op.paymasterAndData = blob;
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
