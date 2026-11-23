import React, { useState } from 'react';
import { SlidersHorizontal, AlertTriangle, CheckCircle2, Loader2, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { CONFIG_LIMITS, PROFITABLE_DEFAULTS, computeGuardrails } from '@/lib/configLimits';

const money = (v) => `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 })}`;

const ROWS = [
  'min_profit_usd', 'max_gas_cost_usd', 'slippage_tolerance_bps', 'max_trade_size_usd',
  'scan_interval_ms', 'sim_candidates_per_chain', 'gas_multiplier', 'max_hops',
];

export default function ProfitGuardrails({ config, onSave }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  if (!config) return null;
  const g = computeGuardrails(config);

  const applyDefaults = async () => {
    setSaving(true);
    try {
      await onSave({ ...PROFITABLE_DEFAULTS, strategy_preset: 'aggressive' });
      toast({ title: 'Profitable defaults applied', description: 'Floor, costs and budget set to settle revenue' });
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-4 p-4 rounded-lg border bg-card">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center flex-shrink-0">
          <SlidersHorizontal className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold">Profit Guardrails</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Every settlement pays the flash fee plus your slippage allowance on size, and fixed gas unless sponsored.
            These are the ranges that still settle revenue instead of breaking even.
          </p>
        </div>
      </div>

      {/* Break-even model */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="p-2 rounded-md border bg-background/40">
          <div className="text-[10px] text-muted-foreground">Fixed gas</div>
          <div className="text-sm font-mono">{g.sponsored ? '$0.00' : money(g.gasUsd)}</div>
          <div className="text-[9px] text-muted-foreground">{g.sponsored ? 'sponsored' : 'unsponsored'}</div>
        </div>
        <div className="p-2 rounded-md border bg-background/40">
          <div className="text-[10px] text-muted-foreground">Round-trip cost</div>
          <div className="text-sm font-mono">{g.costBps} bps</div>
          <div className="text-[9px] text-muted-foreground">flash {g.flashFeeBps} + slip {g.slipBps}</div>
        </div>
        <div className="p-2 rounded-md border bg-background/40">
          <div className="text-[10px] text-muted-foreground">Minimum viable</div>
          <div className="text-sm font-mono">{money(g.minimumViableUsd)}</div>
          <div className="text-[9px] text-muted-foreground">at $1 size</div>
        </div>
        <div className="p-2 rounded-md border bg-background/40">
          <div className="text-[10px] text-muted-foreground">Cost at max size</div>
          <div className="text-sm font-mono">{money(g.costAtMaxUsd)}</div>
          <div className="text-[9px] text-muted-foreground">{money(config.max_trade_size_usd)} notional</div>
        </div>
      </div>

      <div className={`flex items-start gap-2 p-2.5 rounded-md text-xs ${g.reachable ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'}`}>
        {g.reachable ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />}
        <span>
          {g.reachable
            ? `Floor ${money(g.floor)} clears the ${money(g.minimumViableUsd)} minimum viable profit — settlements net positive.`
            : `Floor ${money(g.floor)} is below the ${money(g.minimumViableUsd)} cost floor — trades can settle at a loss. Raise it or enable sponsorship.`}
        </span>
      </div>

      {/* Ranges */}
      <div className="overflow-x-auto -mx-1 px-1">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-muted-foreground text-left">
              <th className="py-1 pr-2 font-medium">Setting</th>
              <th className="py-1 px-2 font-medium text-right">Min</th>
              <th className="py-1 px-2 font-medium text-right">Current</th>
              <th className="py-1 px-2 font-medium text-right">Recommended</th>
              <th className="py-1 pl-2 font-medium text-right">Max</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(key => {
              const l = CONFIG_LIMITS[key];
              if (!l) return null;
              const cur = config[key];
              const off = Number(cur) < l.min || Number(cur) > l.max;
              return (
                <tr key={key} className="border-t border-border/60">
                  <td className="py-1.5 pr-2">
                    <div className="font-mono">{key}</div>
                    <div className="text-[9px] text-muted-foreground leading-snug max-w-[280px]">{l.impact}</div>
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono text-muted-foreground">{l.min}</td>
                  <td className={`py-1.5 px-2 text-right font-mono ${off ? 'text-amber-600' : ''}`}>{cur}</td>
                  <td className="py-1.5 px-2 text-right font-mono text-emerald-600">{l.recommended}</td>
                  <td className="py-1.5 pl-2 text-right font-mono text-muted-foreground">{l.max}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={applyDefaults} disabled={saving} className="gap-1.5">
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
          Apply profitable defaults
        </Button>
        {config.gas_sponsorship_mode !== 'cdp_paymaster' && (
          <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600">
            gas unsponsored — fixed cost applies
          </Badge>
        )}
        {config.rpc_provider === 'public' && (
          <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600">
            public RPC — cycles may drop
          </Badge>
        )}
      </div>
    </div>
  );
}