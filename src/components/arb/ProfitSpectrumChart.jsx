import React, { useState } from 'react';
import { BarChart3, ChevronDown, Layers } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { profitSpectrum } from '@/lib/profitSpectrum';

export default function ProfitSpectrumChart({ trades }) {
  const [open, setOpen] = useState(false);
  const spectrum = profitSpectrum(trades);
  const microCount = spectrum.bands.filter(b => b.micro).reduce((s, b) => s + b.count, 0);
  const highCount = spectrum.bands.filter(b => b.highValue).reduce((s, b) => s + b.count, 0);
  return <details className="rounded-lg border bg-card p-3" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
      <BarChart3 className="h-4 w-4" /> Profit capture spectrum
      <Badge variant="outline" className="text-[10px]">{spectrum.positive}/{spectrum.settled} positive</Badge>
      <span className="ml-auto text-[10px] text-muted-foreground">micro {microCount} · ≥$100 {highCount}</span><ChevronDown className="h-3.5 w-3.5" />
    </summary>
    {open && <div className="mt-3">
      {spectrum.positive ? <ResponsiveContainer width="100%" height={130}>
        <BarChart data={spectrum.bands} margin={{ top: 3, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 9 }} /><YAxis allowDecimals={false} width={28} tick={{ fontSize: 9 }} />
          <Tooltip formatter={(v, _name, item) => [`${v} fills · $${item.payload.netUsd.toFixed(4)}`, item.payload.label]} />
          <Bar dataKey="count" isAnimationActive={false}>{spectrum.bands.map(b => <Cell key={b.id} fill={b.color} />)}</Bar>
        </BarChart>
      </ResponsiveContainer> : <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground"><Layers className="h-4 w-4" />No positive settled fills yet.</div>}
    </div>}
  </details>;
}
