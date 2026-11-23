import React, { useMemo } from 'react';
import { ScatterChart, Scatter, XAxis, YAxis, ZAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Activity, Waves, Brain } from 'lucide-react';

const ZONE_COLORS = {
  reverting: '#10b981',
  trending: '#ef4444',
  neutral: '#6b7280',
};

export default function StatisticalArbitrage({ statArb }) {
  const chartData = useMemo(() => statArb.slice(0, 30).map((s) => ({
    predictability: s.predictability,
    condensedScore: s.condensedScore,
    sampleSize: s.sampleSize,
    zone: s.meanReverting ? 'reverting' : s.trending ? 'trending' : 'neutral',
  })), [statArb]);

  if (!statArb.length) {
    return <div className="py-12 text-center text-sm text-muted-foreground">No statistical arbitrage data — need at least 3 opportunities per route to compute metrics.</div>;
  }

  const meanRevertingCount = statArb.filter((s) => s.meanReverting).length;
  const avgPredictability = statArb.reduce((s, r) => s + r.predictability, 0) / statArb.length;
  const topScore = statArb[0]?.condensedScore || 0;

  const cards = [
    { label: 'Routes analyzed', value: statArb.length, icon: Activity, color: 'text-purple-400', bg: 'bg-purple-500/10' },
    { label: 'Mean-reverting', value: meanRevertingCount, icon: Waves, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
    { label: 'Avg predictability', value: `${(avgPredictability * 100).toFixed(0)}%`, icon: Brain, color: 'text-cyan-400', bg: 'bg-cyan-500/10' },
    { label: 'Top condensed score', value: topScore.toFixed(3), icon: Activity, color: 'text-amber-400', bg: 'bg-amber-500/10' },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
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

      <div className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">Predictability vs Condensed Score</h3>
        <ResponsiveContainer width="100%" height={260}>
          <ScatterChart margin={{ left: 0, right: 20, top: 10, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis type="number" dataKey="predictability" name="Predictability" domain={[0, 1]} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} />
            <YAxis type="number" dataKey="condensedScore" name="Condensed Score" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
            <ZAxis type="number" dataKey="sampleSize" range={[30, 200]} />
            <Tooltip
              cursor={{ strokeDasharray: '3 3' }}
              contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '0.5rem', fontSize: 12 }}
              formatter={(v, n) => [n === 'predictability' ? `${(v * 100).toFixed(0)}%` : v.toFixed(3), n]}
            />
            <Scatter data={chartData.filter((d) => d.zone === 'reverting')} fill={ZONE_COLORS.reverting} name="Mean-reverting" />
            <Scatter data={chartData.filter((d) => d.zone === 'trending')} fill={ZONE_COLORS.trending} name="Trending" />
            <Scatter data={chartData.filter((d) => d.zone === 'neutral')} fill={ZONE_COLORS.neutral} name="Neutral" />
          </ScatterChart>
        </ResponsiveContainer>
        <div className="flex gap-4 text-xs">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Mean-reverting</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" /> Trending</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-500" /> Neutral</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Route</TableHead>
              <TableHead>Chain</TableHead>
              <TableHead className="text-right">Samples</TableHead>
              <TableHead className="text-right">Mean Spread</TableHead>
              <TableHead className="text-right">Z-Score</TableHead>
              <TableHead className="text-right">Autocorr</TableHead>
              <TableHead className="text-right">Hurst</TableHead>
              <TableHead className="text-right">Entropy</TableHead>
              <TableHead className="text-right">Predict.</TableHead>
              <TableHead className="text-right">Condensed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {statArb.slice(0, 20).map((s) => (
              <TableRow key={s.route}>
                <TableCell className="font-mono text-xs max-w-[140px] truncate" title={s.route}>{s.route}</TableCell>
                <TableCell className="text-xs uppercase">{s.chain || '—'}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{s.sampleSize}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">${s.meanSpread.toFixed(4)}</TableCell>
                <TableCell className={`text-right tabular-nums text-xs ${s.zScore > 1 ? 'text-emerald-400' : s.zScore < -1 ? 'text-red-400' : ''}`}>{s.zScore.toFixed(2)}</TableCell>
                <TableCell className={`text-right tabular-nums text-xs ${s.meanReverting ? 'text-emerald-400' : s.trending ? 'text-red-400' : 'text-muted-foreground'}`}>{s.autocorr.toFixed(3)}</TableCell>
                <TableCell className={`text-right tabular-nums text-xs ${s.hurst < 0.5 ? 'text-emerald-400' : s.hurst > 0.5 ? 'text-red-400' : ''}`}>{s.hurst.toFixed(3)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs text-muted-foreground">{s.entropy.toFixed(3)}</TableCell>
                <TableCell className="text-right tabular-nums text-xs">{(s.predictability * 100).toFixed(0)}%</TableCell>
                <TableCell className="text-right tabular-nums text-xs font-semibold text-amber-400">{s.condensedScore.toFixed(3)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="p-3 rounded-lg border border-purple-500/20 bg-purple-500/5 space-y-1.5">
        <p className="text-xs text-muted-foreground">
          <span className="font-semibold text-purple-400">Condensed statistical arbitrage:</span> Combines Hurst exponent (R/S analysis for mean-reversion), Shannon entropy (predictability of viable/non-viable pattern), lag-1 autocorrelation (trend vs reversion), and z-score (current spread vs historical norm).
        </p>
        <p className="text-xs text-muted-foreground">
          <span className="font-semibold text-emerald-400">Mean-reverting routes</span> (Hurst &lt; 0.5, negative autocorrelation) are prime candidates — the spread tends to snap back, making repeated execution reliable. Prioritize routes with high predictability + high condensed score.
        </p>
      </div>
    </div>
  );
}