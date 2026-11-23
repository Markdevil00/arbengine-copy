import React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { BarChart3, History, Inbox, Settings, FileCode, TrendingUp, FlaskConical, Rocket, Network } from 'lucide-react';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: BarChart3, end: true },
  { to: '/trade-history', label: 'Trade History', icon: History },
  { to: '/opportunity-log', label: 'Opportunity Log', icon: Inbox },
  { to: '/engine-configuration', label: 'Configuration', icon: Settings },
  { to: '/contract-management', label: 'Contracts', icon: FileCode },
  { to: '/executor-management', label: 'Executor Mgmt', icon: Rocket },
  { to: '/performance-analytics', label: 'Analytics', icon: TrendingUp },
  { to: '/backtest', label: 'Backtest', icon: FlaskConical },
  { to: '/route-report', label: 'Route Report', icon: Network },
];

export default function ArbLayout() {
  return (
    <div className="min-h-screen bg-background overflow-x-hidden">
      <header className="border-b bg-card/50 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3">
          <div className="flex items-center gap-3 mb-2.5">
            <div className="w-8 h-8 bg-gradient-to-br from-emerald-500 to-cyan-500 rounded-lg flex items-center justify-center flex-shrink-0">
              <BarChart3 className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">DEX Route Optimizer</h1>
              <p className="text-[10px] text-muted-foreground">Multi-chain arbitrage engine</p>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-0.5 scrollbar-none">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                    }`
                  }
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <Outlet />
      </main>
    </div>
  );
}