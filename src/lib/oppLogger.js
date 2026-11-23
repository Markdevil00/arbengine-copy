import { base44 } from '@/api/base44Client';

const last = {};

export function logOpp(opp) {
  const key = `${opp.chain}-${opp.tokenPath?.join('>')}`;
  const now = Date.now();
  if (last[key] && now - last[key] < 60000) return;
  last[key] = now;
  base44.entities.OpportunityLog.create({
    chain: opp.chain, route: opp.route, hops: opp.hops || 1,
    estimated_profit_usd: opp.grossUsd || opp.estimated_profit_usd || 0,
    gas_estimate_usd: opp.gasUsd || 0,
    net_estimated_profit_usd: opp.netUsd ?? opp.net_estimated_profit_usd ?? 0,
    viable: opp.viable ?? (opp.netUsd > 0),
    reason_not_viable: opp.viable === false ? (opp.reason || 'net negative after fees + gas') : '',
    token_path: opp.tokenPath?.join(' → ') || '',
    dex_path: opp.dexPath || opp.dexName || '',
    input_amount: String(opp.amountIn || opp.input_amount || ''),
    trade_size_usd: opp.sizeUsd || opp.trade_size_usd || 0,
    flash_loan_provider: opp.provider || opp.flash_loan_provider || 'balancer',
    strategy: opp.strategy || 'atomic',
  }).catch(() => {});
}