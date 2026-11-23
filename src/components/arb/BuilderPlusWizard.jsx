import React from 'react';
import { Rocket, Server, Clock, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export default function BuilderPlusWizard() {
  return (
    <div className="p-4 rounded-lg border bg-card space-y-3">
      <h3 className="text-sm font-semibold flex items-center gap-2">
        <Rocket className="w-4 h-4" /> Server-Side Execution (Builder+)
      </h3>
      <p className="text-xs text-muted-foreground">
        Browser-based scanning is latency-limited (~2s cycles). Upgrading to Builder+ unlocks backend functions and scheduled tasks that run server-side — 10× faster cycles, 24/7 auto-scanning, and CEX API connectors for real CEX-DEX execution.
      </p>
      <div className="grid sm:grid-cols-3 gap-2">
        <div className="p-2 rounded-md border">
          <Server className="w-4 h-4 mb-1" />
          <div className="text-xs font-semibold">Server-Side Scanner</div>
          <div className="text-[10px] text-muted-foreground">10× lower latency, co-located RPC, no browser needed</div>
        </div>
        <div className="p-2 rounded-md border">
          <Clock className="w-4 h-4 mb-1" />
          <div className="text-xs font-semibold">Scheduled Auto-Scan</div>
          <div className="text-[10px] text-muted-foreground">24/7 scanning without keeping the browser open</div>
        </div>
        <div className="p-2 rounded-md border">
          <Zap className="w-4 h-4 mb-1" />
          <div className="text-xs font-semibold">CEX API Connectors</div>
          <div className="text-[10px] text-muted-foreground">Binance, OKX connectors for real CEX-DEX execution</div>
        </div>
      </div>
      <a href="https://app.base44.com/settings/billing" target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline">Upgrade in Plan & billing →</a>
    </div>
  );
}