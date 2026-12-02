import React from 'react';
import { Layers, Play, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { formatRoute } from '@/lib/format';
import { formatUsd } from '@/lib/precise';

const EXECUTABLE = ['executable', 'armed', 'profitable'];

export default function BulkExecutionPanel({ config, queue = [], results = [], running, executing, onRun, onSave }) {
  const enabled = config?.bulk_execution === true;
  const size = Math.max(2, Math.min(10, Number(config?.bulk_batch_size) || 3));
  const ready = queue.filter(c => EXECUTABLE.includes(c.status));

  return (
    <section className="rounded-lg border bg-card p-3 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-semibold flex items-center gap-1.5">
          <Layers className="w-4 h-4 text-primary" /> Bulk execution
          {ready.length > 0 && <Badge variant="outline" className="text-[10px]">{ready.length} queued</Badge>}
        </h3>
        <div className="flex items-center gap-2">
          <Switch checked={enabled} onCheckedChange={v => onSave({ bulk_execution: v })} disabled={!config} />
          <Label className="text-xs">{enabled ? 'On' : 'Off'}</Label>
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground leading-snug">
        Validated routes on the same chain are queued and sent together as one sponsored UserOperation:
        the bundler estimates the whole batch once, with your configured gas headroom, and each route
        settles from its own profit event. The batch is atomic, so a route that reverts reverts the batch.
      </p>

      {ready.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">Nothing queued. Confirmed routes are added here as the scanner validates them.</p>
      ) : (
        <div className="space-y-1">
          {ready.slice(0, 8).map((c, i) => (
            <div key={i} className="flex items-center gap-2 text-[11px]">
              <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[c.chain] || ''}`}>{c.chain}</Badge>
              <span className="font-mono truncate flex-1">{formatRoute(c.route)}</span>
              <span className="font-mono">{`$${Number(c.netUsd || 0).toFixed(4)}`}</span>
            </div>
          ))}
          {ready.length > 8 && <p className="text-[10px] text-muted-foreground">+{ready.length - 8} more waiting</p>}
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" onClick={() => onRun()} disabled={running || executing || ready.length < 2} className="gap-1.5">
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          {running ? 'Sending batch…' : `Run batch (${Math.min(ready.length, size)})`}
        </Button>
        <span className="text-[10px] text-muted-foreground">up to {size} routes per batch · change in Settings</span>
      </div>

      {results.length > 0 && (
        <div className="space-y-1 pt-2 border-t">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Last batch</p>
          {results.map((r, i) => (
            <div key={i} className="flex items-center gap-2 text-[11px]">
              {r.success ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> : <XCircle className="w-3.5 h-3.5 text-rose-500" />}
              <span className="font-mono truncate flex-1">{formatRoute(r.route?.route)}</span>
              <span className="font-mono">{r.success ? `${formatUsd(r.netUnits || 0n, 4)} net` : (r.error || 'reverted')}</span>
              {r.txHash && <span className="font-mono text-muted-foreground hidden sm:inline">{r.txHash.slice(0, 10)}…</span>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}