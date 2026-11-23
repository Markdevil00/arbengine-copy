import React from 'react';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { CheckCircle2, XCircle, Clock } from 'lucide-react';

export default function ScanSummary({ results }) {
  const chains = Object.values(results);
  if (chains.length === 0) {
    return <div className="text-center py-6 text-sm text-muted-foreground">No scan run yet. Click <strong>Scan Now</strong> or start the engine.</div>;
  }
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
      {chains.map(r => (
        <div key={r.chain} className="p-3 rounded-lg border bg-card space-y-1.5">
          <div className="flex items-center gap-2">
            <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[r.chain] || ''}`}>{r.chain}</Badge>
            <div className="flex-1" />
            {r.connected ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> : <XCircle className="w-3.5 h-3.5 text-rose-500" />}
          </div>
          {r.connected ? (
            <>
              <div className="text-[11px] text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" /> block #{r.block} · {r.durationMs}ms</div>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                <div><span className="text-muted-foreground">pools</span> <span className="font-mono">{r.livePools}</span></div>
                <div><span className="text-muted-foreground">cycles</span> <span className="font-mono">{r.cycles}</span></div>
                <div><span className="text-muted-foreground">cands</span> <span className="font-mono">{r.candidates?.length || 0}</span></div>
                <div><span className="text-muted-foreground">best</span> <span className="font-mono">${(r.candidates?.[0]?.netUsd || 0).toFixed(4)}</span></div>
              </div>
              {r.optimization && (
                <div className="text-[10px] text-muted-foreground border-t pt-1 leading-snug space-y-0.5">
                  <div>
                    reversion reordered {r.optimization.reversion.reordered}/{r.optimization.reversion.routes}
                    {r.optimization.reversion.topChanged ? ' · top changed' : ''}
                  </div>
                  {r.optimization.warmStart.warmPlans > 0 && (
                    <div>
                      warm {r.optimization.warmStart.confirmed}/{r.optimization.warmStart.warmPlans} confirmed
                      {r.optimization.warmStart.won > 0 ? ` · ${r.optimization.warmStart.won} beat grid +$${r.optimization.warmStart.upliftUsd.toFixed(4)}` : ''}
                      {r.optimization.warmStart.rescued > 0 ? ` · ${r.optimization.warmStart.rescued} rescued` : ''}
                      {r.optimization.warmStart.moved > 0 ? ` · ${r.optimization.warmStart.moved} moved` : ''}
                      {r.optimization.warmStart.peakOffsetPct > 0 ? ` · peak off ${r.optimization.warmStart.peakOffsetPct.toFixed(1)}%` : ''}
                      {r.optimization.warmStart.extraSizes > 0 ? ` · +${r.optimization.warmStart.extraSizes} quotes` : ''}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="text-[11px] text-rose-500">{r.reason}</div>
          )}
        </div>
      ))}
    </div>
  );
}