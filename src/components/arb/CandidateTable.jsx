import React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Play, FlaskConical, CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { CHAIN_COLORS, STATUS_COLORS } from '@/lib/chainStyles';
import { formatRoute } from '@/lib/format';

const money = (n) => (n >= 0 ? '$' : '-$') + Math.abs(n).toFixed(4);

export default function CandidateTable({ candidates, onDryRun, onExecute, executing, dryRunById }) {
  if (!candidates || candidates.length === 0) {
    return <div className="text-center py-8 text-sm text-muted-foreground">No loops above break-even this cycle. Only loops with a positive marginal spread are simulated — see Tightest loops for how close each chain is.</div>;
  }
  return (
    <div className="space-y-2">
      {candidates.map((c, i) => {
        const dr = dryRunById?.[c.id];
        const drVer = dr?.verified;
        const drBad = dr && dr.stages.some(s => s.failed);
        return (
          <div key={i} className="p-3 rounded-lg border bg-card space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[c.chain] || ''}`}>{c.chain}</Badge>
              <Badge variant="outline" className={`text-[10px] ${STATUS_COLORS[c.status] || ''}`}>{c.status.replace('_', ' ')}</Badge>
              {drVer && <Badge className="text-[10px] bg-emerald-100 text-emerald-700"><CheckCircle2 className="w-3 h-3 mr-0.5" />verified +${dr.netUsd.toFixed(4)}</Badge>}
              {drBad && <Badge variant="outline" className="text-[10px] bg-rose-100 text-rose-700"><XCircle className="w-3 h-3 mr-0.5" />{dr.stages.find(s => !s.ok && !s.skipped)?.reason || 'reverts'}</Badge>}
              <span className="text-[10px] text-muted-foreground">
                {c.status === 'warming'
                  ? `${c.hops} hops · ${c.spreadBps} bps · ${c.pollsRemaining} poll${c.pollsRemaining === 1 ? '' : 's'} to confirm · blk ${c.block}`
                  : `${c.hops} hops · $${(c.sizeUsd || 0).toFixed(0)} · ${c.provider || '—'} · blk ${c.block}`}
              </span>
              <div className="flex-1" />
              <span className="text-xs font-mono">{c.status === 'warming' ? 'confirming' : money(c.netUsd)}</span>
              {c.status !== 'warming' && (
                <Button size="sm" variant="outline" onClick={() => onDryRun(c)} disabled={executing}>
                  <FlaskConical className="w-3.5 h-3.5" /> Dry run
                </Button>
              )}
              {c.status === 'executable' && (
                <Button size="sm" onClick={() => onExecute(c)} disabled={executing}>
                  <Play className="w-3.5 h-3.5" /> Execute
                </Button>
              )}
            </div>
            <div className="text-xs font-mono text-muted-foreground">{formatRoute(c.route)}</div>
            <div className="grid grid-cols-4 gap-2 text-[11px]">
              <div><span className="text-muted-foreground">gross</span> <span className="font-mono">{money(c.grossUsd)}</span></div>
              <div><span className="text-muted-foreground">flash fee</span> <span className="font-mono">{money(c.flashFeeUsd)}</span></div>
              <div><span className="text-muted-foreground">{c.sponsored ? 'gas (sponsored)' : 'gas'}</span> <span className="font-mono">{money(c.gasUsd)}</span></div>
              <div><span className="text-muted-foreground">spread</span> <span className="font-mono">{(c.spreadPct || 0).toFixed(3)}%</span></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}