// Every settled result, banded by exact net profit. Net-positive fills are counted
// regardless of size, so a sub-cent capture and a four-figure one sit on the same chart.
import { exactNetUnits } from './microProfit';
import { USD_SCALE, unitsToNumber, formatUsd } from './precise';

const CENT = USD_SCALE / 100n;

export const SPECTRUM_BANDS = [
  { id: 'sub_cent', label: '< $0.01', min: 0n, max: CENT, color: 'hsl(30 85% 55%)', micro: true },
  { id: 'cents', label: '$0.01 – $0.10', min: CENT, max: CENT * 10n, color: 'hsl(45 85% 52%)', micro: true },
  { id: 'under_1', label: '$0.10 – $1', min: CENT * 10n, max: USD_SCALE, color: 'hsl(80 65% 48%)' },
  { id: 'under_10', label: '$1 – $10', min: USD_SCALE, max: USD_SCALE * 10n, color: 'hsl(150 60% 45%)' },
  { id: 'under_100', label: '$10 – $100', min: USD_SCALE * 10n, max: USD_SCALE * 100n, color: 'hsl(160 70% 45%)' },
  { id: 'high', label: '≥ $100', min: USD_SCALE * 100n, max: null, color: 'hsl(175 75% 42%)', highValue: true },
];

export function profitSpectrum(trades) {
  const settled = (trades || []).filter(t => t.status === 'success');
  const rows = SPECTRUM_BANDS.map(b => ({ ...b, count: 0, netUnits: 0n }));
  let positive = 0;
  let positiveUnits = 0n;
  let zeroOrLoss = 0;
  let largestUnits = 0n;

  for (const trade of settled) {
    const netUnits = exactNetUnits(trade);
    if (netUnits <= 0n) { zeroOrLoss += 1; continue; }
    const row = rows.find(r => netUnits >= r.min && (r.max == null || netUnits < r.max)) || rows[rows.length - 1];
    row.count += 1;
    row.netUnits += netUnits;
    positive += 1;
    positiveUnits += netUnits;
    if (netUnits > largestUnits) largestUnits = netUnits;
  }

  return {
    settled: settled.length,
    positive,
    zeroOrLoss,
    positiveUsd: unitsToNumber(positiveUnits),
    positiveExact: formatUsd(positiveUnits, 12),
    largestUsd: unitsToNumber(largestUnits),
    bands: rows.map(r => ({
      id: r.id,
      label: r.label,
      color: r.color,
      micro: !!r.micro,
      highValue: !!r.highValue,
      count: r.count,
      netUsd: unitsToNumber(r.netUnits),
      netExact: formatUsd(r.netUnits, 6),
    })),
  };
}