import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { TrendingUp, RefreshCw, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CHAIN_COLORS } from '@/lib/chainStyles';
import { getExplorerTxUrl } from '@/lib/chainConfig';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts';

export default function LiveProfitChart({ candidates }) {
  const [trades, setTrades] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const result = await base44.entities.ArbitrageTrade.filter({ status: 'success' }, { sort: '-created_date', limit: 50 });
      setTrades(result.items || result);
    } catch { /* retain last successful data */ }
    finally { setRefreshing(false); }
  }, []);
  useEffect(() => {
    load();
    const unsub = base44.entities.ArbitrageTrade.subscribe(event => {
      if (event.type === 'update' && event.data.status === 'success') {
        setTrades(prev => [event.data, ...prev.filter(t => t.id !== event.data.id)].slice(0, 50));
      }
    });
    return unsub;
  }, [load]);

  const totalProfit = trades.reduce((sum, trade) => sum + (trade.net_profit_usd || 0), 0);
  const totalGas = trades.reduce((sum, trade) => sum + (trade.gas_cost_usd || 0), 0);
  const liveUnrealized = (candidates || []).reduce((sum, c) => sum + Math.max(0, c.netUsd), 0);
  const sorted = [...trades].sort((a, b) => new Date(a.created_date) - new Date(b.created_date));
  let cumulative = 0;
  const data = sorted.map(trade => {
    cumulative += trade.net_profit_usd || 0;
    return { time: new Date(trade.created_date).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }), cumulative };
  });

  return <details className="rounded-lg border bg-card p-3">
    <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
      <TrendingUp className="h-4 w-4" /> Profit analytics
      <Badge variant="outline" className="text-[10px]">{trades.length} settled</Badge>
      <span className="ml-auto font-mono text-xs text-emerald-600">${totalProfit.toFixed(4)} net</span>
      <ChevronDown className="h-3.5 w-3.5" />
    </summary>
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span>Gas paid: ${totalGas.toFixed(4)}</span><span>Current scan estimate: ${liveUnrealized.toFixed(4)}</span>
        <Button variant="ghost" size="sm" onClick={load} disabled={refreshing} className="ml-auto h-7"><RefreshCw className={`mr-1 h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />Refresh</Button>
      </div>
      {data.length > 1 && <ResponsiveContainer width="100%" height={120}>
        <AreaChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="time" hide /><YAxis width={48} tick={{ fontSize: 9 }} />
          <Tooltip formatter={v => [`$${Number(v).toFixed(4)}`, 'Cumulative net']} /><ReferenceLine y={0} />
          <Area dataKey="cumulative" type="monotone" stroke="#10b981" fill="#10b981" fillOpacity={0.12} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>}
      <div className="space-y-1">{trades.slice(0, 5).map(t => <div key={t.id} className="flex items-center gap-2 text-[10px]">
        <Badge variant="outline" className={CHAIN_COLORS[t.chain] || ''}>{t.chain}</Badge><span className="flex-1 truncate font-mono">{t.route}</span>
        <span className="font-mono">${(t.net_profit_usd || 0).toFixed(4)}</span>
        {t.tx_hash && <a href={getExplorerTxUrl(t.chain, t.tx_hash)} target="_blank" rel="noreferrer" className="text-primary">tx</a>}
      </div>)}</div>
    </div>
  </details>;
}
