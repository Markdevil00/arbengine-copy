import React, { useState, useCallback } from 'react';
import { useConfig } from '@/hooks/useConfig';
import { useToast } from '@/components/ui/use-toast';
import { FlaskConical, Shield } from 'lucide-react';
import BacktestRouteBuilder from '@/components/arb/BacktestRouteBuilder';
import BacktestResults from '@/components/arb/BacktestResults';
import SecurityScanPanel from '@/components/arb/SecurityScanPanel';
import { runBacktest } from '@/lib/backtest';
import { audit } from '@/lib/auditLog';

export default function BacktestPage() {
  const { config, loading } = useConfig();
  const { toast } = useToast();
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [routeCtx, setRouteCtx] = useState(null);

  const handleRun = useCallback(async ({ chain, hops, tradeSizeUsd, hoursBack, sampleCount }) => {
    if (!config?.rpc_urls?.[chain]) {
      toast({ title: 'No RPC URL', description: `Add an RPC URL for ${chain} in Settings`, variant: 'destructive', duration: 4000 });
      return;
    }
    setRunning(true);
    setResult(null);
    setProgress({ done: 0, total: sampleCount });
    setRouteCtx({ chain, hops });
    try {
      const { buildRouteFromSelection } = await import('@/lib/backtest');
      const route = buildRouteFromSelection(chain, hops, config);
      if (!route) throw new Error('Could not build route — check that all tokens and DEXs are enabled');
      const res = await runBacktest({
        chain, route, tradeSizeUsd, hoursBack, sampleCount, config,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setResult(res);
      audit('dry_run', {
        message: `Backtest completed: ${chain} ${route.map(e => e.tokenIn.symbol).join('→')}→${route[route.length - 1].tokenOut.symbol}, ${res.summary.profitableCount}/${res.summary.validSamples} profitable`,
        chain, result: 'success',
        details: JSON.stringify({ tradeSizeUsd, hoursBack, hitRate: res.summary.hitRate, detectionRate: res.summary.detectionRate }),
      });
      toast({ title: 'Backtest complete', description: `${res.summary.profitableCount} profitable windows found`, duration: 4000 });
    } catch (err) {
      toast({ title: 'Backtest failed', description: err.message, variant: 'destructive', duration: 5000 });
      audit('dry_run', { message: `Backtest failed: ${err.message}`, chain: routeCtx?.chain, result: 'failure' });
    }
    setRunning(false);
    setProgress(null);
  }, [config, toast, routeCtx]);

  if (loading) {
    return <div className="flex items-center justify-center h-screen"><div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <FlaskConical className="w-5 h-5 text-primary" />
        <div>
          <h1 className="text-lg font-bold">Route Backtester</h1>
          <p className="text-[11px] text-muted-foreground">Replay a specific 4-hop route against historical on-chain state</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="p-4 rounded-lg bg-card border">
            <h2 className="text-sm font-semibold mb-3">Route configuration</h2>
            <BacktestRouteBuilder config={config} onRun={handleRun} running={running} />
          </div>
          {routeCtx && (
            <SecurityScanPanel chain={routeCtx.chain} hops={routeCtx.hops} config={config} />
          )}
        </div>

        <div>
          <BacktestResults result={result} running={running} progress={progress} />
        </div>
      </div>
    </div>
  );
}