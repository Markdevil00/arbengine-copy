import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { History, RefreshCw, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getExplorerTxUrl } from '@/lib/chainConfig';
import moment from 'moment';
import MicroProfitAudit from '@/components/arb/MicroProfitAudit';

const STATUS_STYLES = {
  pending: 'bg-amber-100 text-amber-700 border-amber-200',
  executing: 'bg-blue-100 text-blue-700 border-blue-200',
  success: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  failed: 'bg-red-100 text-red-700 border-red-200',
  reverted: 'bg-orange-100 text-orange-700 border-orange-200',
};

const CHAIN_STYLES = {
  base: 'bg-blue-100 text-blue-700 border-blue-200',
  arbitrum: 'bg-sky-100 text-sky-700 border-sky-200',
  polygon: 'bg-purple-100 text-purple-700 border-purple-200',
};

export default function TradeHistoryPage() {
  const [trades, setTrades] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [chainFilter, setChainFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadTrades = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await base44.entities.ArbitrageTrade.list('-created_date', 200);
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
        setTrades((prev) => [event.data, ...prev].slice(0, 200));
      } else if (event.type === 'update') {
        setTrades((prev) => prev.map((t) => (t.id === event.data.id ? event.data : t)));
      }
    });
    return unsub;
  }, [loadTrades]);

  const filtered = trades.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (chainFilter !== 'all' && t.chain !== chainFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      const hay = `${t.route || ''} ${t.tx_hash || ''} ${t.input_token || ''} ${t.dexes_used || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-muted-foreground" />
          <h2 className="text-lg font-semibold">Trade History</h2>
          <Badge variant="secondary" className="text-xs">{filtered.length}</Badge>
        </div>
        <Button variant="outline" size="sm" onClick={loadTrades} disabled={loading} className="gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <MicroProfitAudit trades={trades} />

      <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg border bg-card">
        <Input
          placeholder="Search route, token, tx hash…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs h-8 text-sm"
        />
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-32 h-8 text-sm"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="success">Success</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="reverted">Reverted</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="executing">Executing</SelectItem>
          </SelectContent>
        </Select>
        <Select value={chainFilter} onValueChange={setChainFilter}>
          <SelectTrigger className="w-32 h-8 text-sm"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All chains</SelectItem>
            <SelectItem value="base">Base</SelectItem>
            <SelectItem value="arbitrum">Arbitrum</SelectItem>
            <SelectItem value="polygon">Polygon</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <History className="w-8 h-8 mx-auto mb-3 opacity-40" />
          <p className="text-sm">No trades match the current filters</p>
        </div>
      ) : (
        <div className="rounded-lg border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Date</TableHead>
                <TableHead className="text-xs">Chain</TableHead>
                <TableHead className="text-xs">Status</TableHead>
                <TableHead className="text-xs">Input</TableHead>
                <TableHead className="text-xs">Route</TableHead>
                <TableHead className="text-xs text-right">Profit</TableHead>
                <TableHead className="text-xs text-right">Gas</TableHead>
                <TableHead className="text-xs text-right">Net</TableHead>
                <TableHead className="text-xs">Tx</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((trade) => (
                <TableRow key={trade.id}>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {moment(trade.created_date).format('MMM D, HH:mm')}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`text-[10px] capitalize ${CHAIN_STYLES[trade.chain] || ''}`}>
                      {trade.chain}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`text-[10px] ${STATUS_STYLES[trade.status] || ''}`}>
                      {trade.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    <div className="font-medium">{trade.input_token || '—'}</div>
                    <div className="text-muted-foreground font-mono text-[10px]">
                      {trade.input_amount ? Number(trade.input_amount).toLocaleString() : ''}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs font-mono max-w-[200px] truncate" title={trade.route}>
                    {trade.route || '—'}
                    {trade.hops && <span className="text-muted-foreground ml-1">({trade.hops}h)</span>}
                  </TableCell>
                  <TableCell className="text-xs text-right tabular-nums font-medium text-emerald-600">
                    {trade.profit_usd != null ? `$${trade.profit_usd.toFixed(4)}` : '—'}
                  </TableCell>
                  <TableCell className="text-xs text-right tabular-nums text-muted-foreground">
                    {trade.gas_cost_usd != null ? `$${trade.gas_cost_usd.toFixed(4)}` : '—'}
                  </TableCell>
                  <TableCell className={`text-xs text-right tabular-nums font-semibold ${trade.net_profit_usd >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {trade.net_profit_usd != null ? `$${trade.net_profit_usd.toFixed(4)}` : '—'}
                  </TableCell>
                  <TableCell>
                    {trade.tx_hash ? (
                      <a
                        href={getExplorerTxUrl(trade.chain, trade.tx_hash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
                      >
                        View <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}