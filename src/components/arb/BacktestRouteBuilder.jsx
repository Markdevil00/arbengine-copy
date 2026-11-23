import React, { useState, useMemo, useEffect } from 'react';
import { CHAINS } from '@/lib/chainConfig';
import { dexesForChain } from '@/lib/dexCatalog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ArrowRight, Plus, Trash2, FlaskConical } from 'lucide-react';

export default function BacktestRouteBuilder({ config, onRun, running }) {
  const [chain, setChain] = useState(config?.chains_enabled?.[0] || 'base');
  const [hops, setHops] = useState([
    { tokenIn: 'WETH', tokenOut: 'USDC', dexId: '', fee: 3000, stable: false },
    { tokenIn: 'USDC', tokenOut: 'USDbC', dexId: '', fee: 0, stable: false },
    { tokenIn: 'USDbC', tokenOut: 'DAI', dexId: '', fee: 0, stable: false },
    { tokenIn: 'DAI', tokenOut: 'WETH', dexId: '', fee: 3000, stable: false },
  ]);
  const [tradeSizeUsd, setTradeSizeUsd] = useState(1000);
  const [hoursBack, setHoursBack] = useState(24);
  const [sampleCount, setSampleCount] = useState(30);

  const cc = CHAINS[chain];
  const tokenSymbols = useMemo(() => Object.keys(cc?.tokens || {}), [chain]);
  const enabledDexes = useMemo(() => {
    if (!cc) return [];
    const enabled = dexesForChain(config || {}, chain);
    return Object.entries(cc.dexes)
      .filter(([id]) => enabled.includes(id))
      .map(([id, d]) => ({ id, name: d.name, feeTiers: d.feeTiers, kind: d.kind }));
  }, [chain, config]);

  // Auto-select first available DEX for each hop if not set.
  useEffect(() => {
    setHops(prev => prev.map(h => {
      if (h.dexId && enabledDexes.find(d => d.id === h.dexId)) return h;
      const first = enabledDexes[0];
      return { ...h, dexId: first?.id || '', fee: first?.feeTiers?.[0] || 0, stable: first?.kind === 'solidly4' ? false : false };
    }));
  }, [chain, enabledDexes]);

  const updateHop = (i, field, value) => {
    setHops(prev => prev.map((h, j) => {
      if (j !== i) return h;
      const next = { ...h, [field]: value };
      if (field === 'dexId') {
        const dex = enabledDexes.find(d => d.id === value);
        next.fee = dex?.feeTiers?.[0] || 0;
      }
      return next;
    }));
  };

  const addHop = () => {
    if (hops.length >= 4) return;
    const lastToken = hops[hops.length - 1].tokenOut;
    const firstToken = hops[0].tokenIn;
    setHops(prev => [...prev, { tokenIn: lastToken, tokenOut: firstToken, dexId: enabledDexes[0]?.id || '', fee: enabledDexes[0]?.feeTiers?.[0] || 0, stable: false }]);
  };

  const removeHop = (i) => {
    if (hops.length <= 2) return;
    setHops(prev => prev.filter((_, j) => j !== i));
  };

  const handleRun = () => {
    onRun({ chain, hops, tradeSizeUsd, hoursBack, sampleCount });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <Label className="text-xs">Chain</Label>
        <select
          value={chain}
          onChange={e => setChain(e.target.value)}
          className="bg-card border rounded-md px-2 py-1.5 text-sm"
        >
          {(config?.chains_enabled || []).map(c => (
            <option key={c} value={c}>{CHAINS[c]?.name || c}</option>
          ))}
        </select>
        <div className="flex-1" />
        <Badge variant="outline" className="text-[10px]">{hops.length} hops</Badge>
      </div>

      <div className="space-y-2">
        {hops.map((hop, i) => {
          const dex = enabledDexes.find(d => d.id === hop.dexId);
          const showFee = dex?.feeTiers && dex.feeTiers.length > 1;
          const showStable = dex?.kind === 'solidly4';
          return (
            <div key={i} className="flex items-center gap-1.5 flex-wrap p-2 rounded-lg bg-card border">
              <select
                value={hop.tokenIn}
                onChange={e => updateHop(i, 'tokenIn', e.target.value)}
                className="bg-background border rounded px-2 py-1 text-xs font-mono"
              >
                {tokenSymbols.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <ArrowRight className="w-3 h-3 text-muted-foreground" />
              <select
                value={hop.tokenOut}
                onChange={e => updateHop(i, 'tokenOut', e.target.value)}
                className="bg-background border rounded px-2 py-1 text-xs font-mono"
              >
                {tokenSymbols.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={hop.dexId}
                onChange={e => updateHop(i, 'dexId', e.target.value)}
                className="bg-background border rounded px-2 py-1 text-xs"
              >
                {enabledDexes.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              {showFee && (
                <select
                  value={hop.fee}
                  onChange={e => updateHop(i, 'fee', parseInt(e.target.value))}
                  className="bg-background border rounded px-2 py-1 text-xs"
                >
                  {dex.feeTiers.map(f => <option key={f} value={f}>{f / 10000}%</option>)}
                </select>
              )}
              {showStable && (
                <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  <input type="checkbox" checked={hop.stable} onChange={e => updateHop(i, 'stable', e.target.checked)} />
                  stable
                </label>
              )}
              {hops.length > 2 && (
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => removeHop(i)}>
                  <Trash2 className="w-3 h-3" />
                </Button>
              )}
            </div>
          );
        })}
      </div>

      {hops.length < 4 && (
        <Button variant="outline" size="sm" onClick={addHop} className="gap-1.5">
          <Plus className="w-3.5 h-3.5" /> Add hop
        </Button>
      )}

      <div className="grid grid-cols-3 gap-3">
        <div>
          <Label className="text-[10px] text-muted-foreground">Trade size (USD)</Label>
          <Input type="number" value={tradeSizeUsd} onChange={e => setTradeSizeUsd(Number(e.target.value))} className="text-sm" />
        </div>
        <div>
          <Label className="text-[10px] text-muted-foreground">Hours back</Label>
          <Input type="number" value={hoursBack} onChange={e => setHoursBack(Number(e.target.value))} className="text-sm" />
        </div>
        <div>
          <Label className="text-[10px] text-muted-foreground">Samples</Label>
          <Input type="number" value={sampleCount} onChange={e => setSampleCount(Number(e.target.value))} className="text-sm" />
        </div>
      </div>

      <Button onClick={handleRun} disabled={running} className="w-full gap-2">
        <FlaskConical className="w-4 h-4" />
        {running ? 'Backtesting…' : 'Run backtest'}
      </Button>
    </div>
  );
}