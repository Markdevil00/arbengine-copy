import React, { useState } from 'react';
import { KeyRound, Link2, Copy, CheckCircle2, AlertTriangle, Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { CHAINS, RPC_PROVIDERS, buildProviderUrls } from '@/lib/chainConfig';
import useSettingsDraft from '@/hooks/useSettingsDraft';

const mask = (v) => {
  if (!v) return '';
  const s = String(v);
  return s.length <= 10 ? '•'.repeat(s.length) : `${s.slice(0, 6)}…${s.slice(-4)}`;
};

const providerLabel = { public: 'Public (rate-limited)', alchemy: 'Alchemy', infura: 'Infura', custom: 'Custom (paste per chain)' };

export default function CredentialsPanel({ config, onSave }) {
  const { toast } = useToast();
  const { local, setLocal, clearDraft, error: draftError } = useSettingsDraft(config, 'credentials');
  const projectId = local.cdp_project_id || '';
  const clientKey = local.cdp_client_api_key || '';
  const urls = local.cdp_paymaster_urls || {};
  const paymasterFor = (chain) => urls[chain] || (chain === 'base' ? local.cdp_paymaster_url || '' : '');
  const cdpUrl = paymasterFor('base');
  const provider = local.rpc_provider || 'public';
  const providerKey = local.rpc_provider_key || '';
  const setProjectId = value => setLocal(prev => ({ ...prev, cdp_project_id: value }));
  const setClientKey = value => setLocal(prev => ({ ...prev, cdp_client_api_key: value }));
  const setPaymasterUrl = (chain, value) => setLocal(prev => ({
    ...prev,
    ...(chain === 'base' ? { cdp_paymaster_url: value } : {}),
    cdp_paymaster_urls: { ...(prev.cdp_paymaster_urls || {}), [chain]: value },
  }));
  const setProvider = value => setLocal(prev => ({ ...prev, rpc_provider: value }));
  const setProviderKey = value => setLocal(prev => ({ ...prev, rpc_provider_key: value }));
  const [saving, setSaving] = useState(null);

  const enabled = config?.chains_enabled || [];
  const derived = buildProviderUrls(provider, providerKey);
  const derivedChains = enabled.filter(c => derived.https[c]);

  const saveCdp = async () => {
    setSaving('cdp');
    try {
      const nextUrls = {};
      for (const c of enabled) nextUrls[c] = (paymasterFor(c) || '').trim();
      const ok = await onSave({
        cdp_project_id: projectId.trim(),
        cdp_client_api_key: clientKey.trim(),
        cdp_paymaster_url: nextUrls.base || '',
        cdp_paymaster_urls: nextUrls,
        gas_sponsorship_mode: 'cdp_paymaster',
      });
      if (ok) {
        clearDraft(['cdp_project_id', 'cdp_client_api_key', 'cdp_paymaster_url', 'cdp_paymaster_urls']);
        toast({ title: 'CDP settings saved', description: 'Sponsorship still requires policy approval and allowlisting.', duration: 3000 });
      }
    } finally { setSaving(null); }
  };

  const applyProvider = async () => {
    if (provider !== 'public' && !providerKey.trim()) {
      return toast({ title: 'Provider key required', description: 'Paste your Alchemy or Infura key to derive endpoints', variant: 'destructive' });
    }
    setSaving('rpc');
    try {
      const nextHttps = { ...(config?.rpc_urls || {}) };
      const nextWss = { ...(config?.ws_rpc_urls || {}) };
      if (derivedChains.length) {
        for (const c of derivedChains) { nextHttps[c] = derived.https[c]; nextWss[c] = derived.wss[c]; }
      } else if (provider === 'public') {
        for (const c of enabled) { nextHttps[c] = CHAINS[c].rpcDefault; nextWss[c] = ''; }
      }
      const ok = await onSave({ rpc_provider: provider, rpc_provider_key: providerKey.trim(), rpc_urls: nextHttps, ws_rpc_urls: nextWss });
      if (ok) {
        clearDraft(['rpc_provider', 'rpc_provider_key']);
        toast({ title: 'Endpoints applied', description: `${derivedChains.length || enabled.length} chains updated (HTTPS + WSS)`, duration: 3000 });
      }
    } finally { setSaving(null); }
  };

  const cdpReady = !!(cdpUrl.trim() && clientKey.trim());

  return (
    <div className="space-y-4 p-4 rounded-lg border bg-card">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center flex-shrink-0">
          <KeyRound className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold">Credentials &amp; Endpoints</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Everything below is pasted here from your CDP project and RPC provider dashboards. Only the
            <span className="font-medium text-foreground"> client (publishable) key</span> belongs in the browser —
            never a secret API key or wallet secret.
          </p>
        </div>
      </div>

      {/* CDP project */}
      <div className="space-y-2 p-3 rounded-lg border bg-background/40">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-blue-500" />
          <Label className="text-xs font-semibold">Coinbase Developer Platform</Label>
          {cdpReady
            ? <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600"><CheckCircle2 className="w-3 h-3" /> configured</Badge>
            : <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600"><AlertTriangle className="w-3 h-3" /> incomplete</Badge>}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Project ID</Label>
            <Input value={projectId} onChange={e => setProjectId(e.target.value)} placeholder="e.g. 3f2a91c4-…" className="font-mono text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Client API key (publishable)</Label>
            <Input value={clientKey} onChange={e => setClientKey(e.target.value)} placeholder="Client key, not secret key" className="font-mono text-xs" type="password" />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label className="text-[11px] text-muted-foreground">Paymaster / bundler RPC URL per chain — one endpoint serves both roles</Label>
          {enabled.map(c => (
            <div key={c} className="flex items-center gap-2">
              <Badge variant="outline" className="text-[10px] uppercase w-20 justify-center flex-shrink-0">{c}</Badge>
              <Input
                value={paymasterFor(c)}
                onChange={e => setPaymasterUrl(c, e.target.value)}
                placeholder={c === 'base' ? 'https://api.developer.coinbase.com/rpc/v1/base/<key>' : `Bundler or paymaster URL on ${CHAINS[c]?.name || c}`}
                className="font-mono text-xs h-8"
              />
            </div>
          ))}
        </div>

        <p className="text-[10px] text-muted-foreground leading-relaxed">
          Each endpoint answers <code className="font-mono">pm_getPaymasterStubData</code>, <code className="font-mono">pm_getPaymasterData</code> and
          <code className="font-mono"> eth_sendUserOperation</code> on the same URL. Base is the chain your CDP policy sponsors; for the others paste the
          paymaster or bundler you manage there. A chain with no endpoint stays scan-only until you give it one, or set it to Bridged in Settings.
        </p>
        <p className="text-[10px] text-amber-600 leading-relaxed">
          App secrets are server-side only and cannot be read by this app — paste the values here instead.
        </p>

        <Button size="sm" onClick={saveCdp} disabled={saving === 'cdp'} className="gap-1.5">
          {saving === 'cdp' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
          Save CDP credentials
        </Button>
      </div>

      {/* RPC provider */}
      <div className="space-y-2 p-3 rounded-lg border bg-background/40">
        <div className="flex items-center gap-2">
          <Link2 className="w-3.5 h-3.5 text-emerald-500" />
          <Label className="text-xs font-semibold">Chain RPC endpoints (HTTPS + WSS)</Label>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Provider</Label>
            <select
              value={provider}
              onChange={e => setProvider(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
            >
              {RPC_PROVIDERS.filter(p => p !== 'custom').map(p => (
                <option key={p} value={p}>{providerLabel[p]}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">API key</Label>
            <Input
              value={providerKey}
              onChange={e => setProviderKey(e.target.value)}
              disabled={provider === 'public'}
              placeholder={provider === 'public' ? 'not required' : 'One key covers every chain'}
              className="font-mono text-xs"
              type="password"
            />
          </div>
        </div>

        {derivedChains.length > 0 && (
          <div className="rounded-md border bg-muted/40 p-2 space-y-1 max-h-40 overflow-y-auto">
            {derivedChains.map(c => (
              <div key={c} className="flex items-center gap-2 text-[10px]">
                <Badge variant="outline" className="uppercase w-16 justify-center flex-shrink-0">{c}</Badge>
                <code className="font-mono truncate flex-1">{derived.https[c].replace(/\/v[23]\/.*/, '/v2/•••')}</code>
                <span className="text-emerald-600 flex-shrink-0">wss</span>
              </div>
            ))}
          </div>
        )}

        <p className="text-[10px] text-muted-foreground leading-relaxed">
          A paid key is required for sustained scanning — public endpoints rate-limit and silently drop cycles.
          WSS is used for pending-block trigger; HTTPS handles quotes and simulation.
        </p>

        <Button size="sm" onClick={applyProvider} disabled={saving === 'rpc'} className="gap-1.5">
          {saving === 'rpc' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
          Derive &amp; apply endpoints
        </Button>
      </div>

      {draftError && <p role="alert" className="text-xs text-destructive">{draftError}</p>}
      <div className="text-[10px] text-muted-foreground grid gap-1">
        <div>Stored on this config: provider key <code className="font-mono">{mask(config?.rpc_provider_key) || '—'}</code></div>
        <div>Client API key <code className="font-mono">{mask(config?.cdp_client_api_key) || '—'}</code></div>
      </div>
    </div>
  );
}