import React, { useMemo } from 'react';
import {
  AreaChart, Area, BarChart, Bar, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts';
import { TrendingUp, TrendingDown, Award, Fuel, Target, Percent } from 'lucide-react';

const CHART_COLORS = {
  emerald: '#10b981',
  red: '#ef4444',
  blue: '#3b82f6',
  amber: '#f59e0b',
  purple: '#a855f7',
  cyan: '#06b6d4',
};

export default function PerformanceCharts({ trades }) {
  const stats = useMemo(() => {
    const successful = trades.filter((t) => t.status === 'success');
    const failed = trades.filter((t) => t.status === 'failed' || t.status === 'reverted');
    const totalNet = successful.reduce((sum, t) => sum + (t.net_profit_usd || 0), 0);
    const totalGas = trades.reduce((sum, t) => sum + (t.gas_cost_usd || 0), 0);
    const totalProfit = successful.reduce((sum, t) => sum + (t.profit_usd || 0), 0);
    const successRate = trades.length > 0 ? (successful.length / trades.length) * 100 : 0;
    const bestTrade = successful.reduce((max, t) => Math.max(max, t.net_profit_usd || 0), 0);
    const avgProfit = successful.length > 0 ? totalNet / successful.length : 0;
    const roi = totalGas > 0 ? (totalNet / totalGas) * 100 : 0;

    return { successful, failed, totalNet, totalGas, totalProfit, successRate, bestTrade, avgProfit, roi };
  }, [trades]);

  // Cumulative profit over time
  const cumulativeData = useMemo(() => {
    const sorted = [...stats.successful].sort((a, b) => new Date(a.created_date) - new Date(b.created_date));
    let running = 0;
    return sorted.map((t) => {
      running += t.net_profit_usd || 0;
      return {
        date: new Date(t.created_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        cumulative: Number(running.toFixed(4)),
        profit: Number((t.net_profit_usd || 0).toFixed(4)),
      };
    });
  }, [stats.successful]);

  // Daily trade counts by status
  const dailyData = useMemo(() => {
    const byDay = {};
    for (const t of trades) {
      const day = new Date(t.created_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      if (!byDay[day]) byDay[day] = { date: day, success: 0, failed: 0, pending: 0 };
      if (t.status === 'success') byDay[day].success++;
      else if (t.status === 'failed' || t.status === 'reverted') byDay[day].failed++;
      else byDay[day].pending++;
    }
    return Object.values(byDay).slice(-30);
  }, [trades]);

  // Profit by chain
  const chainData = useMemo(() => {
    const byChain = {};
    for (const t of stats.successful) {
      const c = t.chain || 'unknown';
      if (!byChain[c]) byChain[c] = { chain: c, profit: 0, count: 0 };
      byChain[c].profit += t.net_profit_usd || 0;
      byChain[c].count++;
    }
    return Object.values(byChain).map((d) => ({
      ...d,
      profit: Number(d.profit.toFixed(4)),
    }));
  }, [stats.successful]);

  const cards = [
    { label: 'Total Net Profit', value: `$${stats.totalNet.toFixed(4)}`, icon: stats.totalNet >= 0 ? TrendingUp : TrendingDown, color: stats.totalNet >= 0 ? 'text-emerald-600' : 'text-red-600', bg: 'bg-emerald-500/10' },
    { label: 'Total Gas Spent', value: `$${stats.totalGas.toFixed(4)}`, icon: Fuel, color: 'text-amber-600', bg: 'bg-amber-500/10' },
    { label: 'Success Rate', value: `${stats.successRate.toFixed(1)}%`, icon: Target, color: 'text-blue-600', bg: 'bg-blue-500/10' },
    { label: 'ROI (profit/gas)', value: `${stats.roi.toFixed(1)}%`, icon: Percent, color: stats.roi >= 0 ? 'text-emerald-600' : 'text-red-600', bg: 'bg-purple-500/10' },
    { label: 'Best Trade', value: `$${stats.bestTrade.toFixed(4)}`, icon: Award, color: 'text-emerald-600', bg: 'bg-emerald-500/10' },
    { label: 'Avg Profit / Trade', value: `$${stats.avgProfit.toFixed(4)}`, icon: TrendingUp, color: 'text-cyan-600', bg: 'bg-cyan-500/10' },
  ];

  return (
    <div className="space-y-4">
      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="p-3 rounded-lg border bg-card space-y-1.5">
              <div className={`w-7 h-7 rounded-md ${card.bg} flex items-center justify-center`}>
                <Icon className={`w-3.5 h-3.5 ${card.color}`} />
              </div>
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{card.label}</div>
              <div className={`text-sm font-bold tabular-nums ${card.color}`}>{card.value}</div>
            </div>
          );
        })}
      </div>

      {/* Cumulative profit chart */}
      <div className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">Cumulative Net Profit</h3>
        {cumulativeData.length === 0 ? (
          <EmptyChart />
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={cumulativeData}>
              <defs>
                <linearGradient id="profitGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={CHART_COLORS.emerald} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={CHART_COLORS.emerald} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `$${v.toFixed(2)}`} />
              <Tooltip
                contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '0.5rem', fontSize: 12 }}
                formatter={(v) => [`$${Number(v).toFixed(4)}`, 'Cumulative']}
              />
              <Area type="monotone" dataKey="cumulative" stroke={CHART_COLORS.emerald} strokeWidth={2} fill="url(#profitGradient)" />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Daily trade counts */}
        <div className="p-4 rounded-lg border bg-card space-y-3">
          <h3 className="text-sm font-semibold">Daily Trade Activity</h3>
          {dailyData.length === 0 ? (
            <EmptyChart />
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={dailyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                <Tooltip
                  contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '0.5rem', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="success" stackId="a" fill={CHART_COLORS.emerald} name="Success" />
                <Bar dataKey="failed" stackId="a" fill={CHART_COLORS.red} name="Failed" />
                <Bar dataKey="pending" stackId="a" fill={CHART_COLORS.amber} name="Pending" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Profit by chain */}
        <div className="p-4 rounded-lg border bg-card space-y-3">
          <h3 className="text-sm font-semibold">Net Profit by Chain</h3>
          {chainData.length === 0 ? (
            <EmptyChart />
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={chainData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="chain" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `$${v.toFixed(2)}`} />
                <Tooltip
                  contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '0.5rem', fontSize: 12 }}
                  formatter={(v) => [`$${Number(v).toFixed(4)}`, 'Profit']}
                />
                <Bar dataKey="profit" fill={CHART_COLORS.cyan} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Per-trade profit line */}
      <div className="p-4 rounded-lg border bg-card space-y-3">
        <h3 className="text-sm font-semibold">Per-Trade Net Profit</h3>
        {cumulativeData.length === 0 ? (
          <EmptyChart />
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={cumulativeData}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `$${v.toFixed(2)}`} />
              <Tooltip
                contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '0.5rem', fontSize: 12 }}
                formatter={(v) => [`$${Number(v).toFixed(4)}`, 'Profit']}
              />
              <Line type="monotone" dataKey="profit" stroke={CHART_COLORS.purple} strokeWidth={2} dot={{ r: 2 }} />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

function EmptyChart() {
  return (
    <div className="flex items-center justify-center h-[200px] text-sm text-muted-foreground">
      No data yet — execute trades to see analytics
    </div>
  );
}