import React, { useState } from 'react';
import { Wallet, Lock, Unlock, KeyRound, Copy, Eye, EyeOff, Loader2, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useSigner } from '@/hooks/useSigner';
import { CHAINS } from '@/lib/chainConfig';
import { getNativeBalance } from '@/lib/rpcProvider';

export default function SignerCard({ config, onSignerChange }) {
  const { toast } = useToast();
  const { signer, create, unlock, importKey, lock, reveal, isUnlocked } = useSigner();
  const [pass, setPass] = useState('');
  const [privInput, setPrivInput] = useState('');
  const [mode, setMode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [balances, setBalances] = useState({});
  const [showKey, setShowKey] = useState(false);

  const refreshBalances = async (addr) => {
    const out = {};
    await Promise.all((config?.chains_enabled || []).map(async (c) => {
      const u = config?.rpc_urls?.[c];
      if (!u) return;
      try { const b = await getNativeBalance(u, addr); out[c] = (Number(b) / 1e18).toFixed(4); } catch {}
    }));
    setBalances(out);
  };

  React.useEffect(() => { if (signer) refreshBalances(signer.address); }, [signer, config?.chains_enabled]);

  const handleCreate = async () => {
    if (pass.length < 8) return toast({ title: 'Passphrase too short', description: 'Use at least 8 characters', variant: 'destructive' });
    setBusy(true);
    try {
      const { address } = await create(pass);
      toast({ title: 'Signer created', description: address.slice(0, 10) + '…', duration: 3000 });
      setPass(''); setMode(null);
      onSignerChange?.();
    } catch (e) { toast({ title: 'Failed', description: e.message, variant: 'destructive' }); }
    setBusy(false);
  };

  const handleUnlock = async () => {
    if (!config?.signer_keystore) return toast({ title: 'No keystore', description: 'Create a signer first', variant: 'destructive' });
    setBusy(true);
    try {
      const { address } = await unlock(config.signer_keystore, pass);
      toast({ title: 'Unlocked', description: address.slice(0, 10) + '…' });
      setPass(''); setMode(null);
    } catch (e) { toast({ title: 'Unlock failed', description: e.message, variant: 'destructive' }); }
    setBusy(false);
  };

  const handleImport = async () => {
    if (!/^0x[a-fA-F0-9]{64}$/.test(privInput.trim())) return toast({ title: 'Invalid private key', variant: 'destructive' });
    if (pass.length < 8) return toast({ title: 'Passphrase too short', variant: 'destructive' });
    setBusy(true);
    try {
      const { address } = await importKey(privInput.trim(), pass);
      toast({ title: 'Imported', description: address.slice(0, 10) + '…', duration: 3000 });
      setPrivInput(''); setPass(''); setMode(null);
      onSignerChange?.();
    } catch (e) { toast({ title: 'Import failed', description: e.message, variant: 'destructive' }); }
    setBusy(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 p-4 rounded-lg border bg-card">
        <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center flex-shrink-0">
          <KeyRound className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold">System Signer</h3>
          <p className="text-xs text-muted-foreground mt-1">
            A signing key generated in your browser controls the CDP smart account, which owns new sponsored executors. The encrypted keystore syncs to your settings; the passphrase never leaves this device. Older signer addresses may change when corrected to their actual Ethereum address; re-confirm the displayed policy targets and redeploy older executors if needed.
          </p>
        </div>
      </div>

      {isUnlocked ? (
        <div className="space-y-3 p-4 rounded-lg border bg-card">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200">Unlocked</Badge>
              <span className="font-mono text-xs">{signer.address.slice(0, 10)}…{signer.address.slice(-6)}</span>
              <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => navigator.clipboard?.writeText(signer.address)}>
                <Copy className="w-3 h-3" />
              </Button>
            </div>
            <Button size="sm" variant="outline" onClick={lock}><Lock className="w-3.5 h-3.5" /> Lock</Button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(config?.chains_enabled || []).map(c => (
              <div key={c} className="text-[11px] p-2 rounded border">
                <div className="text-muted-foreground">{CHAINS[c]?.name}</div>
                <div className="font-mono">{balances[c] ?? '—'} {CHAINS[c]?.nativeToken}</div>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => { setShowKey(s => !s); }}>
              {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showKey ? 'Hide' : 'Reveal'} backup key
            </Button>
            {showKey && (
              <code className="text-[10px] font-mono break-all p-2 rounded bg-muted flex-1">{reveal()}</code>
            )}
          </div>
          <p className="text-[11px] text-amber-600 flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" /> Anyone with the backup key controls this wallet — store it offline.
          </p>
        </div>
      ) : (
        <div className="space-y-3 p-4 rounded-lg border bg-card">
          {!mode && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setMode('create')}><KeyRound className="w-3.5 h-3.5" /> Create new signer</Button>
              <Button size="sm" variant="outline" onClick={() => setMode('unlock')}><Unlock className="w-3.5 h-3.5" /> Unlock existing</Button>
              <Button size="sm" variant="outline" onClick={() => setMode('import')}><Wallet className="w-3.5 h-3.5" /> Import private key</Button>
            </div>
          )}
          {mode === 'create' && (
            <div className="space-y-2">
              <Label className="text-xs">Passphrase (min 8 chars — encrypts the key on this device)</Label>
              <Input type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="••••••••" />
              <Button size="sm" onClick={handleCreate} disabled={busy}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />} Create</Button>
            </div>
          )}
          {mode === 'unlock' && (
            <div className="space-y-2">
              <Label className="text-xs">Passphrase</Label>
              <Input type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="••••••••" />
              <Button size="sm" onClick={handleUnlock} disabled={busy}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />} Unlock</Button>
            </div>
          )}
          {mode === 'import' && (
            <div className="space-y-2">
              <Label className="text-xs">Private key (0x…)</Label>
              <Input value={privInput} onChange={e => setPrivInput(e.target.value)} placeholder="0x…" className="font-mono text-xs" />
              <Label className="text-xs">Passphrase to encrypt it</Label>
              <Input type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="••••••••" />
              <Button size="sm" onClick={handleImport} disabled={busy}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wallet className="w-3.5 h-3.5" />} Import</Button>
            </div>
          )}
          {mode && <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>}
        </div>
      )}
    </div>
  );
}