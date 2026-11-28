import React, { useMemo } from 'react';
import { Activity, Waves, Brain, ChevronDown } from 'lucide-react';
import { meanReversionPrior } from '@/lib/meanReversion';

// Compact diagnostics. The model remains active in scanner ranking; this panel only
// exposes a small, opt-in report rather than continuously rendering a scatter plot.
export default function StatisticalArbitrage({ statArb = [] }) {
  const rows = useMemo(() => (statArb || []).slice(0, 20).map(s => ({
    ...s,
    prior: s.observations ? meanReversionPrior(s.observations) : null,
  })), [statArb]);
  if (!rows.length) return <div className="rounded-lg border p-3 text-xs text-muted-foreground">Mean-reversion diagnostics appear after live route observations accumulate.</div>;

  const reverting = rows.filter(r => r.meanReverting || r.prior?.weight > 1).length;
  const avgPredictability = rows.reduce((sum, r) => sum + (Number(r.predictability) || 0), 0) / rows.length;
  return <details className="rounded-lg border bg-card p-3">
    <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
      <Waves className="h-4 w-4" /> Mean-reversion diagnostics
      <span className="ml-auto text-[10px] font-normal text-muted-foreground">{rows.length} routes · {reverting} reverting · predictability {(avgPredictability * 100).toFixed(0)}%</span>
      <ChevronDown className="h-3.5 w-3.5" />
    </summary>
    <div className="mt-3 space-y-1">
      <p className="mb-2 flex items-center gap-1 text-[10px] text-muted-foreground"><Activity className="h-3 w-3" /><Brain className="h-3 w-3" />Model influences scan ordering only; exact net and live settlement remain authoritative.</p>
      {rows.map((r, i) => <div key={r.route || i} className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-3 border-t py-1.5 text-[10px]">
        <span className="truncate font-mono" title={r.route}>{r.route || 'route'}</span>
        <span>{r.sampleSize ?? r.prior?.samples ?? 0} obs</span>
        <span>φ {Number(r.autocorr ?? r.prior?.phi ?? 0).toFixed(3)}</span>
        <span>{r.meanReverting || r.prior?.weight > 1 ? 'reverting tilt' : 'neutral/trending'}</span>
      </div>)}
    </div>
  </details>;
}
