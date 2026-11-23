import React, { useState, useEffect } from 'react';
import { Layers, Zap, Loader2, PlayCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { executesOnChain, executionBlockers, chainMode, EXECUTION_MODE_LABELS } from '@/lib/chainExecution';

const STORE_KEY = 'arb_micro_accumulator_v1';

function load() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; } }
function save(st) { try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); } catch {} }

// Accumulates sub-threshold net profit per chain across scan cycles. When the cumulative
// total crosses the min-profit threshold, it surfaces as a "batchable" opportunity —
// giving micro-fragment trades ($0.003) the traction to become actionable.
export function accumulateMicro(candidates, minProfitUsd) {
  if (!candidates?.length) return;
  const st = load();
  for (const c of candidates) {
    if (c.netUsd > 0 && c.netUsd < minProfitUsd) {
      const k = c.chain;
      if (!st[k]) st[k] = { cumulative: 0, count: 0, routes: {} };
      st[k].cumulative += c.netUsd;
      st[k].count += 1;
      const rk = c.tokenPath?.join('→') || c.id;
      st[k].routes[rk] = (st[k].routes[rk] || 0) + c.netUsd;
    }
  }
  save(st);
  return st;
}

export function getMicroState() { return load(); }

export function resetMicro() { save({}); }

// Returns chains whose cumulative sub-threshold profit has crossed the min threshold —
// the signal that this chain is worth executing on even if the current candidate is small.
export function getBatchReadyChains(minProfitUsd) {
  const st = load();
  const ready = [];
  for (const [chain, v] of Object.entries(st)) {
    if (v.cumulative >= minProfitUsd) ready.push(chain);
  }
  return ready;
}

// Consume (reset) the accumulator for a chain after execution is attempted, so it
// doesn't accumulate the same simulated profits forever.
export function consumeMicro(chain) {
  const st = load();
  if (st[chain]) { delete st[chain]; save(st); }
}

export default function MicroProfitAccumulator({ candidates, minProfitUsd, config, onExecuteBatch }) {
  const [state, setState] = useState(() => getMicroState());
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (candidates?.length) {
      const next = accumulateMicro(candidates, minProfitUsd || 0.1);
      setState(next || getMicroState());
    }
  }, [candidates, minProfitUsd]);

  // Accumulation survives reloads: this reads the same store the engine writes.
  useEffect(() => {
    if (!busy) setState(getMicroState());
  }, [busy]);

  const run = async (chain) => {
    setBusy(chain);
    setFeedback(null);
    try {
      const res = await onExecuteBatch(chain);
      setFeedback({
        chain,
        ok: !!res?.success,
        message: res?.success
          ? `Settled on ${chain}: +$${Number(res.netUsd || 0).toFixed(4)} — batch cleared.`
          : `Not settled on ${chain}: ${res?.error || 'the trade reverted'} — accumulation kept.`,
      });
    } catch (err) {
      setFeedback({ chain, ok: false, message: `${chain}: ${err.message}` });
    } finally {
      setBusy('');
      setState(getMicroState());
    }
  };

  const chains = Object.entries(state).sort(([, a], [, b]) => b.cumulative - a.cumulative);
  if (!chains.length) return null;
  const threshold = minProfitUsd || 0.1;

  return (
    <div className="p-4 rounded-lg border bg-card space-y-3">
      <div className="flex items-center gap-2">
        <Layers className="w-4 h-4" />
        <h3 className="text-sm font-semibold">Micro-fragment accumulator</h3>
        <Badge variant="outline" className="text-[10px] ml-auto">{chains.reduce((s, [, v]) => s + v.count, 0)} fragments</Badge>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Sub-threshold profits accumulate per chain. Once a chain crosses your ${threshold.toFixed(2)} minimum you can execute the batch — it re-quotes on the current block, submits through that chain's execution mode, and only clears once the settlement confirms.
      </p>
      <div className="space-y-2">
        {chains.map(([chain, v]) => {
          const ready = v.cumulative >= threshold;
          const pct = Math.min(100, (v.cumulative / threshold) * 100);
          const executable = config ? executesOnChain(config, chain) : false;
          const blocker = config && executable ? executionBlockers(config, chain)[0] : '';
          const working = busy === chain;
          return (
            <div key={chain} className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[chain] || ''}`}>{chain}</Badge>
                <span className="text-xs font-mono">${v.cumulative.toFixed(4)}</span>
                <span className="text-[10px] text-muted-foreground">from {v.count} fragments</span>
                <div className="flex-1" />
                {!ready && <span className="text-[10px] text-muted-foreground">{pct.toFixed(0)}% to threshold</span>}
                {ready && !config && <Badge variant="default" className="text-[10px] gap-1 bg-emerald-500"><Zap className="w-3 h-3" /> batch-ready</Badge>}
                {ready && config && executable && !blocker && (
                  <Button size="sm" className="h-6 text-[10px] gap-1" disabled={!!busy || !onExecuteBatch} onClick={() => run(chain)}>
                    {working ? <Loader2 className="w-3 h-3 animate-spin" /> : <PlayCircle className="w-3 h-3" />}
                    {working ? 'Executing…' : 'Execute batch'}
                  </Button>
                )}
                {ready && config && !executable && <Badge variant="outline" className="text-[10px] text-muted-foreground">scan only</Badge>}
                {ready && config && executable && blocker && <span className="text-[10px] text-amber-600 max-w-[220px] text-right">{blocker}</span>}
              </div>
              {(config && executable) && (
                <p className="text-[10px] text-muted-foreground">{EXECUTION_MODE_LABELS[chainMode(config, chain)]}{blocker ? '' : ' · ready to submit'}</p>
              )}
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${ready ? 'bg-emerald-500' : 'bg-cyan-500'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {feedback && (
        <p className={`text-[11px] ${feedback.ok ? 'text-emerald-600' : 'text-amber-600'}`}>{feedback.message}</p>
      )}
    </div>
  );
}