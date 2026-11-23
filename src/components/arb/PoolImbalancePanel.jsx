import React, { useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertTriangle } from 'lucide-react';

export default function PoolImbalancePanel({ pools }) {
  const top10 = useMemo(() => pools.slice(0, 10), [pools]);

  if (!pools.length) {
    return <div className="py-12 text-center text-sm text-muted-foreground">No pool imbalance data in this window.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          Top Pool Imbalances (4-hop)
        </h3>
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={top10} layout="vertical" margin={{ left: 20, right: 20 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis type="number" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
            <YAxis type="category" dataKey="pair" tick={{ fontSize: 9 }} stroke="hsl(var(--muted-foreground))" width={120} />
            <Tooltip
              contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '0.5rem', fontSize: 12 }}
              formatter={(v) => [v.toFixed(2), 'Imbalance Score']}
            />
            <Bar dataKey="imbalanceScore" fill="#f59e0b" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Pool Pair</TableHead>
              <TableHead>Chain</TableHead>
              <TableHead className="text-right">Opps</TableHead>
              <TableHead className="text-right">Viable</TableHead>
              <TableHead className="text-right">Avg Spread</TableHead>
              <TableHead className="text-right">Spread Std</TableHead>
              <TableHead className="text-right">Imbalance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pools.slice(0, 20).map((p) => (
              <TableRow key={`${p.chain}:${p.pair}`}>
                <TableCell className="font-mono text-xs">{p.pair}</TableCell>
                <TableCell className="text-xs uppercase">{p.chain}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{p.count}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{(p.viabilityRate * 100).toFixed(0)}%</TableCell>
                <TableCell className="text-right tabular-nums text-xs">${p.avgSpread.toFixed(4)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs text-muted-foreground">${p.spreadStd.toFixed(4)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs font-semibold text-amber-400">{p.imbalanceScore.toFixed(2)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">Imbalance score = opportunity count × viability rate × (1 + avg spread). High scores indicate pools with persistent, exploitable asymmetry — prioritize these token pairs in the engine's token whitelist.</p>
    </div>
  );
}