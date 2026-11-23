import React from 'react';
import { DollarSign, TrendingUp, TrendingDown, Activity } from 'lucide-react';

export default function ProfitTracker({ trades }) {
  const successTrades = (trades || []).filter(t => t.status === 'success');
  const totalProfit = successTrades.reduce((sum, t) => sum + (t.net_profit_usd || 0), 0);
  const totalGas = successTrades.reduce((sum, t) => sum + (t.gas_cost_usd || 0), 0);
  const totalTrades = trades?.length || 0;
  const successRate = totalTrades > 0 ? (successTrades.length / totalTrades * 100) : 0;

  const stats = [
    {
      label: 'Total Net Profit',
      value: `$${totalProfit.toFixed(4)}`,
      icon: DollarSign,
      color: totalProfit >= 0 ? 'text-emerald-600' : 'text-red-600',
      bgColor: totalProfit >= 0 ? 'bg-emerald-50' : 'bg-red-50'
    },
    {
      label: 'Total Gas Spent',
      value: `$${totalGas.toFixed(4)}`,
      icon: TrendingDown,
      color: 'text-amber-600',
      bgColor: 'bg-amber-50'
    },
    {
      label: 'Success Rate',
      value: `${successRate.toFixed(0)}%`,
      icon: Activity,
      color: 'text-blue-600',
      bgColor: 'bg-blue-50'
    },
    {
      label: 'Trades Executed',
      value: totalTrades.toString(),
      icon: TrendingUp,
      color: 'text-purple-600',
      bgColor: 'bg-purple-50'
    }
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {stats.map((stat) => (
        <div key={stat.label} className="p-4 rounded-lg border bg-card">
          <div className="flex items-center gap-2 mb-2">
            <div className={`p-1.5 rounded-md ${stat.bgColor}`}>
              <stat.icon className={`w-3.5 h-3.5 ${stat.color}`} />
            </div>
            <span className="text-xs text-muted-foreground">{stat.label}</span>
          </div>
          <div className={`text-lg font-bold tabular-nums ${stat.color}`}>
            {stat.value}
          </div>
        </div>
      ))}
    </div>
  );
}