cat << 'EOF' > src/lib/settleExample.js
import { computeActualGasCostWei, settleUserOpProfit } from '@/lib/erc4337Gas';

export function settleTradeFromReceipt({
  actualGasUsed,
  actualGasCost,
  grossRevenueUnits,
  realizedFeeUnits = 0,
  gasAssetPriceInSettlementUnits = 1,
}) {
  const actualGasCostWei = computeActualGasCostWei(actualGasUsed, actualGasCost);
  return settleUserOpProfit({
    grossRevenueUnits,
    realizedFeeUnits,
    actualGasCostWei,
    gasAssetPriceInSettlementUnits,
  });
}
EOF
