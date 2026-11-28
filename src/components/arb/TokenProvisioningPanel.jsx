import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Plus, Trash2, Loader2, CheckCircle2, ShieldAlert, Zap } from 'lucide-react';
import { CHAINS, getExplorerAddressUrl } from '@/lib/chainConfig';

const short = (a) => a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';

export default function TokenProvisioningPanel({ chain, config, onProvision, onRemove, verifying }) {
  const [address, setAddress] = useState('');
  const cc = CHAINS[chain];
  const customTokens = (config?.custom_tokens?.[chain] || []).filter(t => t.verified);
  const builtTokens = Object.values(cc?.tokens || {});

  const handleAdd = async () => {
    if (!address.trim()) return;
    const info = await onProvision(chain, address.trim());
    if (info) setAddress('');
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          value={address}
          onChange={e => setAddress(e.target.value)}
          placeholder="0x… token contract address"
          className="font-mono text-xs"
          aria-label="Custom token contract address"
        />
        <Button size="sm" onClick={handleAdd} disabled={verifying === chain || !address.trim()} className="gap-1.5 whitespace-nowrap">
          {verifying === chain ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          {verifying === chain ? 'Verifying…' : 'Provision'}
        </Button>
      </div>

      {customTokens.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Custom tokens on {cc?.name}</div>
          {customTokens.map(t => (
            <div key={t.address.toLowerCase()} className="flex items-center gap-2 p-2 rounded-md bg-background/50 border">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium">{t.symbol}</span>
                  <span className="text-[10px] text-muted-foreground">{t.decimals} decimals</span>
                  <Badge variant="outline" className="text-[9px] text-cyan-600 gap-0.5">
                    <Zap className="w-2.5 h-2.5" /> priority scan
                  </Badge>
                  {t.proxy && (
                    <Badge variant="outline" className="text-[9px] text-amber-500 gap-0.5">
                      <ShieldAlert className="w-2.5 h-2.5" /> proxy
                    </Badge>
                  )}
                </div>
                <a href={getExplorerAddressUrl(chain, t.address)} target="_blank" rel="noreferrer" className="text-[10px] font-mono text-muted-foreground hover:underline">
                  {short(t.address)}
                </a>
              </div>
              <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => onRemove(chain, t.address)} aria-label={`Remove ${t.symbol}`}>
                <Trash2 className="w-3 h-3" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-1">
        {builtTokens.map(t => (
          <Badge key={t.address} variant="outline" className="text-[10px] gap-1">
            <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" />
            {t.symbol}
          </Badge>
        ))}
      </div>
    </div>
  );
}
