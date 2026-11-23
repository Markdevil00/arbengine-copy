import React from 'react';
import { BarChart3, Layers } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { profitSpectrum } from '@/lib/profitSpectrum';

function Metric({ label, value, sub, accent }) {
  return (
    <div className="p-2 rounded-md bg-muted/30">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className={`text-sm font-semibold font-mono ${accent || ''}`}>{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

function SpectrumTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const band = payload[0].payload;
  return (
    <div className="rounded-md border bg-card px-2.5 py-2 text-[11px] shadow-lg">
      <div className="font-semibold">{band.label}</div>
      <div className="text-muted-foreground">{band.count} fill{band.count === 1 ? '' : 's'}</div>
      <div className="font-mono">${band.netUsd.toFixed(4)} net</div>
    </div>
  );
}

export default function ProfitSpectrumChart({ trades }) {
  const spectrum = profitSpectrum(trades);
  const microCount = spectrum.bands.filter(b => b.micro).reduce((s, b) => s + b.count, 0);
  const highCount = spectrum.bands.filter(b => b.highValue).reduce((s, b) => s + b.count, 0);
  const share = (n) => spectrum.positive ? `${((n / spectrum.positive) * 100).toFixed(0)}%` : '0%';

  return (
    <div className="p-4 rounded-lg border bg-card space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <BarChart3 className="w-4 h-4" /> Net-profit spectrum
          <Badge variant="outline" className="text-[10px] gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            live
          </Badge>
        </h3>
        <span className="text-[11px] text-muted-foreground">{spectrum.positive} net-positive of {spectrum.settled} settled</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Metric label="Net-positive fills" value={spectrum.positive} accent="text-emerald-500" />
        <Metric label="Total net" value={`$${spectrum.positiveUsd.toFixed(4)}`} accent="text-emerald-500" sub={`largest $${spectrum.largestUsd.toFixed(4)}`} />
        <Metric label="Micro (< $0.01)" value={microCount} sub={share(microCount)} accent="text-amber-500" />
        <Metric label="High-value (≥ $100)" value={highCount} sub={share(highCount)} accent="text-cyan-500" />
      </div>

      {spectrum.positive > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={spectrum.bands} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(220 15% 14%)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 9, fill: 'hsl(215 15% 55%)' }} interval={0} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'hsl(215 15% 55%)' }} width={28} />
              <Tooltip cursor={{ fill: 'hsl(220 15% 14% / 0.4)' }} content={<SpectrumTooltip />} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                {spectrum.bands.map(b => <Cell key={b.id} fill={b.color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>

          <div className="grid sm:grid-cols-3 gap-1.5">
            {spectrum.bands.map(b => (
              <div key={b.id} className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-muted/30 text-[11px]">
                <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: b.color }} />
                <span className="flex-1 truncate">{b.label}</span>
                <span className="font-mono text-muted-foreground">{b.count}×</span>
                <span className="font-mono">{b.count ? `$${b.netUsd.toFixed(4)}` : '—'}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="h-[180px] flex items-center justify-center text-center">
          <div className="space-y-1">
            <Layers className="w-8 h-8 text-muted-foreground/30 mx-auto" />
            <p className="text-xs text-muted-foreground">No net-positive fills yet — every settled profit lands here, sub-cent included.</p>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        Bars are fill counts per net-profit band, updated as trades settle. {spectrum.zeroOrLoss > 0 ? `${spectrum.zeroOrLoss} zero or losing fill${spectrum.zeroOrLoss === 1 ? '' : 's'} excluded.` : 'No zero or losing fills.'}
      </p>
    </div>
  );
}