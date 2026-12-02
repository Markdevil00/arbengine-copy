// One route's trade record and its exact settlement, shared by the single-trade and batch paths.
import { base44 } from '@/api/base44Client';
import { baseToUsd, unitsToNumber, formatUsd, usdUnits } from '@/lib/precise';
import { formatRoute } from '@/lib/format';
import { normalizeFlashProvider } from '@/lib/flashProvider';

export function tradeRecordPayload(route, walletAddress) {
  return {
    chain: route.chain,
    status: 'executing',
    route: formatRoute(route.route),
    hops: route.hops,
    input_token: route.startToken.symbol,
    input_amount: route.steps[0].amountIn,
    expected_output: route.steps[route.steps.length - 1].amountOut,
    flash_loan_provider: normalizeFlashProvider(route.provider).flashLoanProvider,
    flash_loan_amount: route.steps[0].amountIn,
    trade_size_usd: Number(route.sizeUsd || 0),
    price_units: String(route.startPriceUnits || 0),
    profit_token_decimals: route.startToken.decimals,
    dexes_used: route.dexPath,
    route_details: JSON.stringify(route.steps),
    wallet_address: walletAddress,
  };
}

// Exact settled profit from the route's own event, the gas the chain actually charged for it,
// and the net that follows. Used by the single-trade path and by every route in a batch.
export async function bookTrade({ tradeId, route, result }) {
  const priceUnits = BigInt(route.startPriceUnits || 0);
  const profitUnits = result.success
    ? baseToUsd(BigInt(result.settledProfit || 0), route.startToken.decimals, priceUnits)
    : 0n;
  const gasCostUnits = (BigInt(result.gasCostWei || 0) * usdUnits(route.nativeUsd || 0)) / 10n ** 18n;
  const netUnits = profitUnits - gasCostUnits;
  const patch = {
    status: result.success ? 'success' : (result.txHash ? 'executing' : 'reverted'),
    tx_hash: result.txHash,
    block_number: result.blockNumber,
    gas_used: result.gasUsed,
    actual_output: result.settledProfit,
    gas_cost_usd: unitsToNumber(gasCostUnits),
    submission_mode: result.mode || 'cdp_paymaster',
    profit_usd: unitsToNumber(profitUnits),
    net_profit_usd: unitsToNumber(netUnits),
    profit_usd_exact: formatUsd(profitUnits, 12),
    net_profit_usd_exact: formatUsd(netUnits, 12),
  };
  if (tradeId) await base44.entities.ArbitrageTrade.update(tradeId, patch);
  return { netUnits, patch };
}