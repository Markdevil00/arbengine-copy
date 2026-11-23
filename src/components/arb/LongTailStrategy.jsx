import React from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TrendingUp, Sigma } from 'lucide-react';

export default function LongTailStrategy({ longTail, windowHours }) {
  if (!longTail.length) {
    return <div className="py-12 text-center text-sm text-muted-foreground">No long-tail candidates in this window — routes with ≥40% success rate and small consistent profits will appear here.</div>;
  }

  const totalProjected = longTail.reduce((s, r) => s + r.projectedDaily, 0);
  const avgSuccess = longTail.reduce((s, r) => s + r.successRate, 0) / longTail.length;
  const dailyScale = 24 / windowHours;
  const projectedDaily = totalProjected * dailyScale;

  const cards = [
    { label: 'Long-tail routes', value: longTail.length, icon: Sigma, color: 'text-cyan-400', bg: 'bg-cyan-500/10' },
    { label: 'Avg success rate', value: `${(avgSuccess * 100).toFixed(0)}%`, icon: TrendingUp, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
    { label: 'Projected daily profit', value: `$${projectedDaily.toFixed(4)}`, icon: TrendingUp, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="p-3 rounded-lg border bg-card space-y-1.5">
              <div className={`w-7 h-7 rounded-md ${c.bg} flex items-center justify-center`}>
                <Icon className={`w-3.5 h-3.5 ${c.color}`} />
              </div>
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{c.label}</div>
              <div className={`text-sm font-bold tabular-nums ${c.color}`}>{c.value}</div>
            </div>
          );
        })}
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Route</TableHead>
              <TableHead>Chain</TableHead>
              <TableHead className="text-right">Trades</TableHead>
              <TableHead className="text-right">Success</TableHead>
              <TableHead className="text-right">Avg Profit</TableHead>
              <TableHead className="text-right">CV</TableHead>
              <TableHead className="text-right">Tail Score</TableHead>
              <TableHead className="text-right">Proj/window</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {longTail.map((r) => (
              <TableRow key={r.route}>
                <TableCell className="font-mono text-xs max-w-[160px] truncate" title={r.route}>{r.route}</TableCell>
                <TableCell className="text-xs uppercase">{r.chain || '—'}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{r.total}</TableCell>
                <TableCell className="text-right tabular-nums text-xs text-emerald-400">{(r.successRate * 100).toFixed(0)}%</TableCell>
                <TableCell className="text-right tabular-nums text-xs">${r.avgProfit.toFixed(4)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs text-muted-foreground">{isFinite(r.cv) ? r.cv.toFixed(2) : '∞'}</TableCell>
                <TableCell className="text-right tabular-nums text-xs font-semibold text-cyan-400">{r.tailScore.toFixed(3)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">${r.projectedDaily.toFixed(4)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="p-3 rounded-lg border border-cyan-500/20 bg-cyan-500/5">
        <p className="text-xs text-muted-foreground">
          <span className="font-semibold text-cyan-400">Long-tail strategy:</span> These routes produce small but consistent profits. Their cumulative effect compounds over high-frequency scanning. Prioritize routes with the highest tail score in the engine config — set a lower min-profit threshold for these specific paths to capture micro-opportunities that would otherwise be filtered out.
        </p>
      </div>
    </div>
  );
}