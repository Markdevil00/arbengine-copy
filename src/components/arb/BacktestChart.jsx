import React from 'react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, ReferenceLine, CartesianGrid } from 'recharts';

export default function BacktestChart({ samples, threshold }) {
  if (!samples || samples.length === 0) return null;

  const data = samples.map(s => ({
    block: s.block,
    netUsd: Number(s.netUsd?.toFixed(4) || 0),
    grossUsd: Number(s.grossUsd?.toFixed(4) || 0),
    time: s.timestamp ? new Date(s.timestamp * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : `#${s.block}`,
    status: s.status,
  }));

  const maxAbs = Math.max(...data.map(d => Math.abs(d.netUsd)), 0.01);

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
          <defs>
            <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity={0.6} />
              <stop offset="100%" stopColor="#10b981" stopOpacity={0.05} />
            </linearGradient>
            <linearGradient id="lossGrad" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#ef4444" stopOpacity={0.6} />
              <stop offset="100%" stopColor="#ef4444" stopOpacity={0.05} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.3} />
          <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} tickFormatter={v => `$${v}`} domain={[-maxAbs, maxAbs]} />
          <Tooltip
            contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px', fontSize: '12px' }}
            labelStyle={{ color: 'hsl(var(--foreground))' }}
            formatter={(v, name) => [`$${Number(v).toFixed(4)}`, name === 'netUsd' ? 'Net profit' : 'Gross profit']}
          />
          <ReferenceLine y={0} stroke="hsl(var(--border))" />
          {threshold && <ReferenceLine y={threshold} stroke="#f59e0b" strokeDasharray="4 4" label={{ value: 'min profit', fontSize: 9, fill: '#f59e0b' }} />}
          <Area type="monotone" dataKey="netUsd" stroke="#10b981" strokeWidth={1.5} fill="url(#profitGrad)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}