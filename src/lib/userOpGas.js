cat << 'EOF' > src/lib/erc4337Gas.js
import { qty, requireUint } from '@/lib/abi';

export const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'];
export const WEI_PER_ETH = 10n ** 18n;

const positive = (value, field) => {
  const n = requireUint(value, 256, field);
  if (n === 0n) throw new Error(`Bundler returned zero ${field}; operation blocked.`);
  return n;
};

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

export function computeActualGasCostWei(actualGasUsed, actualGasCost) {
  const used = requireUint(actualGasUsed, 256, 'actualGasUsed');
  const costWei = requireUint(actualGasCost, 256, 'actualGasCost');
  if (used === 0n) throw new Error('UserOperationEvent reported zero actualGasUsed.');
  return costWei;
}

export function weiToScaledUnits(weiAmount, decimals = 18) {
  const wei = requireUint(weiAmount, 256, 'weiAmount');
  const dec = Number(decimals);
  if (!Number.isInteger(dec) || dec < 0 || dec > 36) {
    throw new Error('Invalid token decimals for unit scaling.');
  }
  const scale = 10n ** BigInt(dec);
  const whole = (wei * scale) / WEI_PER_ETH;
  return Number(whole) / Number(scale);
}

export function settleUserOpProfit({ grossRevenueUnits, realizedFeeUnits = 0, actualGasCostWei, gasAssetDecimals = 18 }) {
  if (typeof grossRevenueUnits !== 'number' || !Number.isFinite(grossRevenueUnits)) {
    throw new Error('grossRevenueUnits must be a finite number in settlement units.');
  }
  if (typeof realizedFeeUnits !== 'number' || !Number.isFinite(realizedFeeUnits)) {
    throw new Error('realizedFeeUnits must be a finite number in settlement units.');
  }
  const actualGasCostUnits = weiToScaledUnits(actualGasCostWei, gasAssetDecimals);
  const netProfitUnits = grossRevenueUnits - actualGasCostUnits - realizedFeeUnits;
  return {
    grossRevenueUnits,
    actualGasCostUnits,
    realizedFeeUnits,
    netProfitUnits,
  };
}
EOF
