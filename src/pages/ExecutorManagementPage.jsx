import React, { useState, useCallback } from 'react';
import { useConfig } from '@/hooks/useConfig';
import { useSigner } from '@/hooks/useSigner';
import { useExecutorManager } from '@/hooks/useExecutorManager';
import { useToast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Rocket, Loader2, RefreshCw, Coins, CheckCircle2, AlertCircle, FileCode } from 'lucide-react';
import { CHAINS } from '@/lib/chainConfig';
import { compileContract, deployExecutor } from '@/lib/deploy';
import TokenProvisioningPanel from '@/components/arb/TokenProvisioningPanel';
import SecurityVerificationDashboard from '@/components/arb/SecurityVerificationDashboard';
import { executesOnChain } from '@/lib/chainExecution';
import ConfigSaveStatus from '@/components/arb/ConfigSaveStatus';

const short = (a) => a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';

export default function ExecutorManagementPage() {
  const { toast } = useToast();
  const { config, save, loading, saving, error } = useConfig();
  const { signer } = useSigner();
  const [logs, setLogs] = useState([]);
  const [bytecode, setBytecode] = useState('');
  const [selectedChain, setSelectedChain] = useState(null);
  const [batchDeploying, setBatchDeploying] = useState(false);

  const addLog = useCallback((type, msg) => {
    setLogs(prev => [...prev.slice(-100), { time: new Date().toLocaleTimeString('en-US', { hour12: false }), type, msg }]);
  }, []);

  const manager = useExecutorManager({ config, signer, onSave: save, addLog });

  // Load contract build for deployment.
  React.useEffect(() => {
    if (!bytecode) compileContract().then(b => setBytecode(b.bytecode)).catch(e => addLog('error', `Build load failed: ${e.message}`));
  }, []);

  const handleDeploy = async (chain) => {
    if (!signer) return toast({ title: 'Unlock the signer first', variant: 'destructive', duration: 4000 });
    if (!bytecode) return toast({ title: 'Build not loaded', variant: 'destructive', duration: 4000 });
    await manager.deployChain(chain, (c) => deployExecutor({ chain: c, config, signer, bytecode, addLog }));
  };

  const handleDeployAll = async () => {
    if (!signer) return toast({ title: 'Unlock the signer first', variant: 'destructive', duration: 4000 });
    if (!bytecode) return toast({ title: 'Build not loaded', variant: 'destructive', duration: 4000 });
    const pending = manager.pendingDeployments;
    if (!pending.length) return toast({ title: 'All chains deployed' });
    setBatchDeploying(true);
    let ok = 0;
    for (const chain of pending) {
      const success = await manager.deployChain(chain, (c) => deployExecutor({ chain: c, config, signer, bytecode, addLog }));
      if (success) ok++;
    }
    setBatchDeploying(false);
    toast({ title: `Deployed ${ok}/${pending.length} chains`, variant: ok === pending.length ? 'default' : 'destructive', duration: 4000 });
  };

  if (loading) {
    return <div className="flex items-center justify-center h-screen"><div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" /></div>;
  }

  const enabledChains = config?.chains_enabled || [];
  const activeChain = selectedChain || enabledChains[0] || 'base';

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <FileCode className="w-5 h-5 text-primary" />
        <div>
          <h1 className="text-lg font-bold">Executor Management</h1>
          <p className="text-[11px] text-muted-foreground">Automated deployment, token provisioning, and security verification</p>
        </div>
      </div>

      <ConfigSaveStatus error={error} saving={saving} onRetry={save} />
      <p className="text-xs text-muted-foreground">Every enabled chain can be deployed and executed through the endpoint you configure for it — Base through your CDP policy, others through your own paymaster or bundler. Chains left on Scan only are never provisioned, and no paid EOA fallback exists.</p>
      {/* Overall status banner */}
      <div className={`flex items-center justify-between p-4 rounded-lg border ${manager.overallReady ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-amber-500/5 border-amber-500/20'}`}>
        <div className="flex items-center gap-2">
          {manager.overallReady ? <CheckCircle2 className="w-5 h-5 text-emerald-500" /> : <AlertCircle className="w-5 h-5 text-amber-500" />}
          <div>
            <div className="text-sm font-semibold">{manager.overallReady ? 'Base execution ready' : 'Base execution setup pending'}</div>
            <div className="text-[10px] text-muted-foreground">
              {manager.readyChains.length}/{manager.executionChains.length} execution chains ready · {manager.pendingDeployments.length} pending deployment
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={manager.scanAll} disabled={manager.scanning} className="gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${manager.scanning ? 'animate-spin' : ''}`} />
            Re-scan
          </Button>
          {manager.pendingDeployments.length > 0 && (
            <Button size="sm" onClick={handleDeployAll} disabled={!signer || !bytecode || batchDeploying} className="gap-1.5">
              {batchDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
              {batchDeploying ? 'Deploying…' : `Deploy all (${manager.pendingDeployments.length})`}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left: Security verification + chain deployment */}
        <div className="space-y-4">
          <div className="p-4 rounded-lg bg-card border">
            <SecurityVerificationDashboard chainStatus={manager.chainStatus} scanning={manager.scanning} />
          </div>

          {/* Per-chain deployment status */}
          <div className="p-4 rounded-lg bg-card border">
            <h3 className="text-sm font-semibold mb-3 flex items-center gap-2"><Rocket className="w-4 h-4 text-primary" />Deployment status</h3>
            <div className="space-y-2">
              {enabledChains.map(chain => {
                const addr = config?.executor_contracts?.[chain];
                const busy = manager.deploying === chain;
                const cs = manager.chainStatus.find(r => r.chain === chain);
                const execStep = cs?.steps.find(s => s.id === 'executor');
                return (
                  <div key={chain} className="flex items-center gap-2 p-2 rounded-md bg-background/50 border">
                    <Badge variant="outline" className="text-[10px] uppercase">{chain}</Badge>
                    <div className="flex-1 min-w-0 text-xs">
                      {addr ? (
                        <span className="text-emerald-600 font-mono">{short(addr)}</span>
                      ) : (
                        <span className="text-amber-600">{execStep?.detail || 'not deployed'}</span>
                      )}
                    </div>
                    {executesOnChain(config, chain) ? <Button size="sm" variant={addr ? 'outline' : 'default'} onClick={() => handleDeploy(chain)} disabled={!signer || !bytecode || busy} className="h-7 text-xs gap-1">
                      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Rocket className="w-3 h-3" />}
                      {busy ? '…' : addr ? 'Redeploy' : 'Deploy'}
                    </Button> : <span className="text-[10px] text-muted-foreground">Scan only</span>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Token provisioning */}
        <div className="space-y-4">
          <div className="p-4 rounded-lg bg-card border">
            <div className="flex items-center gap-2 mb-3">
              <Coins className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-semibold">Token provisioning</h3>
            </div>
            <div className="flex gap-1 mb-3 overflow-x-auto pb-1 scrollbar-none">
              {enabledChains.map(c => (
                <button
                  key={c}
                  onClick={() => setSelectedChain(c)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    activeChain === c ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'
                  }`}
                >
                  {CHAINS[c]?.name || c}
                </button>
              ))}
            </div>
            <TokenProvisioningPanel
              chain={activeChain}
              config={config}
              onProvision={manager.provisionToken}
              onRemove={manager.removeToken}
              verifying={manager.verifying}
            />
          </div>

          {/* Activity log */}
          {logs.length > 0 && (
            <div className="p-4 rounded-lg bg-card border">
              <h3 className="text-sm font-semibold mb-2">Activity log</h3>
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {logs.slice(-20).reverse().map((l, i) => (
                  <div key={i} className="flex gap-2 text-[10px]">
                    <span className="text-muted-foreground font-mono">{l.time}</span>
                    <span className={l.type === 'error' ? 'text-rose-500' : l.type === 'success' ? 'text-emerald-500' : 'text-muted-foreground'}>
                      {l.message}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}