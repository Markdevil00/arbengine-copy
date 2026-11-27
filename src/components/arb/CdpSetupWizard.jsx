import React, { useState } from 'react';
import { Zap, CheckCircle2, Loader2, ExternalLink, Rocket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { validateCdpEndpoint, getSmartAccountAddress } from '@/lib/paymaster';
import { compileContract, deployExecutor } from '@/lib/deploy';
import { CHAINS } from '@/lib/chainConfig';
import { audit } from '@/lib/auditLog';
import { executesOnChain, paymasterUrl } from '@/lib/chainExecution';
import CdpAllowlistPanel from '@/components/arb/CdpAllowlistPanel';
import useSettingsDraft from '@/hooks/useSettingsDraft';

export default function CdpSetupWizard({ config, signer, onSave, addLog }) {
  const { toast } = useToast();
  const enabled = (config?.chains_enabled || []).filter(c => executesOnChain(config, c));
  const { local, setLocal, clearDraft, error: draftError } = useSettingsDraft(config, 'cdp-policy');
  const urls = Object.fromEntries((config?.chains_enabled || []).map(c => [c, paymasterUrl(local, c)]));
  const policyId = local.cdp_policy_id || '';
  const [validating, setValidating] = useState(null);
  const [validated, setValidated] = useState({});
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployed, setDeployed] = useState({});

  const handleUrlChange = (chain, value) => {
    setLocal(prev => ({
      ...prev,
      ...(chain === 'base' ? { cdp_paymaster_url: value } : {}),
      cdp_paymaster_urls: { ...(prev.cdp_paymaster_urls || {}), [chain]: value },
    }));
    setValidated(prev => ({ ...prev, [chain]: false }));
  };

  const handleValidate = async (chain) => {
    const url = urls[chain]?.trim();
    if (!url) return toast({ title: 'Enter a URL first', variant: 'destructive' });
    setValidating(chain);
    try {
      const cc = CHAINS[chain];
      await validateCdpEndpoint(url, cc.id);
      setValidated(prev => ({ ...prev, [chain]: true }));
      toast({ title: `${cc.name} CDP endpoint valid`, description: `Chain ${cc.id}, EntryPoint v0.6 confirmed` });
    } catch (e) {
      toast({ title: 'Validation failed', description: e.message, variant: 'destructive' });
    }
    setValidating(null);
  };

  const buildCdpUrls = () => {
    const cdpUrls = {};
    for (const c of enabled) {
      cdpUrls[c] = (urls[c] || '').trim();
    }
    return cdpUrls;
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const ok = await onSave({ cdp_paymaster_urls: buildCdpUrls(), cdp_paymaster_url: urls.base.trim(), cdp_policy_id: policyId.trim(), gas_sponsorship_mode: 'cdp_paymaster' });
      if (ok) clearDraft();
      return ok;
    } finally { setSaving(false); }
  };

  const handleSetupAll = async () => {
    if (!signer) return toast({ title: 'Unlock the signer first', variant: 'destructive' });
    setDeploying(true);
    const cdpUrls = buildCdpUrls();
    const updatedConfig = { ...config, cdp_paymaster_urls: cdpUrls, cdp_policy_id: policyId.trim(), gas_sponsorship_mode: 'cdp_paymaster' };
    if (!await handleSaveAll()) { setDeploying(false); return; }
    let okCount = 0;
    let failCount = 0;
    try {
      // Every enabled chain is launched, not only the ones whose endpoint validated: a chain
      // with a saved bundler deploys through the smart account, and a chain without one
      // deploys from the signer EOA, which pays that chain's gas. Same CREATE2 factory, same
      // salt and the same bytecode on every chain.
      const firstChain = enabled.find(c => validated[c]);
      if (firstChain) {
        const addr = await getSmartAccountAddress(config.rpc_urls[firstChain], signer.address);
        audit('cdp_account_compute', { message: `Smart account computed: ${addr}`, result: 'success' });
      }
      const { bytecode } = await compileContract();
      for (const chain of enabled) {
        if (config?.executor_contracts?.[chain]) continue;
        try {
          const deployedAddr = await deployExecutor({ chain, config: updatedConfig, signer, bytecode, addLog });
          setDeployed(prev => ({ ...prev, [chain]: deployedAddr }));
          if (!await onSave({ executor_contracts: { [chain]: deployedAddr } })) throw new Error('Deployed on-chain, but account sync failed; address retained in browser.');
          addLog('success', `Executor auto-deployed on ${chain}: ${deployedAddr}`);
          audit('executor_deploy', { chain, message: `ArbExecutor auto-deployed: ${deployedAddr}`, result: 'success' });
          okCount++;
        } catch (e) {
          addLog('error', `Auto-deploy failed on ${chain}: ${e.message}`);
          audit('executor_deploy', { chain, message: `Auto-deploy failed: ${e.message}`, result: 'failure' });
          toast({ title: `Deploy failed on ${chain}`, description: e.message, variant: 'destructive' });
          failCount++;
        }
      }
      toast({ title: 'Setup complete', description: `${okCount} chains deployed${failCount ? `, ${failCount} failed` : ''}`, variant: okCount > 0 ? 'default' : 'destructive' });
    } catch (e) {
      toast({ title: 'Setup failed', description: e.message, variant: 'destructive' });
    }
    setDeploying(false);
  };

  const validatedCount = enabled.filter(c => validated[c]).length;
  const deployedCount = Object.keys(deployed).length;

  return (
    <div className="space-y-4 p-4 rounded-lg border bg-card">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center flex-shrink-0">
          <Zap className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold">CDP-only Gas Sponsorship</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Base runs through your CDP sponsorship policy. Every other chain you put in an execution mode submits through the paymaster or bundler you paste for it here — a Base paymaster cannot pay gas on another network, so that chain needs its own endpoint. Set it to Bridged in Settings to consolidate remote profit on the Base smart account. Configure your policy at <a href="https://portal.cdp.coinbase.com" target="_blank" rel="noreferrer" className="text-primary underline inline-flex items-center">portal.cdp.coinbase.com <ExternalLink className="w-3 h-3 ml-0.5" /></a>.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-xs font-semibold">Paymaster / bundler URL per execution chain</Label>
        {!enabled.length && <p className="text-xs text-muted-foreground">Enable a chain and give it an execution mode in Engine Configuration to sponsor it.</p>}
        <Label className="text-xs">Sponsorship policy ID (optional; leave blank for the endpoint default)</Label>
        <Input value={policyId} onChange={e => setLocal(prev => ({ ...prev, cdp_policy_id: e.target.value }))} placeholder="Policy ID, not project ID" className="text-xs font-mono" />
        {enabled.map(chain => {
          const cc = CHAINS[chain];
          return (
            <div key={chain} className="flex items-center gap-2">
              <Badge variant="outline" className="text-[10px] uppercase w-20 justify-center flex-shrink-0">{chain}</Badge>
              <Input
                value={urls[chain] || ''}
                onChange={e => handleUrlChange(chain, e.target.value)}
                placeholder={`https://api.developer.coinbase.com/rpc/v1/${chain}/…`}
                className="font-mono text-xs flex-1 min-w-0"
              />
              <Button size="sm" variant={validated[chain] ? 'default' : 'outline'} onClick={() => handleValidate(chain)} disabled={validating === chain || !urls[chain]?.trim()} className="flex-shrink-0">
                {validating === chain ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : validated[chain] ? <CheckCircle2 className="w-3.5 h-3.5" /> : 'Validate'}
              </Button>
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" onClick={handleSaveAll} disabled={saving || !enabled.length}>
          {saving ? 'Saving…' : 'Save CDP policy settings'}
        </Button>
        <Button size="sm" onClick={handleSetupAll} disabled={!signer || validatedCount === 0 || deploying} className="gap-1.5">
          {deploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
          {deploying ? 'Deploying…' : 'Setup & auto-deploy all'}
        </Button>
      </div>

      {draftError && <p role="alert" className="text-xs text-destructive">{draftError}</p>}
      <CdpAllowlistPanel config={config} signer={signer} onSave={onSave} />

      {deployedCount > 0 && (
        <div className="p-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5">
          <div className="flex items-center gap-2 text-xs text-emerald-600 mb-2">
            <CheckCircle2 className="w-3.5 h-3.5" /> {deployedCount} executor(s) auto-deployed
          </div>
          <ul className="space-y-1 text-xs">
            {Object.entries(deployed).map(([chain, addr]) => (
              <li key={chain} className="flex items-center gap-2">
                <Badge variant="outline" className="text-[10px] uppercase">{chain}</Badge>
                <code className="font-mono">{addr.slice(0, 10)}…</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      {deploying && (
        <div className="flex items-center gap-2 text-xs text-blue-500 p-2 rounded-md bg-blue-500/10">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Auto-deploying ArbExecutor on all CDP-configured chains (gasless)…
        </div>
      )}
    </div>
  );
}