import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import OpportunityLogTable from '@/components/arb/OpportunityLogTable';

export default function OpportunityLogPage() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await base44.entities.OpportunityLog.list('-created_date', 500);
      setLogs(rows);
    } catch {
      setLogs([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadLogs();
    const unsub = base44.entities.OpportunityLog.subscribe((event) => {
      if (event.type === 'create') {
        setLogs((prev) => [event.data, ...prev].slice(0, 500));
      } else if (event.type === 'update') {
        setLogs((prev) => prev.map((l) => (l.id === event.data.id ? event.data : l)));
      }
    });
    return unsub;
  }, [loadLogs]);

  const viableCount = logs.filter((l) => l.viable).length;
  const executedCount = logs.filter((l) => l.executed).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Inbox className="w-5 h-5 text-muted-foreground" />
          <h2 className="text-lg font-semibold">Opportunity Log</h2>
          <Badge variant="secondary" className="text-xs">{logs.length} total</Badge>
          <Badge className="text-xs bg-emerald-100 text-emerald-700 border-emerald-200">{viableCount} viable</Badge>
          {executedCount > 0 && (
            <Badge className="text-xs bg-blue-100 text-blue-700 border-blue-200">{executedCount} executed</Badge>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={loadLogs} disabled={loading} className="gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <OpportunityLogTable logs={logs} onRefresh={loadLogs} isLoading={loading} />
    </div>
  );
}