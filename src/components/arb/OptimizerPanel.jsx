import React from 'react';
import { Brain, RotateCcw, TrendingUp, Flame, Snowflake } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { resetOptimizer } from '@/lib/optimizer';

export default function OptimizerPanel({ state }) {
  if (!state || !state.chains?.length) return null;
  return (
    <details className="rounded-lg border bg-card px-3 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
        <Brain className="h-4 w-4" /> Optimizer & mean-reversion status
        <span className="ml-auto flex gap-1.5">
          <Badge variant="outline" className="text-[10px]"><Flame className="mr-1 h-3 w-3 text-emerald-500" />{state.promotedCount || 0}</Badge>
          <Badge variant="outline" className="text-[10px]"><Snowflake className="mr-1 h-3 w-3 text-blue-400" />{state.demotedCount || 0}</Badge>
        </span>
      </summary>
      <div className="mt-3 space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>{state.routeCount || 0} routes tracked. Learning only orders scan work; it does not bypass exact profitability or settlement checks.</span>
          <Button variant="ghost" size="sm" onClick={resetOptimizer} aria-label="Reset optimizer"><RotateCcw className="h-3 w-3" /></Button>
        </div>
        {state.chains.map(c => (
          <div key={c.chain} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border bg-muted/30 p-2 text-[10px]">
            <Badge variant="outline" className={CHAIN_COLORS[c.chain] || ''}>{c.chain}</Badge>
            <span>Spread EWMA <b className="font-mono text-foreground">{(c.ewma || 0).toFixed(2)} bps</b></span>
            <span>Net EWMA <b className="font-mono text-foreground">${(c.profitEwma || 0).toFixed(6)}</b></span>
            <span>{c.scans || 0} scans</span><span>{c.failures || 0} failures</span>
            <span>{c.promotedRoutes || 0} promoted</span>
          </div>
        ))}
        {state.routes?.length > 0 && <div className="space-y-1">
          <h4 className="text-xs font-medium"><TrendingUp className="mr-1 inline h-3 w-3" />Learned routes</h4>
          {state.routes.slice(0, 8).map(r => <div key={r.key} className="flex gap-2 text-[10px] text-muted-foreground">
            <span className="font-mono">{r.chain}</span><span className="min-w-0 flex-1 truncate">{r.key.split(':').pop()}</span>
            <span>opt ${Number(r.optimalSizeUsd || 0).toFixed(2)}</span><span>net EWMA ${Number(r.netProfitEwma || 0).toFixed(6)}</span>
          </div>)}
        </div>}
      </div>
    </details>
  );
}
