import React from 'react';
import { Badge } from '@/components/ui/badge';
import { Activity, Zap, Gauge } from 'lucide-react';
import { CHAIN_COLORS, CHAIN_DOT } from '@/lib/chainStyles';

export default function EngineStatus({ running, scanning, cycle, results }) {
  const chains = Object.values(results || {});
  const connected = chains.filter(c => c.connected).length;
  const totalCands = chains.reduce((s, c) => s + (c.candidates?.length || 0), 0);
  const totalExec = chains.reduce((s, c) => s + (c.candidates?.filter(x => x.status === 'executable').length || 0), 0);
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div className="p-3 rounded-lg border bg-card">
        <div className="flex items-center gap-2 text-muted-foreground"><Activity className="w-3.5 h-3.5" /><span className="text-[11px]">Engine</span></div>
        <div className="flex items-center gap-2 mt-1">
          <span className={`w-2 h-2 rounded-full ${running ? 'bg-emerald-500 animate-pulse' : 'bg-muted-foreground'}`} />
          <span className="text-sm font-semibold">{running ? 'Scanning' : 'Idle'}</span>
          {scanning && <Badge variant="outline" className="text-[10px]">cycle #{cycle}</Badge>}
        </div>
      </div>
      <div className="p-3 rounded-lg border bg-card">
        <div className="flex items-center gap-2 text-muted-foreground"><Zap className="w-3.5 h-3.5" /><span className="text-[11px]">Chains</span></div>
        <div className="text-sm font-semibold mt-1">{connected}/{chains.length} connected</div>
        <div className="flex flex-wrap gap-1 mt-1">
          {chains.map(c => <span key={c.chain} className={`w-2 h-2 rounded-full ${c.connected ? CHAIN_DOT[c.chain] : 'bg-muted-foreground/30'}`} />)}
        </div>
      </div>
      <div className="p-3 rounded-lg border bg-card">
        <div className="flex items-center gap-2 text-muted-foreground"><Activity className="w-3.5 h-3.5" /><span className="text-[11px]">Candidates</span></div>
        <div className="text-sm font-semibold mt-1">{totalCands}</div>
        <div className="text-[10px] text-muted-foreground">this cycle</div>
      </div>
      <div className="p-3 rounded-lg border bg-card">
        <div className="flex items-center gap-2 text-muted-foreground"><Gauge className="w-3.5 h-3.5" /><span className="text-[11px]">Executable</span></div>
        <div className="text-sm font-semibold mt-1 text-emerald-600">{totalExec}</div>
        <div className="text-[10px] text-muted-foreground">confirmed executable</div>
      </div>
    </div>
  );
}