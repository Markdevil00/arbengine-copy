import React from 'react';
import { Crosshair } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';

// Tightest live loops by marginal round-trip spread — shows how close each chain is to break-even.
export default function NearMissPanel({ misses }) {
  if (!misses?.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold flex items-center gap-2"><Crosshair className="w-4 h-4" /> Tightest loops</h3>
      <p className="text-[11px] text-muted-foreground">
        Marginal round-trip spread after pool fees, from live quotes. A loop only profits once it clears the flash-fee break-even — below that no trade size can make money, so these are tracked but not simulated.
      </p>
      <div className="space-y-1">
        {misses.map((m, i) => {
          const above = m.gapBps <= 0;
          return (
            <div key={i} className="flex items-center gap-2 p-2 rounded-md border bg-card flex-wrap">
              <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[m.chain] || ''}`}>{m.chain}</Badge>
              <span className="font-mono text-[11px]">{m.tokenPath.join('→')}</span>
              <span className="text-[10px] text-muted-foreground truncate max-w-full">{m.dexPath}</span>
              <div className="flex-1" />
              <span className={`font-mono text-xs ${above ? 'text-emerald-500' : 'text-amber-500'}`}>{m.spreadBps >= 0 ? '+' : ''}{m.spreadBps.toFixed(2)} bps</span>
              <span className="text-[10px] text-muted-foreground">{above ? 'above break-even' : `${m.gapBps.toFixed(2)} bps short`}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}