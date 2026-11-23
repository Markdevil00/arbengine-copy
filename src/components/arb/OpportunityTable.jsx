import React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Play, FlaskConical } from 'lucide-react';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { formatRoute } from '@/lib/format';

const money = (n) => (n >= 0 ? '$' : '-$') + Math.abs(n).toFixed(4);

export default function OpportunityTable({ opportunities, onDryRun, onExecute, executing }) {
  if (!opportunities || opportunities.length === 0) {
    return (
      <div className="text-center py-8 rounded-lg border bg-card">
        <p className="text-sm text-muted-foreground">No executable opportunities right now.</p>
        <p className="text-xs text-muted-foreground mt-1">The engine scans live pools every cycle. Profitable loops are rare and close in milliseconds — leave it running and watch the candidate table for near-misses.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {opportunities.map((o, i) => (
        <div key={i} className="p-3 rounded-lg border bg-emerald-500/5 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[o.chain] || ''}`}>{o.chain}</Badge>
            <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 text-[10px]">executable</Badge>
            <span className="text-[10px] text-muted-foreground">{o.hops} hops · ${o.sizeUsd.toFixed(0)} · {o.provider}</span>
            <div className="flex-1" />
            <span className="text-sm font-mono font-semibold text-emerald-600">{money(o.netUsd)}</span>
            <Button size="sm" variant="outline" onClick={() => onDryRun(o)} disabled={executing}><FlaskConical className="w-3.5 h-3.5" /> Dry run</Button>
            <Button size="sm" onClick={() => onExecute(o)} disabled={executing}><Play className="w-3.5 h-3.5" /> Execute</Button>
          </div>
          <div className="text-xs font-mono text-muted-foreground">{formatRoute(o.route)}</div>
        </div>
      ))}
    </div>
  );
}