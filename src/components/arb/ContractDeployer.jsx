import React, { useState, useEffect, useRef } from 'react';
import { FileCode, Rocket, Loader2, CheckCircle2, ExternalLink, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { getExplorerAddressUrl } from '@/lib/chainConfig';
import { compileContract, deployExecutor } from '@/lib/deploy';
import { ARTIFACT_BYTECODE_HASH } from '@/lib/contracts/artifact';
import { policyConfirmed } from '@/lib/cdpPolicy';
import { executesOnChain, paymasterUrl, chainMode } from '@/lib/chainExecution';
import { CREATE2_PROXY } from '@/lib/paymaster';

const short = (a) => a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';

export default function ContractDeployer({ config, signer, onSave, addLog }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [bytecode, setBytecode] = useState('');
  const [abi, setAbi] = useState('');
  const [version, setVersion] = useState('');
  const [bytes, setBytes] = useState(0);
  const [error, setError] = useState('');
  const [deploying, setDeploying] = useState(null);
  const configRef = useRef(config);
  const autoDeployRef = useRef(false);
  useEffect(() => { configRef.current = config; }, [config]);
  const enabled = config?.chains_enabled || [];
  const executors = config?.executor_contracts || {};

  // Auto-load the verified build on mount.
  useEffect(() => {
    let alive = true;
    setLoading(true);
    compileContract()
      .then(out => {
        if (!alive) return;
        setBytecode(out.bytecode);
        setAbi(JSON.stringify(out.abi));
        setVersion(out.version);
        setBytes((out.bytecode.length - 2) / 2);
        addLog('success', `ArbExecutor build loaded (${out.version}, ${(out.bytecode.length - 2) / 2} bytes, hash ${ARTIFACT_BYTECODE_HASH.slice(0, 10)}…)`);
      })
      .catch(e => { if (alive) setError(e.message); addLog('error', `Build load failed: ${e.message}`); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const handleDeploy = async (chain) => {
    if (!signer) return toast({ title: 'Unlock the signer first', variant: 'destructive' });
    if (!bytecode) return toast({ title: 'Build not loaded', variant: 'destructive' });
    setDeploying(chain);
    try {
      const addr = await deployExecutor({ chain, config, signer, bytecode, addLog });
      addLog('success', `ArbExecutor deployed on ${chain}: ${addr}`);
      toast({ title: 'Deployed', description: `${chain}: ${short(addr)}` });
      if (!await onSave({ executor_contracts: { [chain]: addr }, executor_abi: abi })) throw new Error('Deployed on-chain, but account sync failed; address retained in browser.');
    } catch (e) {
      addLog('error', `Deploy failed on ${chain}: ${e.message}`);
      toast({ title: 'Deploy failed', description: e.message, variant: 'destructive' });
    }
    setDeploying(null);
  };

  // Auto-deploy to all enabled chains that don't have an executor yet.
  const [batchDeploying, setBatchDeploying] = useState(false);
  const handleDeployAll = async () => {
    if (!signer) return toast({ title: 'Unlock the signer first', variant: 'destructive' });
    if (!bytecode) return toast({ title: 'Build not loaded', variant: 'destructive' });
    const pending = enabled.filter(c => executesOnChain(config, c) && !executors[c]);
    if (!pending.length) return toast({ title: 'All chains already deployed' });
    setBatchDeploying(true);
    let ok = 0;
    for (const chain of pending) {
      setDeploying(chain);
      try {
        const addr = await deployExecutor({ chain, config, signer, bytecode, addLog });
        addLog('success', `ArbExecutor deployed on ${chain}: ${addr}`);
        if (!await onSave({ executor_contracts: { [chain]: addr }, executor_abi: abi })) throw new Error('Deployed on-chain, but account sync failed; address retained in browser.');
        ok++;
      } catch (e) {
        addLog('error', `Deploy failed on ${chain}: ${e.message}`);
      }
      setDeploying(null);
    }
    setBatchDeploying(false);
    toast({ title: `Deployed ${ok}/${pending.length} chains`, variant: ok === pending.length ? 'default' : 'destructive' });
  };

  // Per-chain provisioning guidance: what's missing before this chain can execute.
  const chainGuidance = (chain) => {
    const issues = [];
    if (!signer) issues.push('unlock signer');
    if (!config?.rpc_urls?.[chain]) issues.push('set RPC URL');
    if (chainMode(config, chain) !== 'direct_eoa' && !paymasterUrl(config, chain)) issues.push('set paymaster URL or use direct EOA');
    if (chainMode(config, chain) !== 'direct_eoa' && !config?.cdp_allowlist_confirmations?.[chain]) issues.push('confirm paymaster allowlist');
    return issues;
  };

  const executionChains = enabled.filter(c => executesOnChain(config, c));
  const deployedCount = executionChains.filter(c => executors[c]).length;
  const pendingCount = executionChains.length - deployedCount;

  // Auto-deploy when CDP is configured and signer is unlocked.
  useEffect(() => {
    if (autoDeployRef.current) return;
    if (!signer || !bytecode || batchDeploying || pendingCount === 0) return;
    const hasCdp = enabled.some(c => !executors[c] && policyConfirmed(config, c, config?.cdp_allowlist_confirmations?.[c]?.sender, CREATE2_PROXY));
    if (!hasCdp) return;
    autoDeployRef.current = true;
    handleDeployAll();
  }, [signer, bytecode, batchDeploying, pendingCount, config?.cdp_allowlist_confirmations]);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 p-4 rounded-lg border bg-card">
        <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center flex-shrink-0">
          <FileCode className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold flex items-center gap-2">ArbExecutor Contract {version && !loading && <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600"><ShieldCheck className="w-3 h-3" />verified</Badge>}</h3>
          <p className="text-xs text-muted-foreground mt-1">
            The verified flash-loan receiver deploys through the sponsored smart account on every chain you set to an execution mode, after allowlist acknowledgement. The smart account owns the executor; chains left on Scan only are never provisioned and no paid EOA fallback exists.
          </p>
          <div className="flex flex-wrap gap-2 mt-3 items-center">
            {loading ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /><span className="text-xs text-muted-foreground">Loading verified build…</span></> : error ? <span className="text-xs text-rose-600">{error}</span> : <>
              <Badge variant="outline" className="text-[10px]">{bytes} bytes</Badge>
              <Badge variant="outline" className="text-[10px] font-mono">{ARTIFACT_BYTECODE_HASH.slice(0, 14)}…</Badge>
              <span className="text-[10px] text-muted-foreground">{version}</span>
            </>}
          </div>
        </div>
      </div>

      {/* Auto-deploy banner */}
      <div className="flex items-center justify-between p-3 rounded-lg border bg-blue-500/5 border-blue-500/20">
        <div className="flex items-center gap-2">
          <Rocket className="w-4 h-4 text-blue-500" />
          <div>
            <div className="text-xs font-semibold">Provision execution chains</div>
            <div className="text-[10px] text-muted-foreground">{deployedCount}/{executionChains.length} deployed · {pendingCount} pending</div>
          </div>
        </div>
        <Button size="sm" onClick={handleDeployAll} disabled={!signer || !bytecode || batchDeploying || pendingCount === 0} className="gap-1.5">
          {batchDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
          {batchDeploying ? 'Deploying…' : `Deploy all (${pendingCount})`}
        </Button>
      </div>

      <div className="space-y-2">
        {enabled.map(chain => {
          const addr = executors[chain];
          const busy = deploying === chain;
          const canExecute = executesOnChain(config, chain);
          const isCdp = config?.gas_sponsorship_mode === 'cdp_paymaster' && !!paymasterUrl(config, chain);
          const issues = canExecute ? chainGuidance(chain) : [];
          return (
            <div key={chain} className="flex flex-wrap items-center gap-3 p-3 rounded-lg border bg-card">
              <Badge variant="outline" className="text-[10px] uppercase">{chain}</Badge>
              <div className="flex-1 min-w-[180px] text-xs">
                {addr ? (
                  <a href={getExplorerAddressUrl(chain, addr)} target="_blank" rel="noreferrer" className="font-mono text-emerald-600 hover:underline inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> {short(addr)} <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span className="text-amber-600">not deployed</span>
                )}
              </div>
              {/* Provisioning guidance */}
              {issues.length > 0 && !addr && (
                <div className="flex flex-wrap gap-1">
                  {issues.map((iss, i) => (
                    <span key={i} className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600">{iss}</span>
                  ))}
                </div>
              )}
              <span className="text-[10px] text-muted-foreground">{!canExecute ? 'scan only' : isCdp ? 'paymaster required' : 'blocked: set paymaster URL'}</span>
              {canExecute && <Button size="sm" onClick={() => handleDeploy(chain)} disabled={!signer || !bytecode || busy}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
                {busy ? 'Deploying…' : addr ? 'Redeploy' : 'Deploy'}
              </Button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}