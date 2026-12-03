import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Save, RotateCcw } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { CHAINS, FLASH_LOAN_PROVIDERS } from '@/lib/chainConfig';
import DexLoadPanel from './DexLoadPanel';
import CeilingProfilePanel from './CeilingProfilePanel';
import { EXECUTION_MODES, EXECUTION_MODE_LABELS, EXECUTION_MODE_HELP, chainMode } from '@/lib/chainExecution';
import { CONFIG_LIMITS } from '@/lib/configLimits';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import useSettingsDraft from '@/hooks/useSettingsDraft';
import { isWalletAddress } from '@/lib/cdpPolicy';

function NumberSetting({ label, value, onChange, limits, suffix }) {
  const lim = CONFIG_LIMITS[limits];
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => {
    const n = Number(v);
    const clamped = Math.min(lim.max, Math.max(lim.min, isNaN(n) ? lim.min : n));
    setV(clamped);
    onChange(clamped);
  };
  return (
    <div className="space-y-1">
      <Label className="text-xs flex items-center justify-between">{label} <span className="text-[10px] text-muted-foreground font-normal">{lim.range}</span></Label>
      <Input type="number" min={lim.min} max={lim.max} step={lim.step} value={v}
        onChange={e => { setV(e.target.value); const n = Number(e.target.value); if (!isNaN(n)) onChange(n); }}
        onBlur={commit} className="h-8 text-xs" />
    </div>
  );
}

export default function EngineSettings({ config, onSave, onReset, isSaving }) {
  const { local, setLocal, clearDraft, error: draftError } = useSettingsDraft(config, 'engine');
  const [walletError, setWalletError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (k, v) => setLocal(prev => ({ ...prev, [k]: v }));
  const dynamic = local.dynamic_params !== false;
  const handleReset = async () => {
    setConfirmReset(false);
    const ok = onReset ? await onReset() : false;
    if (ok) clearDraft();
  };

  const toggleChain = (c) => set('chains_enabled', (local.chains_enabled || []).includes(c)
    ? local.chains_enabled.filter(x => x !== c) : [...(local.chains_enabled || []), c]);

  // Diff against the base config so only changed fields are sent — the patch-merge
  // save preserves other screens' fields (signer_keystore, cdp_paymaster_url, etc.).
  const handleSave = async () => {
    if (local.profit_destination_wallet && !isWalletAddress(local.profit_destination_wallet.trim())) {
      setWalletError('Enter a nonzero Ethereum wallet address: 0x followed by 40 hexadecimal characters.');
      return;
    }
    setWalletError('');
    const patch = {};
    for (const k of Object.keys(local)) {
      if (JSON.stringify(local[k]) !== JSON.stringify(config[k])) patch[k] = local[k];
    }
    const saved = await onSave ? await onSave(patch) : true;
      if (saved !== false) { setLocal((prev) => ({ ...prev, ...patch })); clearDraft(); }
  };

  return (
    <div className="space-y-4">
      <section className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">Chains & RPC</h3>
        <div className="flex flex-wrap gap-2">
          {Object.keys(CHAINS).map(c => (
            <button key={c} onClick={() => toggleChain(c)}
              className={`px-2.5 py-1 rounded-md text-xs border whitespace-nowrap ${(local.chains_enabled || []).includes(c) ? CHAIN_COLORS[c] + ' border-current/20' : 'bg-muted text-muted-foreground border-border'}`}>
              {CHAINS[c].name}
            </button>
          ))}
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          {(local.chains_enabled || []).map(c => (
            <div key={c} className="space-y-1">
              <Label className="text-xs">{CHAINS[c].name} RPC URL</Label>
              <Input value={local.rpc_urls?.[c] || ''} onChange={e => set('rpc_urls', { ...(local.rpc_urls || {}), [c]: e.target.value })}
                placeholder={CHAINS[c].rpcDefault} className="h-8 text-xs font-mono" />
            </div>
          ))}
        </div>

        {/* Every chain is configurable — none is hard-locked to scan-only. */}
        <div className="space-y-2 pt-2 border-t">
          <Label className="text-xs">Execution mode per chain</Label>
          <div className="grid sm:grid-cols-2 gap-2">
            {(local.chains_enabled || []).map(c => {
              const mode = chainMode(local, c);
              return (
                <div key={c} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] border ${CHAIN_COLORS[c] || ''}`}>{CHAINS[c].name}</span>
                    <Select value={mode} onValueChange={v => set('chain_execution_modes', { ...(local.chain_execution_modes || {}), [c]: v })}>
                      <SelectTrigger className="h-7 text-[11px] flex-1"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {EXECUTION_MODES.map(m => <SelectItem key={m} value={m} className="text-xs">{EXECUTION_MODE_LABELS[m]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-snug">{EXECUTION_MODE_HELP[mode]}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <CeilingProfilePanel local={local} set={set} />

      <section className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">Execution & risk</h3>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <NumberSetting label="Scan interval (ms)" value={local.scan_interval_ms} onChange={v => set('scan_interval_ms', v)} limits="scan_interval_ms" />
          <NumberSetting label="Confirmation polls" value={local.persistence_polls} onChange={v => set('persistence_polls', v)} limits="persistence_polls" />
          <NumberSetting label="Confirmation window (ms)" value={local.persistence_window_ms} onChange={v => set('persistence_window_ms', v)} limits="persistence_window_ms" />
          <NumberSetting label="Spread retention (bps)" value={local.persistence_retention_bps} onChange={v => set('persistence_retention_bps', v)} limits="persistence_retention_bps" />
          <div className="space-y-1">
            <Label className="text-xs">Flash-loan provider</Label>
            <Select value={local.flash_loan_provider} onValueChange={v => set('flash_loan_provider', v)}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FLASH_LOAN_PROVIDERS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1">
          <Label className="text-xs flex items-center justify-between">Max trade size (USD) <span className="text-[10px] text-muted-foreground font-normal">{CONFIG_LIMITS.max_trade_size_usd.range}</span></Label>
          <Input type="number" min={0} step={100} value={local.max_trade_size_usd ?? 0}
            onChange={e => { const n = Number(e.target.value); set('max_trade_size_usd', e.target.value === '' || !Number.isFinite(n) || n < 0 ? 0 : n); }}
            className="h-8 text-xs" />
          <p className="text-[10px] text-muted-foreground leading-snug">{CONFIG_LIMITS.max_trade_size_usd.impact}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <div className="flex items-center gap-2"><Switch checked={local.auto_execute} onCheckedChange={v => set('auto_execute', v)} /> <Label className="text-xs">Auto-execute best opportunity</Label></div>
          <div className="flex items-center gap-2"><Switch checked={local.dry_run_mode} onCheckedChange={v => set('dry_run_mode', v)} /> <Label className="text-xs">Dry-run mode (simulate, don't send)</Label></div>
          <div className="flex items-center gap-2"><Switch checked={local.bulk_execution === true} onCheckedChange={v => set('bulk_execution', v)} /> <Label className="text-xs">Bulk execution (batch validated routes)</Label></div>
        </div>
        {local.bulk_execution === true && (
          <div className="space-y-1 pt-1">
            <NumberSetting label="Routes per batch" value={local.bulk_batch_size ?? 3} onChange={v => set('bulk_batch_size', v)} limits="bulk_batch_size" />
            <p className="text-[10px] text-muted-foreground leading-snug">
              Validated routes on one chain are sent together as a single sponsored UserOperation, so the bundler
              estimates and prices the whole batch at once. The batch is atomic: if one route reverts, none of the
              routes in that batch execute.
            </p>
          </div>
        )}
        <div className="pt-2 border-t space-y-1">
          <div className="flex items-center gap-2"><Switch checked={dynamic} onCheckedChange={v => set('dynamic_params', v)} /> <Label className="text-xs">Move dynamically below the trade ceilings</Label></div>
          <p className="text-[10px] text-muted-foreground leading-snug">
            {dynamic
              ? 'On: each trade is priced from the edge, hop count, live fees and measured latency, always at or below the ceilings you picked above.'
              : 'Off: the ceiling values are used unchanged on every trade.'}
          </p>
        </div>
      </section>

      <section className="p-4 rounded-lg border bg-card space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Scan & sizing</h3>
          <p className="text-[10px] text-muted-foreground leading-snug">Every budget the scanner uses: the smallest notional it will size, the size of the discovery quote, and how much work one cycle spends per chain. Each is clamped to the range the engine can survive, so your value is used right up to that limit.</p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <NumberSetting label="Minimum trade size (USD)" value={local.min_trade_size_usd} onChange={v => set('min_trade_size_usd', v)} limits="min_trade_size_usd" />
          <NumberSetting label="Discovery quote size (USD)" value={local.probe_size_usd} onChange={v => set('probe_size_usd', v)} limits="probe_size_usd" />
          <NumberSetting label="Size grid points" value={local.size_grid_points} onChange={v => set('size_grid_points', v)} limits="size_grid_points" />
          <NumberSetting label="Loops verified per chain" value={local.verify_limit} onChange={v => set('verify_limit', v)} limits="verify_limit" />
          <NumberSetting label="Routes sized per chain" value={local.max_plans_per_chain} onChange={v => set('max_plans_per_chain', v)} limits="max_plans_per_chain" />
          <NumberSetting label="Price cache (ms)" value={local.price_cache_ms} onChange={v => set('price_cache_ms', v)} limits="price_cache_ms" />
          <NumberSetting label="Skip dead pools (ms)" value={local.dead_pool_ttl_ms} onChange={v => set('dead_pool_ttl_ms', v)} limits="dead_pool_ttl_ms" />
        </div>
      </section>

      <DexLoadPanel local={local} set={set} />

      <section className="p-4 rounded-lg border bg-card space-y-2">
        <h3 className="text-sm font-semibold">Profit destination</h3>
        <Label className="text-xs">Wallet address that receives net profit (required for live execution)</Label>
        <Input value={local.profit_destination_wallet || ''} onChange={e => { set('profit_destination_wallet', e.target.value); setWalletError(''); }} placeholder="0x…" className="h-8 text-xs font-mono" aria-invalid={!!walletError} />
        {walletError && <p role="alert" className="text-xs text-destructive">{walletError}</p>}
        <p className="text-xs text-muted-foreground">Inputs are kept as a browser draft immediately. Save settings syncs them to your account. Existing executor destinations update through CDP before the next trade, if its policy permits setProfitReceiver.</p>
        {draftError && <p role="alert" className="text-xs text-destructive">{draftError}</p>}
      </section>

      <div className="flex flex-wrap gap-2">
        <Button onClick={handleSave} disabled={isSaving}><Save className="w-3.5 h-3.5" /> {isSaving ? 'Saving…' : 'Save settings'}</Button>
        <Button variant="outline" onClick={() => setConfirmReset(true)} disabled={isSaving}><RotateCcw className="w-3.5 h-3.5" /> Reset to defaults</Button>
      </div>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset engine settings?</AlertDialogTitle>
            <AlertDialogDescription>
              The engine profile goes back to Balanced, with hops, slippage, gas multiplier, max gas, scan cadence, confirmation, DEX selection, scan budget and execution flags at their defaults, in this browser and in your account. Your wallet, RPC endpoints, CDP credentials and deployed executors are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleReset}>Reset</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}