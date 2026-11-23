import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Save, RotateCcw } from 'lucide-react';
import { CHAINS, DEFAULT_DEXES, FLASH_LOAN_PROVIDERS, DEFAULT_CONFIG } from '@/lib/chainConfig';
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

export default function EngineSettings({ config, onSave, isSaving }) {
  const { local, setLocal, clearDraft, error: draftError } = useSettingsDraft(config, 'engine');
  const [walletError, setWalletError] = useState('');
  const set = (k, v) => setLocal(prev => ({ ...prev, [k]: v }));

  const toggleChain = (c) => set('chains_enabled', (local.chains_enabled || []).includes(c)
    ? local.chains_enabled.filter(x => x !== c) : [...(local.chains_enabled || []), c]);
  const toggleDex = (d) => set('dexes_enabled', (local.dexes_enabled || []).includes(d)
    ? local.dexes_enabled.filter(x => x !== d) : [...(local.dexes_enabled || []), d]);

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
    if (await onSave(patch)) clearDraft();
  };

  const resetTunables = () => setLocal(prev => ({
    ...prev,
    max_hops: DEFAULT_CONFIG.max_hops, slippage_tolerance_bps: DEFAULT_CONFIG.slippage_tolerance_bps,
    scan_interval_ms: DEFAULT_CONFIG.scan_interval_ms,
    gas_multiplier: DEFAULT_CONFIG.gas_multiplier,
    persistence_polls: DEFAULT_CONFIG.persistence_polls,
    persistence_window_ms: DEFAULT_CONFIG.persistence_window_ms,
    persistence_retention_bps: DEFAULT_CONFIG.persistence_retention_bps,
    max_trade_size_usd: DEFAULT_CONFIG.max_trade_size_usd,
    flash_loan_provider: DEFAULT_CONFIG.flash_loan_provider, auto_execute: DEFAULT_CONFIG.auto_execute,
    dry_run_mode: DEFAULT_CONFIG.dry_run_mode, dexes_enabled: DEFAULT_CONFIG.dexes_enabled,
    profit_destination_wallet: prev.profit_destination_wallet,
  }));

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

      <section className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">Execution & risk</h3>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <NumberSetting label="Max hops" value={local.max_hops} onChange={v => set('max_hops', v)} limits="max_hops" />
          <NumberSetting label="Slippage (bps)" value={local.slippage_tolerance_bps} onChange={v => set('slippage_tolerance_bps', v)} limits="slippage_tolerance_bps" />
          <NumberSetting label="Gas multiplier" value={local.gas_multiplier} onChange={v => set('gas_multiplier', v)} limits="gas_multiplier" />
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
        </div>
      </section>

      <section className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">DEXes</h3>
        <div className="flex flex-wrap gap-2">
          {DEFAULT_DEXES.map(d => (
            <button key={d} onClick={() => toggleDex(d)}
              className={`px-2.5 py-1 rounded-md text-xs border whitespace-nowrap ${(local.dexes_enabled || []).includes(d) ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted text-muted-foreground border-border'}`}>
              {d}
            </button>
          ))}
        </div>
      </section>

      <section className="p-4 rounded-lg border bg-card space-y-2">
        <h3 className="text-sm font-semibold">Profit destination</h3>
        <Label className="text-xs">Wallet address that receives net profit (required for live execution)</Label>
        <Input value={local.profit_destination_wallet || ''} onChange={e => { set('profit_destination_wallet', e.target.value); setWalletError(''); }} placeholder="0x…" className="h-8 text-xs font-mono" aria-invalid={!!walletError} />
        {walletError && <p role="alert" className="text-xs text-destructive">{walletError}</p>}
        <p className="text-xs text-muted-foreground">Inputs are kept as a browser draft immediately. Save settings syncs them to your account. Existing executor destinations update through CDP before the next trade, if its policy permits setProfitReceiver.</p>
        {draftError && <p role="alert" className="text-xs text-destructive">{draftError}</p>}
      </section>

      <div className="flex gap-2">
        <Button onClick={handleSave} disabled={isSaving}><Save className="w-3.5 h-3.5" /> {isSaving ? 'Saving…' : 'Save settings'}</Button>
        <Button variant="outline" onClick={resetTunables}><RotateCcw className="w-3.5 h-3.5" /> Reset to defaults</Button>
      </div>
    </div>
  );
}