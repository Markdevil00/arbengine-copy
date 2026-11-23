import React, { useState, useEffect, useCallback } from 'react';
import { Network, RefreshCw, TrendingUp, Filter, GitBranch } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import RouterVisualization from '@/components/arb/RouterVisualization';
import OpportunityLogTable from '@/components/arb/OpportunityLogTable';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { scanChain } from '@/lib/scanner';
import { useConfig } from '@/hooks/useConfig';
import { audit } from '@/lib/auditLog';

export default function RouterDashboard() {
  const { config, loading } = useConfig();
  const [results, setResults] = useState({});
  const [opportunities, setOpportunities] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [oppLogs, setOppLogs] = useState([]);
  const [filterChain, setFilterChain] = useState('all');

  const loadHistory = useCallback(async () => {
    try {
      const l = await base44.entities.OpportunityLog.list('-created_date', 100);
      setOppLogs(l);
      const opps = l.filter(x => x.viable).slice(0, 20);
      setOpportunities(opps.map(x => ({
        chain: x.chain,
        tokenPath: (x.token_path || '').split(' → ').filter(Boolean),
        netUsd: x.net_estimated_profit_usd || 0,
      })));
    } catch {}
  }, []);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  const runScan = useCallback(async () => {
    if (!config || scanning) return;
    setScanning(true);
    audit('scan_cycle', { message: 'Router dashboard manual scan', result: 'info' });
    const chains = (config.chains_enabled || []).filter(c => filterChain === 'all' || c === filterChain);
    const res = await Promise.all(chains.map(c => scanChain(c, config, () => {})));
    const byChain = {};
    for (const r of res) byChain[r.chain] = r;
    setResults(byChain);
    setScanning(false);
  }, [config, scanning, filterChain]);

  const allCandidates = Object.values(results).flatMap(r => r.candidates || []);
  const profitable = allCandidates.filter(c => c.netUsd > 0);

  if (loading) {
    return <div className="flex items-center justify-center h-screen"><div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" /></div>;
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card/50 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-gradient-to-br from-emerald-500 to-cyan-500 rounded-lg flex items-center justify-center">
              <Network className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Route Graph</h1>
              <p className="text-[10px] text-muted-foreground">Live multi-hop arbitrage pathways</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select value={filterChain} onChange={e => setFilterChain(e.target.value)} className="text-xs px-2 py-1 rounded-md border bg-card">
              <option value="all">All chains</option>
              {(config?.chains_enabled || []).map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <Button variant="outline" size="sm" onClick={runScan} disabled={scanning || !config} className="gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} /> {scanning ? 'Scanning…' : 'Scan'}
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-lg border bg-card">
            <div className="text-[10px] text-muted-foreground">Total routes</div>
            <div className="text-xl font-bold">{allCandidates.length}</div>
          </div>
          <div className="p-3 rounded-lg border bg-card">
            <div className="text-[10px] text-muted-foreground text-emerald-500">Profitable</div>
            <div className="text-xl font-bold text-emerald-500">{profitable.length}</div>
          </div>
          <div className="p-3 rounded-lg border bg-card">
            <div className="text-[10px] text-muted-foreground">Best profit</div>
            <div className={`text-xl font-bold ${profitable[0]?.netUsd > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
              ${profitable[0] ? profitable[0].netUsd.toFixed(4) : '0.00'}
            </div>
          </div>
          <div className="p-3 rounded-lg border bg-card">
            <div className="text-[10px] text-muted-foreground">Live pools</div>
            <div className="text-xl font-bold">{Object.values(results).reduce((s, r) => s + (r.livePools || 0), 0)}</div>
          </div>
        </div>

        <Tabs defaultValue="graph" className="space-y-4">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="graph" className="gap-1.5"><Network className="w-3.5 h-3.5" /><span className="hidden sm:inline">Route Graph</span></TabsTrigger>
            <TabsTrigger value="history" className="gap-1.5"><TrendingUp className="w-3.5 h-3.5" /><span className="hidden sm:inline">Opportunity History</span></TabsTrigger>
          </TabsList>
          <TabsContent value="graph" className="space-y-4">
            <RouterVisualization results={results} opportunities={opportunities} />
          </TabsContent>
          <TabsContent value="history">
            <OpportunityLogTable logs={oppLogs} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}