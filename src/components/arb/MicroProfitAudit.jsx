import React from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { getExplorerTxUrl } from '@/lib/chainConfig';
import { auditMicroProfit } from '@/lib/microProfit';
import { formatUsd } from '@/lib/precise';

const KIND = {
  sub_cent: { label: 'sub-cent', cls: 'border-amber-500/30 bg-amber-500/15 text-amber-500' },
  zero: { label: 'zero', cls: 'border-rose-500/30 bg-rose-500/15 text-rose-500' },
  loss: { label: 'loss', cls: 'border-rose-500/30 bg-rose-500/15 text-rose-500' },
};

function Stat({ label, value, sub }) {
  return (
    <div className="bg-card px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-base font-semibold tabular-nums">{value}</div>
      <div className="text-[10px] text-muted-foreground">{sub}</div>
    </div>
  );
}

export default function MicroProfitAudit({ trades, limit = 12 }) {
  const audit = auditMicroProfit(trades);
  if (!audit.settled) return null;
  const all = audit.sharePct === 100;

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex items-center gap-2 px-4 py-3 border-b flex-wrap">
        <AlertTriangle className="w-4 h-4 text-amber-500" />
        <h3 className="text-sm font-semibold">Sub-cent capture audit</h3>
        <Badge variant="outline" className={`text-[10px] ${all ? 'border-rose-500/30 bg-rose-500/15 text-rose-500' : 'border-amber-500/30 bg-amber-500/15 text-amber-500'}`}>
          {all ? '100% of settled fills' : `${audit.sharePct.toFixed(0)}% of settled fills`}
        </Badge>
        <div className="flex-1" />
        <span className="text-[11px] text-muted-foreground">{audit.flagged} of {audit.settled} settled under $0.01</span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-border">
        <Stat label="Under $0.01 net" value={`${audit.flagged}`} sub={`${audit.sharePct.toFixed(1)}% of settled`} />
        <Stat label="Notional in those fills" value={audit.flaggedNotionalUsd > 0 ? `$${audit.flaggedNotionalUsd.toFixed(2)}` : '—'} sub={`of $${audit.totalNotionalUsd.toFixed(2)} settled`} />
        <Stat label="Aggregate capture" value={audit.aggregateCaptureBps == null ? '—' : `${audit.aggregateCaptureBps.toFixed(2)} bps`} sub="net ÷ traded notional" />
        <Stat label="Multi-$100 fills" value={`${audit.bigNotionalCount}`} sub="hundreds traded, pennies kept" />
      </div>

      {audit.flagged === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">Every settled fill cleared $0.01.</p>
      ) : (
        <div className="divide-y">
          {audit.rows.slice(0, limit).map((r, i) => {
            const kind = KIND[r.kind];
            return (
              <div key={r.id || `${r.tx_hash}-${i}`} className="px-4 py-2.5 flex items-center gap-2 flex-wrap text-xs">
                <Badge variant="outline" className={`text-[10px] capitalize ${CHAIN_COLORS[r.chain] || ''}`}>{r.chain}</Badge>
                <Badge variant="outline" className={`text-[10px] ${kind.cls}`}>{kind.label}</Badge>
                <span className="font-mono text-[11px] text-muted-foreground truncate max-w-[260px]">{r.route || '—'}</span>
                <div className="flex-1" />
                <span className="text-muted-foreground">size <span className="font-mono text-foreground">{r.notionalUsd == null ? '—' : `$${r.notionalUsd.toFixed(0)}`}</span></span>
                <span className="text-muted-foreground">net <span className={`font-mono ${r.netUnits < 0n ? 'text-rose-500' : 'text-foreground'}`}>${formatUsd(r.netUnits, 6)}</span></span>
                <span className="text-muted-foreground">capture <span className="font-mono text-foreground">{r.captureBps == null ? '—' : `${r.captureBps.toFixed(2)} bps`}</span></span>
                {r.tx_hash && (
                  <a href={getExplorerTxUrl(r.chain, r.tx_hash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-500 hover:underline">
                    tx <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="px-4 py-3 text-[11px] text-muted-foreground leading-relaxed border-t">
        Audit only: any positive exact net stays executable, sub-cent included. Capture is net ÷ traded notional, so a tiny capture on a large fill points at price impact or pool fee tiers, not gas.
      </p>
    </section>
  );
}