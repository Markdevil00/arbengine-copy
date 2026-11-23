import React, { useMemo } from 'react';
import { Network, TrendingUp, TrendingDown, GitBranch } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';

// Visualizes the route graph from live scan results: profitable cycles in green,
// unprofitable in red, with per-edge DEX labels and net-profit coloring.
export default function RouterVisualization({ results, opportunities }) {
  const data = useMemo(() => {
    const chains = [];
    let profitableCount = 0;
    let totalCount = 0;
    for (const [chain, r] of Object.entries(results || {})) {
      if (!r?.candidates) continue;
      const cands = r.candidates.slice(0, 8);
      const profitable = cands.filter(c => c.netUsd > 0);
      profitableCount += profitable.length;
      totalCount += cands.length;
      chains.push({ chain, candidates: cands, profitable, block: r.block, livePools: r.livePools });
    }
    return { chains, profitableCount, totalCount };
  }, [results]);

  const oppSet = useMemo(() => {
    const s = new Set();
    for (const o of opportunities || []) s.add(`${o.chain}:${o.tokenPath.join('>')}`);
    return s;
  }, [opportunities]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <Network className="w-4 h-4" /> Route Graph
          {data.profitableCount > 0 && (
            <Badge className="bg-emerald-100 text-emerald-700 text-[10px]">{data.profitableCount} profitable</Badge>
          )}
        </h3>
        <div className="flex gap-3 text-[11px] text-muted-foreground">
          <span>{data.totalCount} routes</span>
          <span className="text-emerald-500">{data.profitableCount} green</span>
          <span className="text-rose-500">{data.totalCount - data.profitableCount} red</span>
        </div>
      </div>

      {data.chains.length === 0 ? (
        <div className="text-xs text-muted-foreground text-center py-8 border rounded-lg bg-muted/20">
          Run a scan to visualize live route graphs — profitable cycles appear in green.
        </div>
      ) : (
        <div className="space-y-3">
          {data.chains.map(({ chain, candidates, block, livePools }) => (
            <div key={chain} className="space-y-2 p-3 rounded-lg border bg-card">
              <div className="flex items-center justify-between">
                <Badge variant="outline" className={`text-[10px] uppercase ${CHAIN_COLORS[chain] || ''}`}>{chain}</Badge>
                <span className="text-[10px] text-muted-foreground">blk {block} · {livePools} pools</span>
              </div>
              <div className="space-y-1.5">
                {candidates.map((c, i) => {
                  const isProfitable = c.netUsd > 0;
                  const isOpp = oppSet.has(`${c.chain}:${c.tokenPath.join('>')}`);
                  return (
                    <div key={i} className={`p-2 rounded-md border ${isProfitable ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-border bg-muted/20'}`}>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {c.tokenPath.map((sym, j) => (
                          <React.Fragment key={j}>
                            {j > 0 && <GitBranch className={`w-3 h-3 ${isProfitable ? 'text-emerald-500' : 'text-muted-foreground'}`} />}
                            <span className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded ${isProfitable ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground'}`}>{sym}</span>
                          </React.Fragment>
                        ))}
                        <div className="flex-1" />
                        <span className={`text-xs font-mono font-bold ${isProfitable ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {isProfitable ? '+' : ''}${(c.netUsd || 0).toFixed(4)}
                        </span>
                        {isOpp && <Badge className="bg-emerald-500/20 text-emerald-400 text-[9px] px-1.5">EXEC</Badge>}
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1.5">
                        {isProfitable ? <TrendingUp className="w-3 h-3 text-emerald-500" /> : <TrendingDown className="w-3 h-3 text-rose-500" />}
                        {c.dexPath} · {c.hops} hops · spread {c.spreadPct?.toFixed(3) || '0'}%
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}