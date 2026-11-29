// Sub-cent capture audit. Reads settled trades with exact BigInt net profit and
// separates the fills that kept less than one cent from the ones that paid.
// This module never decides execution: the engine's only gate is a positive net.
import { USD_SCALE, usdUnits, unitsToNumber, formatUsd } from './precise';

// $0.01 in 1e-12 USD units.
export const SUB_CENT_UNITS = USD_SCALE / 100n;

export function exactNetUnits(trade) {
  if (trade?.net_profit_usd_exact != null && trade.net_profit_usd_exact !== '') return usdUnits(trade.net_profit_usd_exact);
  if (trade?.profit_usd_exact != null && trade.profit_usd_exact !== '') return usdUnits(trade.profit_usd_exact);
  return usdUnits(trade?.net_profit_usd ?? trade?.profit_usd ?? 0);
}

// Capture in basis points with two decimals, floored toward zero.
function captureBps(netUnits, notionalUnits) {
  if (notionalUnits <= 0n) return null;
  return Number((netUnits * 1000000n) / notionalUnits) / 100;
}

export function auditMicroProfit(trades, { thresholdUnits = SUB_CENT_UNITS } = {}) {
  const settled = (trades || []).filter(t => t.status === 'success');
  const rows = [];
  let totalNotionalUnits = 0n;
  let flaggedNotionalUnits = 0n;
  let flaggedNetUnits = 0n;
  let bigNotionalCount = 0;

  for (const trade of settled) {
    const netUnits = exactNetUnits(trade);
    const notional = Number(trade.trade_size_usd || 0);
    const notionalUnits = notional > 0 ? usdUnits(notional) : 0n;
    if (notionalUnits > 0n) totalNotionalUnits += notionalUnits;
    if (netUnits >= thresholdUnits) continue;

    if (notionalUnits > 0n) {
      flaggedNotionalUnits += notionalUnits;
      if (notional >= 100) bigNotionalCount += 1;
    }
    flaggedNetUnits += netUnits;
    rows.push({
      id: trade.id,
      chain: trade.chain,
      route: trade.route,
      tx_hash: trade.tx_hash,
      created_date: trade.created_date,
      notionalUsd: notional > 0 ? notional : null,
      netUnits,
      netUsd: unitsToNumber(netUnits),
      captureBps: captureBps(netUnits, notionalUnits),
      kind: netUnits < 0n ? 'loss' : netUnits === 0n ? 'zero' : 'sub_cent',
    });
  }

  // Biggest notional first: the multi-hundred-dollar fills that kept pennies.
  rows.sort((a, b) => (b.notionalUsd || 0) - (a.notionalUsd || 0) || b.netUsd - a.netUsd);

  return {
    settled: settled.length,
    flagged: rows.length,
    sharePct: settled.length ? (rows.length / settled.length) * 100 : 0,
    zeroCount: rows.filter(r => r.kind === 'zero').length,
    lossCount: rows.filter(r => r.kind === 'loss').length,
    bigNotionalCount,
    totalNotionalUsd: unitsToNumber(totalNotionalUnits),
    flaggedNotionalUsd: unitsToNumber(flaggedNotionalUnits),
    flaggedNetUsd: unitsToNumber(flaggedNetUnits),
    flaggedNetExact: formatUsd(flaggedNetUnits, 12),
    aggregateCaptureBps: captureBps(flaggedNetUnits, flaggedNotionalUnits),
    rows,
  };
}
export function marginBps(netUnits, notionalUnits) {
  if (!notionalUnits || notionalUnits <= 0n) return 0;
  return Number((BigInt(netUnits || 0) * 10000n) / BigInt(notionalUnits));
}
