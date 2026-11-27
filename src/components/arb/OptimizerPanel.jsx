import React from 'react';
import { Brain, RotateCcw, TrendingUp, Flame, Snowflake } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { resetOptimizer } from '@/lib/optimizer';

export default function OptimizerPanel({ state }) {
  if (!state || !state.chains?.length) return null;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold flex items-center gap-2"><Brain className="w-4 h-4" /> Self-Optimizer</h3>
        <Button variant="ghost" size="sm" onClick={resetOptimizer}><RotateCcw className="w-3 h-3" /></Button>
      </div>
      <div className="text-[11px] text-muted-foreground p-2 rounded-md bg-blue-500/5 border border-blue-500/20">
        Learning, not a cage: the full size grid always runs, and each route's remembered optimum adds a warm window around it. The window earns its extra quotes in several ways, not only when the optimum is the optimum again: sizes that beat the grid, the only profitable size when every grid point reverts, peak resolution the grid cannot reach, and a winner that moves away from the remembered one.
      </div>

      {/* Summary stats */}
      <div className="flex gap-2 flex-wrap">
        <Badge variant="outline" className="text-[10px] gap-1"><Flame className="w-3 h-3 text-emerald-500" />{state.promotedCount || 0} promoted</Badge>
        <Badge variant="outline" className="text-[10px] gap-1"><Snowflake className="w-3 h-3 text-blue-400" />{state.demotedCount || 0} demoted</Badge>
        <Badge variant="outline" className="text-[10px]">{state.routeCount || 0} routes tracked</Badge>
      </div>

      {/* Chain-level table */}
      <div className="space-y-1">
        {state.chains.map((c) => (
          <div key={c.chain} className="flex items-center gap-2 p-1.5 rounded-md border bg-muted/30">
            <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[c.chain] || ''}`}>{c.chain}</Badge>
            <div className="flex-1 grid grid-cols-5 gap-1 text-[10px] text-muted-foreground">
              <span>Spread <span className="font-mono text-foreground">{(c.ewma || 0).toFixed(1)}bps</span></span>
              <span>Net EWMA <span className={`font-mono ${(c.profitEwma || 0) > 0 ? 'text-emerald-500' : 'text-muted-foreground'}`}>${(c.profitEwma || 0).toFixed(4)}</span></span>
              <span>Scans <span className="font-mono text-foreground">{c.scans || 0}</span></span>
              <span>Failures <span className={`font-mono ${(c.failures || 0) > 0 ? 'text-rose-400' : 'text-foreground'}`}>{c.failures || 0}</span></span>
              <span>Routes <span className="font-mono text-foreground">{c.promotedRoutes || 0}↑</span></span>
            </div>
          </div>
        ))}
      </div>

      {/* Route-level learning — top routes by realized profit EWMA */}
      {state.routes?.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1.5"><TrendingUp className="w-3 h-3" /> Top learned routes (by realized net)</h4>
          {state.routes.map((r) => (
            <div key={r.key} className="flex items-center gap-2 p-1.5 rounded-md border bg-muted/20">
              <Badge variant="outline" className={`text-[9px] ${CHAIN_COLORS[r.chain] || ''}`}>{r.chain}</Badge>
              {r.promoted && <Flame className="w-3 h-3 text-emerald-500" />}
              {r.demoted && <Snowflake className="w-3 h-3 text-blue-400" />}
              <span className="text-[10px] font-mono truncate flex-1">{r.key.split(':').pop().slice(0, 35)}</span>
              <span className="text-[10px] text-muted-foreground">opt</span>
              <span className="text-[10px] font-mono">${(r.optimalSizeUsd || 0).toFixed(0)}</span>
              <span className={`text-[10px] font-mono ${(r.netProfitEwma || 0) > 0 ? 'text-emerald-500' : 'text-muted-foreground'}`}>
                {(r.netProfitEwma || 0) >= 0 ? '+' : ''}${(r.netProfitEwma || 0).toFixed(4)}
              </span>
              <span className="text-[9px] text-muted-foreground">{r.observations}×</span>
            </div>
          ))}
        </div>
      )}

      {state.adjLog?.length > 0 && (
        <div className="space-y-0.5">
          {state.adjLog.slice(-3).map((a, i) => (
            <div key={i} className="text-[10px] text-muted-foreground font-mono">{new Date(a.ts).toLocaleTimeString('en-US', { hour12: false })} {a.msg}</div>
          ))}
        </div>
      )}
    </div>
  );
}