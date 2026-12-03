import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Play, Square, RefreshCw, Settings, History, FileCode, Inbox, TrendingUp, FlaskConical, Network, Beaker, Rocket } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/use-toast';
import { useConfig } from '@/hooks/useConfig';
import { useSigner } from '@/hooks/useSigner';
import { useScanEngine } from '@/hooks/useScanEngine';
import EngineStatus from '@/components/arb/EngineStatus';
import ScanSummary from '@/components/arb/ScanSummary';
import CandidateTable from '@/components/arb/CandidateTable';
import OpportunityTable from '@/components/arb/OpportunityTable';
import TradeHistory from '@/components/arb/TradeHistory';
import OpportunityLogTable from '@/components/arb/OpportunityLogTable';
import EventLog from '@/components/arb/EventLog';
import EngineSettings from '@/components/arb/EngineSettings';
import ContractDeployer from '@/components/arb/ContractDeployer';
import CdpSetupWizard from '@/components/arb/CdpSetupWizard';
import SignerCard from '@/components/arb/SignerCard';
import PrerequisitesChecklist from '@/components/arb/PrerequisitesChecklist';
import RevenueProjector from '@/components/arb/RevenueProjector';
import NearMissPanel from '@/components/arb/NearMissPanel';
import SettlementPlanePanel from '@/components/arb/SettlementPlanePanel';
import BulkExecutionPanel from '@/components/arb/BulkExecutionPanel';
import MicroProfitAudit from '@/components/arb/MicroProfitAudit';
import { auditMicroProfit } from '@/lib/microProfit';
import OptimizerPanel from '@/components/arb/OptimizerPanel';
import LiveProfitChart from '@/components/arb/LiveProfitChart';
import ProfitSpectrumChart from '@/components/arb/ProfitSpectrumChart';
import RouterVisualization from '@/components/arb/RouterVisualization';
import BuilderPlusWizard from '@/components/arb/BuilderPlusWizard';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { audit } from '@/lib/auditLog';
import ConfigSaveStatus from '@/components/arb/ConfigSaveStatus';

export default function Dashboard() {
  const { toast } = useToast();
  const { config, save, loading, reload, saving, error: configError } = useConfig();
  const { signer } = useSigner();
  const [logs, setLogs] = useState([]);
  const [trades, setTrades] = useState([]);
  const [oppLogs, setOppLogs] = useState([]);

  const addLog = useCallback((type, message) => {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLogs(prev => [...prev.slice(-200), { time, type, message }]);
  }, []);

  const engine = useScanEngine({ config, signer, addLog });

  // Load trades + opp logs + subscriptions.
  useEffect(() => {
    (async () => {
      try { const t = await base44.entities.ArbitrageTrade.list('-created_date', 50); setTrades(t); } catch {}
      try { const l = await base44.entities.OpportunityLog.list('-created_date', 200); setOppLogs(l); } catch {}
    })();
    const u1 = base44.entities.ArbitrageTrade.subscribe(e => {
      if (e.type === 'create') setTrades(p => [e.data, ...p].slice(0, 50));
      else if (e.type === 'update') setTrades(p => p.map(t => t.id === e.data.id ? e.data : t));
    });
    const u2 = base44.entities.OpportunityLog.subscribe(e => {
      if (e.type === 'create') setOppLogs(p => [e.data, ...p].slice(0, 200));
      else if (e.type === 'update') setOppLogs(p => p.map(l => l.id === e.data.id ? e.data : l));
    });
    return () => { u1(); u2(); };
  }, []);

  const handleSave = async (next) => {
    const ok = await save(next);
    if (ok) { addLog('success', 'Configuration saved'); toast({ title: 'Settings saved', duration: 3000 }); audit('config_save', { message: 'Arbitrage configuration saved', result: 'success' }); }
    else toast({ title: 'Account sync failed — settings retained in browser', variant: 'destructive', duration: 5000 });
    return ok;
  };

  const toggleEngine = () => engine.running ? engine.stop() : engine.start();

  if (loading) {
    return <div className="flex items-center justify-center h-screen"><div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" /></div>;
  }

  const allCandidates = Object.values(engine.results).flatMap(r => r.candidates || []);
  const microAudit = auditMicroProfit(trades);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card/50 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-gradient-to-br from-emerald-500 to-cyan-500 rounded-lg flex items-center justify-center">
              <TrendingUp className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">ArbEngine</h1>
              <p className="text-[10px] text-muted-foreground">Zero-capital flash-loan arbitrage</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {signer && <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">{signer.address.slice(0, 8)}…</span>}
            <Button onClick={toggleEngine} variant={engine.running ? 'destructive' : 'default'} className="gap-2">
              {engine.running ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {engine.running ? 'Stop' : 'Start'}
            </Button>
            <Button variant="outline" size="sm" onClick={engine.scanNow} disabled={engine.scanning || !config} className="gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${engine.scanning ? 'animate-spin' : ''}`} /> Scan
            </Button>
          </div>
        </div>
        <nav className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-1 overflow-x-auto pb-2 scrollbar-none">
          <Link to="/trade-history" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><History className="w-3.5 h-3.5" /> Trades</Link>
          <Link to="/opportunity-log" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><Inbox className="w-3.5 h-3.5" /> Opportunities</Link>
          <Link to="/engine-configuration" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><Settings className="w-3.5 h-3.5" /> Settings</Link>
          <Link to="/contract-management" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><FileCode className="w-3.5 h-3.5" /> Contracts</Link>
          <Link to="/performance-analytics" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><TrendingUp className="w-3.5 h-3.5" /> Analytics</Link>
          <Link to="/router-dashboard" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><Network className="w-3.5 h-3.5" /> Routes</Link>
          <Link to="/backtest" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><Beaker className="w-3.5 h-3.5" /> Backtest</Link>
          <Link to="/executor-management" className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground whitespace-nowrap"><Rocket className="w-3.5 h-3.5" /> Executor</Link>
        </nav>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <ConfigSaveStatus error={configError} saving={saving} onRetry={handleSave} />
        <EngineStatus running={engine.running} scanning={engine.scanning} cycle={engine.history[0]?.cycle || 0} results={engine.results} />
        <RevenueProjector opportunities={engine.opportunities} candidates={allCandidates} config={config} history={engine.history} />
        <LiveProfitChart candidates={allCandidates} />
        <ProfitSpectrumChart trades={trades} />
        <PrerequisitesChecklist config={config} signer={signer} results={engine.results} />

        <Tabs defaultValue="candidates" className="space-y-4">
          <TabsList className="grid w-full grid-cols-6">
            <TabsTrigger value="candidates" className="gap-1.5"><FlaskConical className="w-3.5 h-3.5" /><span className="hidden sm:inline">Candidates</span>{allCandidates.length > 0 && <span className="ml-1 px-1.5 py-0.5 text-[10px] bg-emerald-100 text-emerald-700 rounded-full">{allCandidates.length}</span>}</TabsTrigger>
            <TabsTrigger value="opps" className="gap-1.5"><TrendingUp className="w-3.5 h-3.5" /><span className="hidden sm:inline">Executable</span>{engine.opportunities.length > 0 && <span className="ml-1 px-1.5 py-0.5 text-[10px] bg-emerald-100 text-emerald-700 rounded-full">{engine.opportunities.length}</span>}</TabsTrigger>
            <TabsTrigger value="history" className="gap-1.5"><History className="w-3.5 h-3.5" /><span className="hidden sm:inline">Trades</span>{microAudit.flagged > 0 && <span className="ml-1 px-1.5 py-0.5 text-[10px] bg-rose-500/15 text-rose-500 rounded-full">{microAudit.flagged}</span>}</TabsTrigger>
            <TabsTrigger value="logs" className="gap-1.5"><Inbox className="w-3.5 h-3.5" /><span className="hidden sm:inline">Opp Log</span></TabsTrigger>
            <TabsTrigger value="settings" className="gap-1.5"><Settings className="w-3.5 h-3.5" /><span className="hidden sm:inline">Settings</span></TabsTrigger>
            <TabsTrigger value="contract" className="gap-1.5"><FileCode className="w-3.5 h-3.5" /><span className="hidden sm:inline">Contract</span></TabsTrigger>
          </TabsList>

          <TabsContent value="candidates" className="space-y-4">
            <ScanSummary results={engine.results} />
            <RouterVisualization results={engine.results} opportunities={engine.opportunities} />
            <SettlementPlanePanel refreshKey={engine.history[0]?.cycle || 0} />
            <NearMissPanel misses={engine.nearMisses} />
            <div>
              <h2 className="text-sm font-semibold mb-2">Top candidates (live simulation)</h2>
              <CandidateTable candidates={allCandidates} onDryRun={engine.dryRun} onExecute={engine.execute} executing={engine.executing} dryRunById={engine.dryRunById} />
            </div>
            {engine.dryRuns?.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold flex items-center gap-2"><FlaskConical className="w-3.5 h-3.5" />Recent dry-runs <Badge variant="outline" className="text-[10px]">{engine.dryRuns.length}</Badge></h3>
                <div className="space-y-1.5">
                  {engine.dryRuns.map((dr, i) => (
                    <div key={i} className={`p-2.5 rounded-lg border text-xs ${dr.verified ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className={`text-[10px] ${CHAIN_COLORS[dr.chain] || ''}`}>{dr.chain}</Badge>
                        <span className="font-mono text-[11px]">{dr.tokenPath.join('→')}</span>
                        <div className="flex-1" />
                        <span className="font-mono">{dr.verified ? `+$${dr.netUsd.toFixed(4)}` : dr.stages.find(s => s.failed)?.reason || 'not profitable'}</span>
                        <span className="text-[10px] text-muted-foreground">{dr.durationMs}ms</span>
                      </div>
                      <div className="flex gap-1.5 mt-1.5 flex-wrap">
                        {dr.stages.map((s, j) => (
                          <span key={j} className={`text-[10px] px-1.5 py-0.5 rounded ${s.failed ? 'bg-rose-500/15 text-rose-600' : s.ok ? (s.skipped ? 'bg-muted text-muted-foreground' : 'bg-emerald-500/15 text-emerald-600') : 'bg-amber-500/15 text-amber-600'}`}>
                            {s.name.replace('_', ' ')}{s.failed ? ' ✗' : s.skipped ? ' (skipped)' : ' ✓'}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <OptimizerPanel state={engine.optimizerState} />
          </TabsContent>

          <TabsContent value="opps" className="space-y-4">
            <BulkExecutionPanel
              config={config}
              queue={engine.bulkQueue}
              results={engine.bulkResults}
              running={engine.bulkRunning}
              executing={engine.executing}
              onRun={engine.runBulk}
              onSave={handleSave}
            />
            <OpportunityTable opportunities={engine.opportunities} onDryRun={engine.dryRun} onExecute={engine.execute} executing={engine.executing} />
          </TabsContent>

          <TabsContent value="history" className="space-y-4">
            <MicroProfitAudit trades={trades} />
            <TradeHistory trades={trades} />
          </TabsContent>
          <TabsContent value="logs"><OpportunityLogTable logs={oppLogs} /></TabsContent>

          <TabsContent value="settings">
            {config && <EngineSettings config={config} onSave={handleSave} isSaving={saving} />}
          </TabsContent>

          <TabsContent value="contract" className="space-y-4">
            <SignerCard config={config} onSignerChange={reload} />
            <CdpSetupWizard config={config} signer={signer} onSave={handleSave} addLog={addLog} />
            <ContractDeployer config={config} signer={signer} onSave={handleSave} addLog={addLog} />
            <BuilderPlusWizard />
          </TabsContent>
        </Tabs>

        <div className="space-y-2">
          <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Engine logs</h2><Button variant="ghost" size="sm" onClick={() => setLogs([])}>Clear</Button></div>
          <EventLog logs={logs} />
        </div>
      </main>
    </div>
  );
}