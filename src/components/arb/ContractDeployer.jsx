import React, { useEffect, useState } from 'react';
import { FileCode, Rocket, Loader2, CheckCircle2, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { getExplorerAddressUrl } from '@/lib/chainConfig';
import { compileContract, deployExecutor } from '@/lib/deploy';
import { ARTIFACT_BYTECODE_HASH } from '@/lib/contracts/artifact';
import { SUPPORTED_CHAIN_IDS } from '@/lib/supportedChains';

const short = (address) => address ? `${address.slice(0, 6)}…${address.slice(-4)}` : '—';

// Keep provisioning an explicit, per-session signer action: loading the verified artifact
// never unlocks the signer or submits a transaction, and no wallet/settings are rewritten.
export default function ContractDeployer({ config, signer, onSave, addLog }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [bytecode, setBytecode] = useState('');
  const [abi, setAbi] = useState('');
  const [version, setVersion] = useState('');
  const [error, setError] = useState('');
  const [deploying, setDeploying] = useState('');
  const [contracts, setContracts] = useState(config?.executor_contracts || {});

  useEffect(() => setContracts(config?.executor_contracts || {}), [config?.executor_contracts]);
  useEffect(() => {
    let active = true;
    compileContract()
      .then(artifact => {
        if (!active) return;
        setBytecode(artifact.bytecode);
        setAbi(JSON.stringify(artifact.abi));
        setVersion(artifact.version);
        addLog?.('success', `Existing ArbExecutor artifact loaded (${artifact.version}, ${ARTIFACT_BYTECODE_HASH.slice(0, 10)}…)`);
      })
      .catch(cause => {
        if (active) setError(cause.message);
        addLog?.('error', `Build load failed: ${cause.message}`);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [addLog]);

  const launch = async (chain) => {
    if (!signer?.address || !signer?.priv) {
      toast({ title: 'Unlock the existing signer for this session first', variant: 'destructive' });
      return;
    }
    if (!bytecode) {
      toast({ title: 'Verified contract artifact is not ready', variant: 'destructive' });
      return;
    }
    setDeploying(chain);
    try {
      const address = await deployExecutor({ chain, config, signer, bytecode, addLog });
      setContracts(previous => ({ ...previous, [chain]: address }));
      if (!await onSave({ executor_contracts: { [chain]: address }, executor_abi: abi })) {
        throw new Error('The contract launched, but account sync failed. The address remains visible in this session.');
      }
      addLog?.('success', `Existing ArbExecutor ready on ${chain}: ${address}`);
      toast({ title: 'Executor ready', description: `${chain}: ${short(address)}` });
    } catch (cause) {
      addLog?.('error', `Executor launch failed on ${chain}: ${cause.message}`);
      toast({ title: 'Launch failed', description: cause.message, variant: 'destructive' });
    } finally {
      setDeploying('');
    }
  };

  const chains = (config?.chains_enabled || []).filter(chain => SUPPORTED_CHAIN_IDS.includes(chain));
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <FileCode className="mt-0.5 h-5 w-5 text-emerald-500" />
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">Existing ArbExecutor setup
            {version && <Badge variant="outline" className="text-[10px]">verified artifact</Badge>}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">Unlock your existing signer in this session, then launch the existing contract on a supported mainnet when you choose. This does not replace your wallet or change the saved profit destination.</p>
          {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
          {loading && <span className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Loading verified artifact…</span>}
        </div>
      </div>
      {chains.length === 0 ? <p className="text-xs text-muted-foreground">Enable a supported mainnet in settings to view its existing setup.</p> : (
        <div className="space-y-2">
          {chains.map(chain => {
            const address = contracts[chain];
            const busy = deploying === chain;
            return <div key={chain} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
              <Badge variant="outline" className="text-[10px] uppercase">{chain}</Badge>
              <div className="min-w-[140px] flex-1 text-xs">
                {address ? <a href={getExplorerAddressUrl(chain, address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-emerald-600 hover:underline"><CheckCircle2 className="h-3 w-3" />{short(address)}<ExternalLink className="h-3 w-3" /></a> : <span className="text-muted-foreground">Not launched</span>}
              </div>
              <Button size="sm" onClick={() => launch(chain)} disabled={loading || !bytecode || busy} className="gap-1.5">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
                {busy ? 'Launching…' : address ? 'Verify / launch existing setup' : 'Launch existing setup'}
              </Button>
            </div>;
          })}
        </div>
      )}
    </section>
  );
}
