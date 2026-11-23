import React from 'react';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, XCircle, AlertCircle, Loader2, ShieldCheck, ShieldX } from 'lucide-react';

const STATUS_ICON = {
  pass: { icon: CheckCircle2, color: 'text-emerald-500' },
  fail: { icon: XCircle, color: 'text-rose-500' },
  pending: { icon: AlertCircle, color: 'text-amber-500' },
};

export default function SecurityVerificationDashboard({ chainStatus, scanning }) {
  if (scanning && chainStatus.length === 0) {
    return (
      <div className="flex items-center gap-2 p-4">
        <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Verifying security configuration…</span>
      </div>
    );
  }

  if (chainStatus.length === 0) return null;

  const executionStatus = chainStatus.filter(r => !r.scanOnly);
  const allReady = executionStatus.length > 0 && executionStatus.every(r => r.ready);
  const readyCount = executionStatus.filter(r => r.ready).length;
  const HeaderIcon = allReady ? ShieldCheck : ShieldX;
  const headerColor = allReady ? 'text-emerald-500' : 'text-amber-500';

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <HeaderIcon className={`w-5 h-5 ${headerColor}`} />
        <div>
          <h3 className="text-sm font-semibold">Security verification</h3>
          <p className="text-[10px] text-muted-foreground">{readyCount}/{executionStatus.length} execution chains ready · {chainStatus.length - executionStatus.length} scan-only</p>
        </div>
      </div>

      <div className="space-y-2">
        {chainStatus.map((cs) => {
          const passCount = cs.steps.filter(s => s.status === 'pass').length;
          const failCount = cs.steps.filter(s => s.status === 'fail').length;
          const pendingCount = cs.steps.filter(s => s.status === 'pending').length;
          return (
            <div key={cs.chain} className={`p-3 rounded-lg border ${cs.ready ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-card border-border'}`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px] uppercase">{cs.chain}</Badge>
                  {cs.scanOnly ? <Badge variant="outline" className="text-[10px] text-muted-foreground">Scan-only</Badge> : cs.ready ? (
                    <Badge className="text-[10px] bg-emerald-500/80 gap-1"><ShieldCheck className="w-3 h-3" /> Ready</Badge>
                  ) : (
                    <Badge variant="outline" className="text-[10px] text-amber-500 gap-1"><AlertCircle className="w-3 h-3" /> Pending</Badge>
                  )}
                </div>
                <div className="flex gap-1">
                  {passCount > 0 && <span className="text-[9px] text-emerald-500">{passCount}✓</span>}
                  {pendingCount > 0 && <span className="text-[9px] text-amber-500">{pendingCount}⚠</span>}
                  {failCount > 0 && <span className="text-[9px] text-rose-500">{failCount}✗</span>}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-1">
                {cs.steps.map((step) => {
                  const style = STATUS_ICON[step.status] || STATUS_ICON.pending;
                  const Icon = style.icon;
                  return (
                    <div key={step.id} className="flex items-center gap-1.5 text-[11px] py-0.5 min-w-0">
                      <Icon className={`w-3 h-3 ${style.color} flex-shrink-0`} />
                      <span className="text-muted-foreground whitespace-nowrap">{step.label}</span>
                      <span className="flex-1 text-right font-mono text-[10px] text-muted-foreground truncate min-w-0">{step.detail}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}