import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { TrendingUp, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PerformanceCharts from '@/components/arb/PerformanceCharts';
import SystemValidationPanel from '@/components/arb/SystemValidationPanel';

export default function PerformanceAnalyticsPage() {
  const [trades, setTrades] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadTrades = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await base44.entities.ArbitrageTrade.list('-created_date', 500);
      setTrades(rows);
    } catch {
      setTrades([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadTrades();
    const unsub = base44.entities.ArbitrageTrade.subscribe((event) => {
      if (event.type === 'create') {
        setTrades((prev) => [event.data, ...prev].slice(0, 500));
      } else if (event.type === 'update') {
        setTrades((prev) => prev.map((t) => (t.id === event.data.id ? event.data : t)));
      }
    });
    return unsub;
  }, [loadTrades]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-muted-foreground" />
          <h2 className="text-lg font-semibold">Performance Analytics</h2>
        </div>
        <Button variant="outline" size="sm" onClick={loadTrades} disabled={loading} className="gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" />
        </div>
      ) : (
        <>
          <PerformanceCharts trades={trades} />
          <SystemValidationPanel trades={trades} />
        </>
      )}
    </div>
  );
}