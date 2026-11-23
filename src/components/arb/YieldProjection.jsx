import React, { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { projectAll, requiredTradesPerHour } from '@/lib/yieldModel';

const money = (v) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(2)}`);
const count = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));

export default function YieldProjection({ derived, paymasterCostUsd = 0 }) {
  const [tph, setTph] = useState('');
  const [net, setNet] = useState('');

  useEffect(() => {
    setTph(derived?.tradesPerHour ? derived.tradesPerHour.toFixed(2) : '');
    setNet(derived?.avgNetUsd ? derived.avgNetUsd.toFixed(4) : '');
  }, [derived]);

  const basis = { ...derived, tradesPerHour: Number(tph) || 0, avgNetUsd: Number(net) || 0 };
  const rows = projectAll(basis, paymasterCostUsd);
  const required = requiredTradesPerHour(paymasterCostUsd, basis.avgNetUsd);
  const measured = derived?.basis && derived.basis !== 'none';

  return (
    <div className="rounded-lg border bg-card p-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold">Yield projection</h3>
        <p className="text-[11px] text-muted-foreground">
          {measured ? `Measured from ${derived.note}.` : 'No measured history yet — enter a rate to model.'}
          {' '}Gas is excluded: the paymaster is billed monthly.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label className="text-[11px] text-muted-foreground">Trades / hour</Label>
          <Input value={tph} onChange={e => setTph(e.target.value)} placeholder="0.00" className="h-8 font-mono text-xs" />
        </div>
        <div>
          <Label className="text-[11px] text-muted-foreground">Mean net / trade (USD)</Label>
          <Input value={net} onChange={e => setNet(e.target.value)} placeholder="0.0000" className="h-8 font-mono text-xs" />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-muted-foreground border-b">
              <th className="text-left font-medium py-1.5">Timeline</th>
              <th className="text-right font-medium">Trades</th>
              <th className="text-right font-medium">Pessimistic</th>
              <th className="text-right font-medium">Base</th>
              <th className="text-right font-medium">Optimistic</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.key} className="border-b border-border/50 last:border-0">
                <td className="py-1.5">{r.label}</td>
                <td className="text-right font-mono tabular-nums">{count(r.base.trades)}</td>
                <td className="text-right font-mono tabular-nums text-rose-500">{money(r.pessimistic.settledUsd)}</td>
                <td className="text-right font-mono tabular-nums text-foreground">{money(r.base.settledUsd)}</td>
                <td className="text-right font-mono tabular-nums text-emerald-500">{money(r.optimistic.settledUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {paymasterCostUsd > 0 && (
        <p className="text-[11px] text-muted-foreground">
          Sponsor bill ${paymasterCostUsd.toFixed(2)}/mo needs{' '}
          <span className="font-mono text-foreground">{required == null ? '—' : required.toFixed(2)}</span>{' '}
          settled trades/hour to break even at this mean net.
        </p>
      )}
    </div>
  );
}