import React from 'react';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, Circle, AlertCircle } from 'lucide-react';

export default function PrerequisitesChecklist({ config, signer, results }) {
  const checks = [
    { label: 'System signer unlocked', ok: !!signer },
    { label: 'RPC URLs configured for all enabled chains', ok: (config?.chains_enabled || []).every(c => config?.rpc_urls?.[c]) },
    { label: 'Base CDP paymaster endpoint configured', ok: !!(config?.cdp_paymaster_urls?.base || config?.cdp_paymaster_url) },
    { label: 'CDP allowlist acknowledged by user', ok: !!config?.cdp_allowlist_confirmations?.base },

    { label: 'Executor deployed on ≥1 chain', ok: Object.values(config?.executor_contracts || {}).some(a => a) },
    { label: 'Profit destination wallet set', ok: !!config?.profit_destination_wallet },
  ];
  const done = checks.filter(c => c.ok).length;
  const all = done === checks.length;
  return (
    <div className="p-4 rounded-lg border bg-card">
      <div className="flex items-center gap-2 mb-3">
        {all ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <AlertCircle className="w-4 h-4 text-amber-500" />}
        <h3 className="text-sm font-semibold">Readiness checklist</h3>
        <Badge variant="outline" className="text-[10px] ml-auto">{done}/{checks.length}</Badge>
      </div>
      <ul className="space-y-1.5">
        {checks.map((c, i) => (
          <li key={i} className="flex items-center gap-2 text-xs">
            {c.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> : <Circle className="w-3.5 h-3.5 text-muted-foreground" />}
            <span className={c.ok ? '' : 'text-muted-foreground'}>{c.label}</span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted-foreground mt-3">
        Scanning uses real on-chain quotes without funding. Live execution needs the signer unlocked, a saved destination wallet, an executor and a paymaster/bundler endpoint per chain, plus allowlist acknowledgement before deploying. A chain stays scan-only only while you leave it that way.
      </p>
    </div>
  );
}