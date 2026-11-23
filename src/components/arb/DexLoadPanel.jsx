import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Gauge, Smartphone, Monitor, ShieldAlert } from 'lucide-react';
import { CHAINS } from '@/lib/chainConfig';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import {
  dexRows, dexesForChain, phoneSafeDexes, scanLoad, chainLatency, adaptiveChainBudget, MULTICALL_CHUNK,
} from '@/lib/dexCatalog';

const VERDICT_ICON = { phone: Smartphone, desktop: Monitor, saturated: ShieldAlert };

export default function DexLoadPanel({ local, set }) {
  const load = scanLoad(local);
  const chains = local.chains_enabled || [];
  const VerdictIcon = VERDICT_ICON[load.verdict.level] || Gauge;

  const toggle = (chain, dexId) => {
    const current = dexesForChain(local, chain);
    const next = current.includes(dexId) ? current.filter(d => d !== dexId) : [...current, dexId];
    if (!next.length) return;
    set('dexes_by_chain', { ...(local.dexes_by_chain || {}), [chain]: next });
  };

  const apply = (picker) => set('dexes_by_chain', Object.fromEntries(chains.map(c => [c, picker(c)])));

  return (
    <section className="p-4 rounded-lg border bg-card space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2"><Gauge className="w-4 h-4" /> DEX list & scan load</h3>
          <p className="text-[11px] text-muted-foreground">
            One multicall quote per directed pool edge, batched {MULTICALL_CHUNK} at a time. A V3 DEX costs four edges per pair, a Solidly fork two, a V2 one.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className={`text-[10px] gap-1 ${load.verdict.tone}`}>
            <VerdictIcon className="w-3 h-3" /> {load.verdict.label}
          </Badge>
          <Badge variant="outline" className="text-[10px] font-mono">
            {load.totalCalls.toLocaleString()} calls · {load.totalChunks} req/cycle
          </Badge>
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Call budget per chain</Label>
          <Input type="number" min={0} step={100} value={local.per_chain_call_budget ?? 1200}
            onChange={e => { const n = Number(e.target.value); set('per_chain_call_budget', e.target.value === '' || !Number.isFinite(n) || n < 0 ? 0 : Math.floor(n)); }}
            className="h-8 text-xs" />
        </div>
        <div className="sm:col-span-2 flex items-end gap-2">
          <Button size="sm" variant="outline" onClick={() => apply(phoneSafeDexes)} className="gap-1.5">
            <Smartphone className="w-3.5 h-3.5" /> Phone-safe set
          </Button>
          <Button size="sm" variant="outline" onClick={() => apply(c => Object.keys(CHAINS[c].dexes))} className="gap-1.5">
            <Monitor className="w-3.5 h-3.5" /> Every DEX
          </Button>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {load.chainBudget > 0
          ? `Each chain quotes its top-ranked DEXes until it reaches ${load.chainBudget.toLocaleString()} edges; the rest are skipped for that cycle. 0 disables the guard.`
          : 'No call budget: every enabled DEX on every chain is quoted each cycle.'}{' '}
        {load.verdict.detail}
      </p>

      <div className="space-y-2">
        {chains.map(chain => {
          const rows = dexRows(chain, dexesForChain(local, chain));
          const cap = adaptiveChainBudget(local, chain);
          const rtt = chainLatency(chain);
          const calls = rows.filter(r => r.enabled).reduce((s, r) => s + r.edges, 0);
          return (
            <div key={chain} className="p-2.5 rounded-md bg-muted/30 space-y-1.5">
              <div className="flex items-center gap-2 text-[11px]">
                <span className={`px-1.5 py-0.5 rounded border ${CHAIN_COLORS[chain] || ''}`}>{CHAINS[chain].name}</span>
                <span className="text-muted-foreground font-mono">{calls} edges</span>
                <span className={`font-mono ${cap > 0 && calls > cap ? 'text-amber-500' : 'text-muted-foreground'}`}>
                  cap {cap > 0 ? cap : 'off'}{rtt ? ` @ ${Math.round(rtt)}ms` : ''}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {rows.map(r => (
                  <button key={r.id} onClick={() => toggle(chain, r.id)}
                    className={`px-2 py-1 rounded-md text-[11px] border whitespace-nowrap ${r.enabled ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted text-muted-foreground border-border'}`}
                    title={`${r.name}: ${r.edges} edges per cycle`}>
                    {r.name} <span className="font-mono opacity-70">{r.edges}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-muted-foreground">
        The engine measures each chain's real sweep time and lowers the cap so a cycle still finishes inside the scan interval; the mean-reversion prior then spends that budget on the routes whose spread actually snaps back.
      </p>
    </section>
  );
}