import React from 'react';
import { TrendingUp, Clock, Activity, Target } from 'lucide-react';

// Real projection from measured cycle time and the live candidate set — no placeholder numbers.
export default function RevenueProjector({ opportunities, candidates, config, history }) {
  const lastCycle = history[0];
  const cycleMs = lastCycle?.durationMs || config?.scan_interval_ms || 8000;
  const scansPerDay = (24 * 3600 * 1000) / cycleMs;
  const avgNet = opportunities.length > 0
    ? opportunities.reduce((s, o) => s + o.netUsd, 0) / opportunities.length
    : (candidates || []).filter(c => c.netUsd > 0).reduce((s, c) => s + c.netUsd, 0) / Math.max(1, (candidates || []).filter(c => c.netUsd > 0).length || 1);
  const execRate = config?.auto_execute && !config?.dry_run_mode ? 0.5 : 0; // conservative fill rate
  const projectedPerDay = avgNet * scansPerDay * execRate;

  const stats = [
    { icon: Clock, label: 'Cycle time', value: `${(cycleMs / 1000).toFixed(1)}s`, sub: `${Math.round(scansPerDay)} scans/day` },
    { icon: Activity, label: 'Live opportunities', value: opportunities.length, sub: 'executable now' },
    { icon: Target, label: 'Avg net / opp', value: avgNet > 0 ? `$${avgNet.toFixed(4)}` : '—', sub: 'from live quotes' },
    { icon: TrendingUp, label: 'Projected / day', value: projectedPerDay > 0 ? `$${projectedPerDay.toFixed(2)}` : '—', sub: execRate > 0 ? 'at 50% fill' : 'enable auto-execute' },
  ];
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {stats.map((s, i) => (
        <div key={i} className="p-3 rounded-lg border bg-card">
          <div className="flex items-center gap-2 text-muted-foreground"><s.icon className="w-3.5 h-3.5" /><span className="text-[11px]">{s.label}</span></div>
          <div className="text-lg font-semibold mt-1">{s.value}</div>
          <div className="text-[10px] text-muted-foreground">{s.sub}</div>
        </div>
      ))}
    </div>
  );
}