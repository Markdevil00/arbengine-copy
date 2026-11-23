// Yield projection from *measured* inputs only — no assumed market fantasy.
//
// Two honest bases, both observed:
//   trades → settled history (avg net per trade × observed cadence)
//   scans  → live scan output (loops simulated × hit rate above the floor)
//
// Gas is already zero in every net when a paymaster covers the chain, so these
// numbers are the same ones the engine uses to decide a trade.
//
// Scenarios share the measured inputs and differ only in hit-rate efficiency,
// the single most volatile quantity in the model:
//   25% of observed → pessimistic,  60% → base,  100% → optimistic

export const TIMELINES = [
  { key: '1h', label: '1 hour', hours: 1 },
  { key: '24h', label: '24 hours', hours: 24 },
  { key: '7d', label: '7 days', hours: 168 },
  { key: '30d', label: '30 days', hours: 720 },
];

export const EFFICIENCY = { pessimistic: 0.25, base: 0.6, optimistic: 1.0 };

const EMPTY = { basis: 'none', sampleSize: 0, tradesPerHour: 0, avgNetUsd: 0, note: 'No measured history yet' };

export function deriveFromTrades(trades = []) {
  const settled = trades.filter(t => t.status === 'success' && Number(t.net_profit_usd) > 0);
  if (!settled.length) return { ...EMPTY };
  const stamps = trades.map(t => new Date(t.created_date).getTime()).filter(Number.isFinite);
  const spanHours = stamps.length > 1
    ? Math.max(1 / 60, (Math.max(...stamps) - Math.min(...stamps)) / 3_600_000)
    : 1;
  const avgNetUsd = settled.reduce((s, t) => s + Number(t.net_profit_usd), 0) / settled.length;
  return {
    basis: 'trades',
    sampleSize: settled.length,
    tradesPerHour: settled.length / spanHours,
    avgNetUsd,
    note: `${settled.length} settled over ${spanHours.toFixed(1)}h`,
  };
}

export function deriveFromScans(chainResults = [], config = {}) {
  const connected = chainResults.filter(r => r && r.connected);
  const candidates = connected.flatMap(r => r.candidates || []);
  if (!candidates.length) return { ...EMPTY };
  const interval = Math.max(2000, Number(config.scan_interval_ms) || 3000);
  const executable = candidates.filter(c => c.status === 'executable');
  const hitRate = executable.length / candidates.length;
  const avgNetUsd = executable.length
    ? executable.reduce((s, c) => s + c.netUsd, 0) / executable.length
    : 0;
  const sized = candidates.filter(c => c.status !== 'warming');
  const armedShare = candidates.length ? sized.length / candidates.length : 0;
  return {
    basis: 'scans',
    sampleSize: candidates.length,
    tradesPerHour: connected.length * (3_600_000 / interval) * armedShare * hitRate,
    avgNetUsd,
    note: `${executable.length}/${candidates.length} profitable; ${candidates.length - sized.length} warming on the settlement plane`,
  };
}

// Settlement is not free of risk: a simulated loop can land on a moved pool.
const SETTLE = 0.85;

export function project(derived, hours, efficiency) {
  const trades = Math.max(0, derived.tradesPerHour) * hours * efficiency;
  const settledUsd = trades * Math.max(0, derived.avgNetUsd) * SETTLE;
  return { trades, settledUsd, conservativeUsd: settledUsd * 0.5, upperUsd: settledUsd * 1.5 };
}

export function projectAll(derived, monthlyPaymasterUsd = 0) {
  return TIMELINES.map(tl => {
    const row = { ...tl };
    for (const k of Object.keys(EFFICIENCY)) row[k] = project(derived, tl.hours, EFFICIENCY[k]);
    const hourly = row.base.settledUsd / tl.hours;
    row.breakEvenDays = monthlyPaymasterUsd > 0 && hourly > 0
      ? monthlyPaymasterUsd / (hourly * 24)
      : null;
    return row;
  });
}

// How much throughput the monthly sponsor bill demands before the engine is net positive.
export function requiredTradesPerHour(monthlyPaymasterUsd, avgNetUsd) {
  const perTrade = Math.max(0, avgNetUsd) * SETTLE;
  if (monthlyPaymasterUsd <= 0 || perTrade <= 0) return null;
  return monthlyPaymasterUsd / (perTrade * 720);
}