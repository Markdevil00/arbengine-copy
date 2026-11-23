import React from 'react';
import { Badge } from '@/components/ui/badge';
import { TrendingUp, TrendingDown, Target, Clock, Zap, AlertTriangle, CheckCircle2 } from 'lucide-react';
import BacktestChart from './BacktestChart';

const StatCard = ({ icon: Icon, label, value, sub, accent }) => (
  <div className="p-3 rounded-lg bg-card border">
    <div className="flex items-center gap-1.5 mb-1">
      <Icon className={`w-3.5 h-3.5 ${accent || 'text-muted-foreground'}`} />
      <span className="text-[10px] text-muted-foreground">{label}</span>
    </div>
    <div className="text-lg font-bold">{value}</div>
    {sub && <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>}
  </div>
);

export default function BacktestResults({ result, running, progress }) {
  if (running) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3">
        <div className="w-8 h-8 border-4 border-muted border-t-primary rounded-full animate-spin" />
        <p className="text-sm text-muted-foreground">
          Simulating route at historical blocks… {progress?.done || 0}/{progress?.total || 0}
        </p>
      </div>
    );
  }

  if (!result) return null;

  const { summary, samples, recommendations } = result;

  return (
    <div className="space-y-4">
      {/* Summary stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard icon={TrendingUp} label="Total net profit" value={`$${summary.totalNetUsd.toFixed(4)}`} accent="text-emerald-500" sub={`${summary.profitableCount} profitable windows`} />
        <StatCard icon={Target} label="Hit rate" value={`${summary.hitRate.toFixed(1)}%`} sub={`${summary.profitableCount}/${summary.validSamples} samples`} />
        <StatCard icon={Zap} label="Exec rate" value={`${summary.execRate.toFixed(1)}%`} accent="text-cyan-500" sub={`${summary.executableCount} above threshold`} />
        <StatCard icon={TrendingDown} label="Max profit" value={`$${summary.maxNetUsd.toFixed(4)}`} accent="text-emerald-500" sub={`avg $${summary.avgNetUsd.toFixed(4)}`} />
      </div>

      {/* Profit chart */}
      <div className="p-4 rounded-lg bg-card border">
        <h3 className="text-sm font-semibold mb-3">Net profit over time (last {Math.round((summary.latestTs ? (Date.now() / 1000 - summary.latestTs) / 3600 : 0) + (samples[0] && samples[samples.length - 1] ? (samples[samples.length - 1].timestamp - samples[0].timestamp) / 3600 : 0)) || 24}h)</h3>
        <BacktestChart samples={samples} threshold={summary.currentThreshold} />
      </div>

      {/* Engine detection accuracy */}
      <div className="p-4 rounded-lg bg-card border space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <Target className="w-4 h-4 text-amber-500" />
          Engine detection accuracy
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <div className="text-[10px] text-muted-foreground">Caught by engine</div>
            <div className="text-lg font-bold text-emerald-500">{summary.caughtByEngine}</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Missed (below threshold)</div>
            <div className="text-lg font-bold text-rose-500">{summary.missedByEngine}</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Detection rate</div>
            <div className="text-lg font-bold">{summary.detectionRate.toFixed(1)}%</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Recommended threshold</div>
            <div className="text-lg font-bold text-amber-500">${summary.bestThreshold.toFixed(2)}</div>
          </div>
        </div>
        {summary.missedByEngine > 0 && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30">
            <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-amber-200">
              Current threshold (${summary.currentThreshold.toFixed(2)}) misses {summary.missedByEngine} profitable windows.
              Lowering to ${summary.bestThreshold.toFixed(2)} would capture more micro-gaps without sacrificing much per-trade profit.
            </p>
          </div>
        )}
      </div>

      {/* Status breakdown */}
      <div className="p-4 rounded-lg bg-card border">
        <h3 className="text-sm font-semibold mb-3">Sample breakdown</h3>
        <div className="flex gap-2 flex-wrap">
          <Badge variant="outline" className="text-[10px] gap-1"><CheckCircle2 className="w-3 h-3 text-emerald-500" />Executable: {summary.executableCount}</Badge>
          <Badge variant="outline" className="text-[10px] gap-1"><TrendingUp className="w-3 h-3 text-cyan-500" />Below threshold: {summary.belowThresholdCount}</Badge>
          <Badge variant="outline" className="text-[10px] gap-1"><TrendingDown className="w-3 h-3 text-amber-500" />Gas-bound: {summary.gasBoundCount}</Badge>
          <Badge variant="outline" className="text-[10px] gap-1">Unprofitable: {summary.unprofitableCount}</Badge>
        </div>
      </div>

      {/* Best hours */}
      {summary.bestHours && summary.bestHours.length > 0 && (
        <div className="p-4 rounded-lg bg-card border">
          <h3 className="text-sm font-semibold mb-3 flex items-center gap-2"><Clock className="w-4 h-4 text-cyan-500" />Most profitable hours (UTC)</h3>
          <div className="space-y-1.5">
            {summary.bestHours.map((h, i) => (
              <div key={i} className="flex items-center gap-3 text-xs">
                <span className="font-mono w-12">{h.hour.toString().padStart(2, '0')}:00–{(h.hour + 1) % 24}</span>
                <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${(h.count / summary.profitableCount) * 100}%` }} />
                </div>
                <span className="font-mono text-muted-foreground">{h.count} hits · ${h.totalNet.toFixed(4)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Token provisioning recommendations */}
      <div className="p-4 rounded-lg bg-card border">
        <h3 className="text-sm font-semibold mb-3">Token provisioning & configuration</h3>
        <div className="space-y-2">
          {recommendations.map((r, i) => (
            <div key={i} className="flex items-start gap-2 p-2 rounded-md bg-background/50">
              <div className="flex-1">
                <div className="text-xs font-medium">{r.label}</div>
                <div className="text-[10px] text-muted-foreground mt-0.5">{r.detail}</div>
              </div>
              <Badge variant="secondary" className="text-[10px] font-mono whitespace-nowrap">{r.value}</Badge>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}