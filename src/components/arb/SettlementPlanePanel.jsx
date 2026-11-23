import React, { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Activity, RotateCcw, Waves } from 'lucide-react';
import { planeReport, planeSummary, resetPlane } from '@/lib/settlementPlane';
import { formatUsd } from '@/lib/precise';
import { CHAIN_COLORS } from '@/lib/chainStyles';

const STATUS = {
  armed: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  warming: 'bg-amber-100 text-amber-700 border-amber-200',
  decayed: 'bg-rose-100 text-rose-700 border-rose-200',
};

export default function SettlementPlanePanel({ refreshKey }) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ tracked: 0, armed: 0, warming: 0, decayed: 0 });

  useEffect(() => {
    const tick = () => { setRows(planeReport()); setSummary(planeSummary()); };
    tick();
    const t = setInterval(tick, 2500);
    return () => clearInterval(t);
  }, [refreshKey]);

  return (
    <div className="p-4 rounded-lg border bg-card space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Waves className="w-4 h-4 text-cyan-500" />
        <h3 className="text-sm font-semibold">Settlement plane</h3>
        <Badge variant="outline" className="text-[10px]">{summary.armed} armed</Badge>
        <Badge variant="outline" className="text-[10px]">{summary.warming} warming</Badge>
        <Badge variant="outline" className="text-[10px]">{summary.decayed} decayed</Badge>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" className="h-6 text-[10px] gap-1" onClick={() => { resetPlane(); setRows([]); setSummary({ tracked: 0, armed: 0, warming: 0, decayed: 0 }); }}>
          <RotateCcw className="w-3 h-3" /> Reset
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        A divergence arms only after it survives several independent polls on new blocks, inside a minimum wall-clock window and at least the retention share of its opening spread. The trade itself stays atomic.
      </p>
      {rows.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
          <Activity className="w-3.5 h-3.5" /> No routes observed yet. Start the engine; the first polls warm the plane.
        </div>
      ) : (
        <div className="space-y-1.5 max-h-72 overflow-y-auto">
          {rows.slice(0, 24).map(r => (
            <div key={`${r.chain}:${r.key}`} className="flex items-center gap-2 flex-wrap text-[11px] p-2 rounded-md border bg-background/50">
              <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[r.chain] || ''}`}>{r.chain}</Badge>
              <Badge variant="outline" className={`text-[10px] ${STATUS[r.status] || ''}`}>{r.status}</Badge>
              <span className="font-mono text-[10px] truncate max-w-[220px] flex-1">{r.key}</span>
              <span className="text-muted-foreground">{r.latestSpreadBps} bps</span>
              <span className="text-muted-foreground">{r.streak} poll{r.streak === 1 ? '' : 's'}{r.pollsRemaining ? ` · ${r.pollsRemaining} to arm` : ''}</span>
              <span className="text-muted-foreground">{Math.round((r.windowMs || 0) / 100) / 10}s</span>
              <span className="text-muted-foreground">ret {Math.round((r.retentionBps || 0) / 100)}%</span>
              <span className={`font-mono ${BigInt(r.latestNetUnits || '0') > 0n ? 'text-emerald-600' : 'text-muted-foreground'}`}>{formatUsd(BigInt(r.latestNetUnits || '0'), 6)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}