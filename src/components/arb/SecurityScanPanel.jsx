import React, { useState, useEffect } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Shield, ShieldCheck, ShieldAlert, ShieldX, RefreshCw } from 'lucide-react';
import { scanRouteSecurity } from '@/lib/routeSecurity';
import { buildRouteFromSelection } from '@/lib/backtest';

const SEVERITY_STYLE = {
  critical: { icon: ShieldX, color: 'text-rose-500', bg: 'bg-rose-500/10', border: 'border-rose-500/30' },
  high: { icon: ShieldAlert, color: 'text-amber-500', bg: 'bg-amber-500/10', border: 'border-amber-500/30' },
  medium: { icon: ShieldAlert, color: 'text-yellow-500', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30' },
  low: { icon: Shield, color: 'text-blue-500', bg: 'bg-blue-500/10', border: 'border-blue-500/30' },
  info: { icon: Shield, color: 'text-muted-foreground', bg: 'bg-muted', border: 'border-border' },
};

export default function SecurityScanPanel({ chain, hops, config }) {
  const [result, setResult] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState(null);

  const runScan = async () => {
    if (!chain || !hops || !config) return;
    setScanning(true);
    setError(null);
    try {
      const route = buildRouteFromSelection(chain, hops, config);
      if (!route) { setError('Could not build route from selection — check token/DEX choices'); setScanning(false); return; }
      const res = await scanRouteSecurity(chain, route, config);
      setResult(res);
    } catch (err) {
      setError(err.message);
    }
    setScanning(false);
  };

  // Auto-run when route changes.
  useEffect(() => {
    if (chain && hops && config?.rpc_urls?.[chain]) {
      const t = setTimeout(runScan, 300);
      return () => clearTimeout(t);
    }
  }, [chain, JSON.stringify(hops), config?.rpc_urls?.[chain]]);

  if (scanning) {
    return (
      <div className="flex items-center gap-2 p-4 rounded-lg bg-card border">
        <RefreshCw className="w-4 h-4 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Scanning route security…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-lg bg-card border">
        <div className="flex items-center gap-2 mb-2">
          <ShieldAlert className="w-4 h-4 text-amber-500" />
          <span className="text-sm font-semibold">Security scan</span>
        </div>
        <p className="text-xs text-muted-foreground">{error}</p>
        <Button variant="outline" size="sm" onClick={runScan} className="mt-2 gap-1.5">
          <RefreshCw className="w-3 h-3" /> Retry
        </Button>
      </div>
    );
  }

  if (!result) return null;

  const { passed, checks, criticalCount, highCount, mediumCount, lowCount } = result;
  const headerIcon = passed ? ShieldCheck : criticalCount > 0 ? ShieldX : ShieldAlert;
  const HeaderIcon = headerIcon;
  const headerColor = passed ? 'text-emerald-500' : criticalCount > 0 ? 'text-rose-500' : 'text-amber-500';

  return (
    <div className="p-4 rounded-lg bg-card border space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <HeaderIcon className={`w-4 h-4 ${headerColor}`} />
          <span className="text-sm font-semibold">Security scan</span>
        </div>
        <div className="flex items-center gap-1.5">
          {criticalCount > 0 && <Badge variant="destructive" className="text-[10px]">{criticalCount} critical</Badge>}
          {highCount > 0 && <Badge className="text-[10px] bg-amber-500/80">{highCount} high</Badge>}
          {mediumCount > 0 && <Badge variant="outline" className="text-[10px] text-yellow-500">{mediumCount} medium</Badge>}
          {lowCount > 0 && <Badge variant="outline" className="text-[10px] text-blue-500">{lowCount} low</Badge>}
          {passed && <Badge className="text-[10px] bg-emerald-500/80">All clear</Badge>}
        </div>
      </div>

      {checks.length === 0 ? (
        <p className="text-xs text-muted-foreground">No issues found across {result.tokensScanned} tokens and {result.dexesScanned} DEXes.</p>
      ) : (
        <div className="space-y-1.5">
          {checks.map((f, i) => {
            const style = SEVERITY_STYLE[f.severity] || SEVERITY_STYLE.info;
            const Icon = style.icon;
            return (
              <div key={i} className={`flex items-start gap-2 p-2 rounded-md ${style.bg} border ${style.border}`}>
                <Icon className={`w-3.5 h-3.5 ${style.color} flex-shrink-0 mt-0.5`} />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium">{f.check.replace(/_/g, ' ')}</div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">{f.message}</div>
                </div>
                <Badge variant="outline" className={`text-[9px] ${style.color} capitalize`}>{f.severity}</Badge>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}