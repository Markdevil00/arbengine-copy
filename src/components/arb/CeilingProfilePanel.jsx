import React from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { CEILING_PROFILES, CEILING_PROFILE_IDS, profileSettings, matchCeilingProfile } from '@/lib/ceilingProfiles';
import { dynamicSlippageBps, dynamicGasMultiplier } from '@/lib/dynamicParams';
import { CONFIG_LIMITS } from '@/lib/configLimits';

const fmt = (n) => Number(n || 0).toLocaleString('en-US');

function CeilingField({ label, field, local, set }) {
  const lim = CONFIG_LIMITS[field];
  return (
    <div className="space-y-1">
      <Label className="text-xs flex items-center justify-between">{label} <span className="text-[10px] text-muted-foreground font-normal">{lim.range}</span></Label>
      <Input type="number" min={lim.min} max={lim.max} step={lim.step} value={local[field] ?? lim.recommended}
        onChange={e => {
          const n = Number(e.target.value);
          if (e.target.value === '' || !Number.isFinite(n)) return;
          set(field, Math.min(lim.max, Math.max(lim.min, n)));
        }} className="h-8 text-xs" />
    </div>
  );
}

export default function CeilingProfilePanel({ local, set }) {
  const active = matchCeilingProfile(local);
  const dynamic = local.dynamic_params !== false;
  const slipCalm = dynamicSlippageBps(local, { hops: local.max_hops, spreadBps: 60, congestion: 0.2 });
  const slipBusy = dynamicSlippageBps(local, { hops: local.max_hops, spreadBps: 120, congestion: 0.9 });
  const multCalm = dynamicGasMultiplier(local, { hops: local.max_hops, congestion: 0.2 });
  const multBusy = dynamicGasMultiplier(local, { hops: local.max_hops, congestion: 0.9 });
  const pick = (id) => {
    const settings = profileSettings(id);
    if (!settings) { set('ceiling_profile', 'custom'); return; }
    for (const [k, v] of Object.entries(settings)) set(k, v);
    set('ceiling_profile', id);
  };

  return (
    <section className="p-4 rounded-lg border bg-card space-y-3">
      <div>
        <h3 className="text-sm font-semibold">Engine profile</h3>
        <p className="text-[10px] text-muted-foreground leading-snug">One pick sets hops, slippage, gas headroom and max gas together. The engine works at or below those numbers, and a route needing more gas than the ceiling is not sent. Save settings stores the profile on your account.</p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {CEILING_PROFILE_IDS.map(id => {
          const p = CEILING_PROFILES[id];
          const on = active === id;
          return (
            <button key={id} onClick={() => pick(id)} aria-pressed={on}
              className={`px-2 py-2 rounded-md border text-left transition-colors ${on ? 'bg-primary/10 border-primary text-foreground' : 'bg-muted border-border text-muted-foreground hover:text-foreground'}`}>
              <span className="block text-xs font-semibold">{p.label}</span>
              <span className="block text-[10px] font-mono leading-tight">{p.max_hops}h · {p.slippage_bps} bps</span>
              <span className="block text-[10px] font-mono leading-tight">{p.gas_multiplier.toFixed(2)}× · {fmt(p.max_gas_limit)}</span>
            </button>
          );
        })}
      </div>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] text-muted-foreground leading-snug">
          {active === 'custom' ? 'Custom ceilings below: set each one yourself.' : CEILING_PROFILES[active]?.blurb}
        </p>
        <button onClick={() => set('ceiling_profile', 'custom')}
          className={`shrink-0 px-2 py-1 rounded-md border text-[11px] ${active === 'custom' ? 'bg-primary/10 border-primary text-foreground' : 'bg-muted border-border text-muted-foreground hover:text-foreground'}`}>
          Custom
        </button>
      </div>
      {active === 'custom' && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <CeilingField label="Max hops" field="max_hops" local={local} set={set} />
          <CeilingField label="Slippage ceiling (bps)" field="slippage_tolerance_bps" local={local} set={set} />
          <CeilingField label="Gas multiplier ceiling" field="gas_multiplier" local={local} set={set} />
          <CeilingField label="Max gas (units)" field="max_gas_limit" local={local} set={set} />
        </div>
      )}
      <p className="text-[10px] text-muted-foreground leading-snug border-t pt-2">
        {dynamic
          ? `Working range now: ${slipCalm}–${slipBusy} bps slippage, ${multCalm.toFixed(2)}×–${multBusy.toFixed(2)}× gas, up to ${fmt(local.max_gas_limit)} gas and ${local.max_hops} hops per trade.`
          : `Dynamic off: exactly ${local.slippage_tolerance_bps} bps slippage, ${Number(local.gas_multiplier).toFixed(2)}× gas, up to ${fmt(local.max_gas_limit)} gas and ${local.max_hops} hops per trade.`}
      </p>
    </section>
  );
}