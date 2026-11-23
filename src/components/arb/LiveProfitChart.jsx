import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { TrendingUp, RefreshCw, DollarSign } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { getExplorerTxUrl } from '@/lib/chainConfig';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine,
} from 'recharts';

const REFRESH_MS = 15000;

export default function LiveProfitChart({ candidates }) {
  const [trades, setTrades] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(0);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const t = await base44.entities.ArbitrageTrade.filter(
        { status: 'success' },
        { sort: '-created_date', limit: 50 }
      );
      setTrades(t.items || t);
    } catch {}
    setRefreshing(false);
    setLastRefresh(Date.now());
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    const u = base44.entities.ArbitrageTrade.subscribe(e => {
      if (e.type === 'update' && e.data.status === 'success') {
        setTrades(prev => [e.data, ...prev.filter(t => t.id !== e.data.id)].slice(0, 50));
      }
    });
    return () => { clearInterval(id); u(); };
  }, [load]);

  const totalProfit = trades.reduce((s, t) => s + (t.net_profit_usd || 0), 0);
  const totalGas = trades.reduce((s, t) => s + (t.gas_cost_usd || 0), 0);
  const successCount = trades.length;

  // Cumulative profit over time for the chart.
  const sorted = [...trades].sort((a, b) => new Date(a.created_date) - new Date(b.created_date));
  let cum = 0;
  const chartData = sorted.map((t, i) => {
    cum += t.net_profit_usd || 0;
    return {
      idx: i + 1,
      time: new Date(t.created_date).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      cumulative: cum,
      net: t.net_profit_usd || 0,
      chain: t.chain,
    };
  });

  // Live unrealized profit from current scan candidates (sub-threshold + executable).
  const liveUnrealized = (candidates || []).reduce((s, c) => s + Math.max(0, c.netUsd), 0);

  return (
    <div className="p-4 rounded-lg border bg-card space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <TrendingUp className="w-4 h-4" /> Live profit
          <Badge variant="outline" className="text-[10px] gap-1">
            <span className={`w-1.5 h-1.5 rounded-full ${refreshing ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
            auto {REFRESH_MS / 1000}s
          </Badge>
        </h3>
        <Button variant="ghost" size="sm" onClick={load} disabled={refreshing} className="gap-1.5">
          <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Metric label="Realized profit" value={`$${totalProfit.toFixed(4)}`} accent="text-emerald-500" />
        <Metric label="Gas spent" value={`$${totalGas.toFixed(4)}`} accent="text-amber-500" />
        <Metric label="Successful trades" value={successCount} />
        <Metric label="Live unrealized" value={`$${liveUnrealized.toFixed(4)}`} accent="text-cyan-500" />
      </div>

      {chartData.length > 1 ? (
        <ResponsiveContainer width="100%" height={180}>
          <AreaChart data={chartData} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(160 70% 45%)" stopOpacity={0.4} />
                <stop offset="95%" stopColor="hsl(160 70% 45%)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(220 15% 14%)" />
            <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'hsl(215 15% 55%)' }} interval="preserveStartEnd" />
            <YAxis tick={{ fontSize: 10, fill: 'hsl(215 15% 55%)' }} tickFormatter={v => `$${Number(v).toFixed(2)}`} width={50} />
            <Tooltip
              contentStyle={{ background: 'hsl(220 18% 7%)', border: '1px solid hsl(220 15% 14%)', borderRadius: 8, fontSize: 11 }}
              labelStyle={{ color: 'hsl(215 15% 55%)' }}
              formatter={(v, n) => [`$${Number(v).toFixed(4)}`, n === 'cumulative' ? 'Cumulative' : 'Net']}
            />
            <ReferenceLine y={0} stroke="hsl(220 15% 20%)" />
            <Area type="monotone" dataKey="cumulative" stroke="hsl(160 70% 45%)" strokeWidth={2} fill="url(#profitGrad)" />
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <div className="h-[180px] flex items-center justify-center text-center">
          <div className="space-y-1">
            <DollarSign className="w-8 h-8 text-muted-foreground/30 mx-auto" />
            <p className="text-xs text-muted-foreground">No confirmed trades yet — profit appears here after execution.</p>
          </div>
        </div>
      )}

      {trades.length > 0 && (
        <div className="space-y-1 max-h-32 overflow-y-auto">
          {trades.slice(0, 5).map(t => (
            <div key={t.id} className="flex items-center gap-2 text-[10px] p-1.5 rounded-md bg-muted/30">
              <Badge variant="outline" className={`text-[9px] ${CHAIN_COLORS[t.chain] || ''}`}>{t.chain}</Badge>
              <span className="font-mono text-muted-foreground truncate flex-1">{t.route?.slice(0, 40)}</span>
              <span className={`font-mono ${(t.net_profit_usd || 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {(t.net_profit_usd || 0) >= 0 ? '+' : ''}${(t.net_profit_usd || 0).toFixed(4)}
              </span>
              {t.tx_hash && (
                <a href={getExplorerTxUrl(t.chain, t.tx_hash)} target="_blank" rel="noreferrer" className="text-cyan-500 hover:underline">
                  tx
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, accent }) {
  return (
    <div className="p-2 rounded-md bg-muted/30">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className={`text-sm font-semibold font-mono ${accent || ''}`}>{value}</div>
    </div>
  );
}