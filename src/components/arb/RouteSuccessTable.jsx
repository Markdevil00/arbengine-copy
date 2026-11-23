import React, { useState } from 'react';
import { ArrowUpDown, Trophy } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const COLUMNS = [
  { key: 'route', label: 'Route', sortable: true },
  { key: 'chain', label: 'Chain', sortable: true },
  { key: 'total', label: 'Trades', sortable: true, numeric: true },
  { key: 'successRate', label: 'Success', sortable: true, numeric: true },
  { key: 'avgProfit', label: 'Avg Net', sortable: true, numeric: true },
  { key: 'stdDev', label: 'Std Dev', sortable: true, numeric: true },
  { key: 'consistencyScore', label: 'Consistency', sortable: true, numeric: true },
  { key: 'sharpe', label: 'Sharpe', sortable: true, numeric: true },
];

function rateColor(rate) {
  if (rate >= 0.7) return 'text-emerald-400';
  if (rate >= 0.4) return 'text-amber-400';
  return 'text-red-400';
}

export default function RouteSuccessTable({ routes }) {
  const [sortKey, setSortKey] = useState('consistencyScore');
  const [asc, setAsc] = useState(false);

  const sorted = [...routes].sort((a, b) => {
    const av = a[sortKey] ?? -Infinity;
    const bv = b[sortKey] ?? -Infinity;
    return asc ? av - bv : bv - av;
  });

  const toggleSort = (key) => {
    if (sortKey === key) setAsc(!asc);
    else { setSortKey(key); setAsc(false); }
  };

  if (!routes.length) {
    return <div className="py-12 text-center text-sm text-muted-foreground">No 4-hop trades in this window — run the engine to collect data.</div>;
  }

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {COLUMNS.map((c) => (
                <TableHead key={c.key} className={c.numeric ? 'text-right' : ''}>
                  <button onClick={() => toggleSort(c.key)} className="inline-flex items-center gap-1 hover:text-foreground">
                    {c.label}
                    {sortKey === c.key && <ArrowUpDown className="w-3 h-3" />}
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((r, i) => (
              <TableRow key={r.route} className={i < 3 ? 'bg-emerald-500/5' : ''}>
                <TableCell className="font-mono text-xs max-w-[160px] truncate" title={r.route}>
                  {i < 3 && <Trophy className="inline w-3 h-3 mr-1 text-amber-400" />}
                  {r.route}
                </TableCell>
                <TableCell className="text-xs uppercase">{r.chain || '—'}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{r.total}</TableCell>
                <TableCell className="text-right">
                  <div className="flex items-center gap-1.5 justify-end">
                    <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                      <div className={`h-full ${r.successRate >= 0.7 ? 'bg-emerald-500' : r.successRate >= 0.4 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${r.successRate * 100}%` }} />
                    </div>
                    <span className={`text-xs tabular-nums ${rateColor(r.successRate)}`}>{(r.successRate * 100).toFixed(0)}%</span>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums text-xs">${r.avgProfit.toFixed(4)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs text-muted-foreground">${r.stdDev.toFixed(4)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs font-semibold text-emerald-400">{r.consistencyScore.toFixed(3)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{r.sharpe === 999 ? '∞' : r.sharpe.toFixed(2)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">Consistency = success rate × (1 / (1 + coefficient of variation)). Top 3 highlighted. Click any header to sort.</p>
    </div>
  );
}