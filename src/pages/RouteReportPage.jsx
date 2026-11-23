import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RefreshCw, Route as RouteIcon, Layers, Sigma, Activity, Trophy, Copy } from 'lucide-react';
import { analyzeRouteSuccess, analyzePoolImbalances, analyzeLongTail, condensedStatArb, recommendRoutes } from '@/lib/routeReport';
import RouteSuccessTable from '@/components/arb/RouteSuccessTable';
import PoolImbalancePanel from '@/components/arb/PoolImbalancePanel';
import LongTailStrategy from '@/components/arb/LongTailStrategy';
import StatisticalArbitrage from '@/components/arb/StatisticalArbitrage';

const WINDOWS = [
  { hours: 6, label: '6h' },
  { hours: 24, label: '24h' },
  { hours: 48, label: '48h' },
  { hours: 168, label: '7d' },
];

export default function RouteReportPage() {
  const [trades, setTrades] = useState([]);
  const [opportunities, setOpportunities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [windowHours, setWindowHours] = useState(24);

  const loadData = useCallback(async () => {
    setLoading(true);
    const since = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
    try {
      const [tradeRes, oppRes] = await Promise.all([
        base44.entities.ArbitrageTrade.filter({ created_date: { $gte: since } }, { sort: '-created_date', limit: 500 }),
        base44.entities.OpportunityLog.filter({ created_date: { $gte: since } }, { sort: '-created_date', limit: 500 }),
      ]);
      setTrades(Array.isArray(tradeRes) ? tradeRes : tradeRes.items || []);
      setOpportunities(Array.isArray(oppRes) ? oppRes : oppRes.items || []);
    } catch {
      setTrades([]);
      setOpportunities([]);
    }
    setLoading(false);
  }, [windowHours]);

  useEffect(() => { loadData(); }, [loadData]);

  const routes = useMemo(() => analyzeRouteSuccess(trades), [trades]);
  const pools = useMemo(() => analyzePoolImbalances(opportunities), [opportunities]);
  const longTail = useMemo(() => analyzeLongTail(routes), [routes]);
  const statArb = useMemo(() => condensedStatArb(opportunities), [opportunities]);
  const recommendations = useMemo(() => recommendRoutes(routes, longTail, statArb), [routes, longTail, statArb]);

  const fourHopTrades = trades.filter((t) => t.hops === 4).length;
  const fourHopOpps = opportunities.filter((o) => o.hops === 4).length;
  const overallSuccess = routes.length > 0 ? routes.reduce((s, r) => s + r.successRate * r.total, 0) / Math.max(1, routes.reduce((s, r) => s + r.total, 0)) : 0;

  const summaryCards = [
    { label: '4-hop routes', value: routes.length, icon: RouteIcon, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
    { label: '4-hop trades', value: fourHopTrades, icon: Layers, color: 'text-blue-400', bg: 'bg-blue-500/10' },
    { label: '4-hop opps', value: fourHopOpps, icon: Activity, color: 'text-purple-400', bg: 'bg-purple-500/10' },
    { label: 'Success rate', value: `${(overallSuccess * 100).toFixed(0)}%`, icon: Trophy, color: overallSuccess >= 0.5 ? 'text-emerald-400' : 'text-amber-400', bg: 'bg-amber-500/10' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-semibold">Route Performance Report</h2>
          <p className="text-xs text-muted-foreground">4-hop route success rates, pool imbalances, long-tail & statistical arbitrage</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 p-1 rounded-lg border bg-card">
            {WINDOWS.map((w) => (
              <button
                key={w.hours}
                onClick={() => setWindowHours(w.hours)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${windowHours === w.hours ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'}`}
              >
                {w.label}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading} className="gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {summaryCards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="p-3 rounded-lg border bg-card space-y-1.5">
              <div className={`w-7 h-7 rounded-md ${c.bg} flex items-center justify-center`}>
                <Icon className={`w-3.5 h-3.5 ${c.color}`} />
              </div>
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{c.label}</div>
              <div className={`text-sm font-bold tabular-nums ${c.color}`}>{c.value}</div>
            </div>
          );
        })}
      </div>

      {recommendations.length > 0 && (
        <div className="p-4 rounded-lg border border-emerald-500/20 bg-emerald-500/5 space-y-2">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            Recommended for prioritization
          </h3>
          <div className="flex flex-wrap gap-2">
            {recommendations.slice(0, 5).map((r) => (
              <div key={r.route} className="flex items-center gap-2 px-3 py-1.5 rounded-md border bg-card/50">
                <span className="font-mono text-xs max-w-[140px] truncate" title={r.route}>{r.route}</span>
                <span className="text-[10px] uppercase text-muted-foreground">{r.chain}</span>
                <span className="text-xs font-semibold text-emerald-400">{r.combined.toFixed(3)}</span>
                <button
                  onClick={() => navigator.clipboard?.writeText(r.route).catch(() => {})}
                  className="text-muted-foreground hover:text-foreground"
                  title="Copy route"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Combined score = 40% consistency + 30% long-tail + 30% stat-arb. Copy routes and add to the token whitelist in Engine Configuration to prioritize them.</p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" />
        </div>
      ) : (
        <Tabs defaultValue="success" className="w-full">
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="success" className="text-xs">Route Success</TabsTrigger>
            <TabsTrigger value="imbalance" className="text-xs">Pool Imbalances</TabsTrigger>
            <TabsTrigger value="longtail" className="text-xs">Long Tail</TabsTrigger>
            <TabsTrigger value="starb" className="text-xs">Stat Arb</TabsTrigger>
          </TabsList>
          <TabsContent value="success"><div className="p-4 rounded-lg border bg-card"><RouteSuccessTable routes={routes} /></div></TabsContent>
          <TabsContent value="imbalance"><PoolImbalancePanel pools={pools} /></TabsContent>
          <TabsContent value="longtail"><LongTailStrategy longTail={longTail} windowHours={windowHours} /></TabsContent>
          <TabsContent value="starb"><StatisticalArbitrage statArb={statArb} /></TabsContent>
        </Tabs>
      )}
    </div>
  );
}