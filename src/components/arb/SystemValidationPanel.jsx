import React, { useMemo, useState } from 'react';
import { ShieldCheck, ShieldAlert, Play, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { runSystemTests } from '@/lib/systemTests';
import { deriveFromTrades, deriveFromScans } from '@/lib/yieldModel';
import YieldProjection from './YieldProjection';

export default function SystemValidationPanel({ trades = [], scanResults = [], config = {}, paymasterCostUsd = 0 }) {
  const [report, setReport] = useState(null);
  const [running, setRunning] = useState(false);

  const derived = useMemo(() => {
    const fromTrades = deriveFromTrades(trades);
    return fromTrades.basis === 'none' ? deriveFromScans(scanResults, config) : fromTrades;
  }, [trades, scanResults, config]);

  const run = () => {
    setRunning(true);
    // Yield to a frame so the spinner paints before the synchronous suite runs.
    requestAnimationFrame(() => {
      setReport(runSystemTests());
      setRunning(false);
    });
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-card p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            {report?.allPassed ? <ShieldCheck className="w-4 h-4 text-emerald-500" />
              : report ? <ShieldAlert className="w-4 h-4 text-rose-500" />
              : <ShieldCheck className="w-4 h-4 text-muted-foreground" />}
            <div>
              <h3 className="text-sm font-semibold">Engine validation</h3>
              <p className="text-[11px] text-muted-foreground">
                Runs the shipped exact economics, settlement-plane timing and v0.6 encoding — not a mock.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {report && <Badge variant="outline" className="text-[10px] font-mono">{report.passed}/{report.total} passed</Badge>}
            <Button size="sm" onClick={run} disabled={running} className="gap-1.5">
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {running ? 'Running…' : report ? 'Re-run' : 'Run validation'}
            </Button>
          </div>
        </div>

        {report && (
          <div className="mt-3 space-y-1">
            {report.results.map(r => (
              <div key={r.name} className="flex items-start gap-2 text-xs py-0.5">
                <span className={`mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0 ${r.pass ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                <span className="flex-1 min-w-0">
                  <span className={r.pass ? '' : 'text-rose-500 font-medium'}>{r.name}</span>
                  <span className="block text-[10px] text-muted-foreground font-mono truncate">{r.detail}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <YieldProjection derived={derived} paymasterCostUsd={paymasterCostUsd} />
    </div>
  );
}