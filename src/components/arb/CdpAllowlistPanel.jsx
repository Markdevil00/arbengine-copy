import React from 'react';
import { Copy, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CREATE2_PROXY, ENTRY_POINT } from '@/lib/paymaster';
import { selector } from '@/lib/abi';
import useCdpAllowlist from '@/hooks/useCdpAllowlist';

export default function CdpAllowlistPanel({ config, signer, onSave }) {
  const { details, error, busy, saving, confirmed, confirm, endpoint } = useCdpAllowlist(config, signer, onSave);
  const copy = (text) => navigator.clipboard.writeText(text);
  return <section className="rounded-lg border bg-card p-3 space-y-3">
    <h4 className="text-sm font-semibold">User-managed CDP policy allowlist</h4>
    <p className="text-xs text-muted-foreground">In your CDP project, enable Base sponsorship and add the target contracts/functions below. If sender restrictions are enabled, add this smart account too. EntryPoint is infrastructure, not the trade target.</p>
    <a href="https://portal.cdp.coinbase.com/products/bundler-and-paymaster" target="_blank" rel="noreferrer" className="text-xs text-primary underline">Open CDP policy configuration</a>
    {busy && <p className="text-xs flex gap-2 items-center"><Loader2 className="w-3 h-3 animate-spin" /> Computing addresses…</p>}
    {!signer && <p className="text-xs text-muted-foreground">Unlock your signer to display the exact smart account and deployment targets before sending anything.</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {details && <>
      <div className="text-xs space-y-1"><p>Smart account / UserOperation sender</p><div className="flex gap-2 items-center"><code className="break-all flex-1">{details.sender}</code><Button size="icon" variant="ghost" aria-label="Copy smart account" onClick={() => copy(details.sender)}><Copy /></Button></div></div>
      <p className="text-xs text-muted-foreground break-all">EntryPoint v0.6: {ENTRY_POINT}</p>
      <p className="text-xs text-muted-foreground break-all">Account wrapper: executeBatch(address[],bytes[]) — 0x{selector('executeBatch(address[],bytes[])')}. Each destination has one matching bytes payload; no values array.</p>
      {details.targets.map(target => <div key={target} className="rounded border p-2 text-xs space-y-1">
        <p className="font-medium">{target === CREATE2_PROXY.toLowerCase() ? 'Deployment proxy — raw fallback (salt + creation code)' : target === details.predicted.toLowerCase() ? 'Predicted sponsored executor' : 'Current executor'}</p>
        <div className="flex items-center gap-2"><code className="break-all flex-1">{target}</code><Button size="icon" variant="ghost" aria-label="Copy target contract" onClick={() => copy(target)}><Copy /></Button></div>
        {target !== CREATE2_PROXY.toLowerCase() && <p className="font-mono text-[10px] break-all">execute: 0x{selector('execute(uint8,address,uint256,uint256,(uint8,address,address,address,uint24,bool,address,uint256)[])')} · setProfitReceiver(address): 0x{selector('setProfitReceiver(address)')}</p>}
      </div>)}
      {!details.predicted && <p className="text-xs text-muted-foreground">Save a valid destination wallet to display the predicted deployment address.</p>}
      <p className="text-xs text-muted-foreground">This acknowledgement does not modify CDP. CDP checks the actual allowlist, budget and policy on every sponsorship request. Deployment must be permitted for the proxy fallback; otherwise it stays blocked.</p>
      <Button size="sm" disabled={!endpoint || saving || confirmed} onClick={confirm}>{saving ? 'Saving…' : confirmed ? 'Allowlist acknowledged by user' : 'I added these targets/functions to my CDP policy'}</Button>
    </>}
  </section>;
}