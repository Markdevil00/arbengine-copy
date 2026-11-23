import React, { useState, useMemo } from 'react';
import { Filter, ArrowDownWideNarrow, Check, X, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from '@/components/ui/select';
import moment from 'moment';
import { base44 } from '@/api/base44Client';

const CHAIN_COLORS = {
  base: 'bg-blue-100 text-blue-700 border-blue-200',
  arbitrum: 'bg-sky-100 text-sky-700 border-sky-200',
  polygon: 'bg-purple-100 text-purple-700 border-purple-200'
};

export default function OpportunityLogTable({ logs, onRefresh, isLoading }) {
  const [hideNonViable, setHideNonViable] = useState(true);
  const [chainFilter, setChainFilter] = useState('all');
  const [sortBy, setSortBy] = useState('profit_desc');

  const processed = useMemo(() => {
    let rows = [...(logs || [])];
    if (hideNonViable) rows = rows.filter(l => l.viable);
    if (chainFilter !== 'all') rows = rows.filter(l => l.chain === chainFilter);
    rows.sort((a, b) => {
      if (sortBy === 'profit_desc') return (b.net_estimated_profit_usd || 0) - (a.net_estimated_profit_usd || 0);
      if (sortBy === 'profit_asc') return (a.net_estimated_profit_usd || 0) - (b.net_estimated_profit_usd || 0);
      if (sortBy === 'recent') return new Date(b.created_date) - new Date(a.created_date);
      if (sortBy === 'hops_asc') return (a.hops || 0) - (b.hops || 0);
      return 0;
    });
    return rows;
  }, [logs, hideNonViable, chainFilter, sortBy]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 p-3 rounded-lg border bg-card">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-muted-foreground" />
          <span className="text-sm font-medium">Filters</span>
        </div>

        <div className="flex items-center gap-2">
          <Switch checked={hideNonViable} onCheckedChange={setHideNonViable} id="viable" />
          <Label htmlFor="viable" className="text-sm cursor-pointer">Viable only</Label>
        </div>

        <div className="flex items-center gap-2">
          <Label className="text-sm text-muted-foreground">Chain</Label>
          <Select value={chainFilter} onValueChange={setChainFilter}>
            <SelectTrigger className="w-28 h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="base">Base</SelectItem>
              <SelectItem value="arbitrum">Arbitrum</SelectItem>
              <SelectItem value="polygon">Polygon</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <ArrowDownWideNarrow className="w-4 h-4 text-muted-foreground" />
          <Select value={sortBy} onValueChange={setSortBy}>
            <SelectTrigger className="w-44 h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="profit_desc">Highest profit</SelectItem>
              <SelectItem value="profit_asc">Lowest profit</SelectItem>
              <SelectItem value="recent">Most recent</SelectItem>
              <SelectItem value="hops_asc">Fewest hops</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="ml-auto flex items-center gap-3">
          <Badge variant="secondary" className="text-xs">{processed.length} shown</Badge>
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={isLoading} className="gap-1.5">
            Refresh
          </Button>
        </div>
      </div>

      {processed.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <Inbox className="w-8 h-8 mx-auto mb-3 opacity-40" />
          <p className="text-sm">No opportunity log entries match the current filters</p>
        </div>
      ) : (
        <div className="space-y-2">
          {processed.map((log) => (
            <div key={log.id} className="flex items-center gap-3 p-3 rounded-lg border bg-card">
              <div className="flex-shrink-0">
                {log.viable
                  ? <Check className="w-4 h-4 text-emerald-500" />
                  : <X className="w-4 h-4 text-red-400" />}
              </div>

              <Badge variant="outline" className={`text-[10px] flex-shrink-0 ${CHAIN_COLORS[log.chain] || ''}`}>
                {log.chain}
              </Badge>

              <div className="flex-1 min-w-0">
                <div className="text-xs font-mono truncate">{log.route || log.token_path}</div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-[10px] text-muted-foreground">{log.hops} hops</span>
                  {log.executed && <Badge variant="outline" className="text-[9px] h-4">executed</Badge>}
                  <span className="text-[10px] text-muted-foreground">{moment(log.created_date).fromNow()}</span>
                </div>
              </div>

              <div className="flex-shrink-0 text-right">
                <div className={`text-sm font-semibold tabular-nums ${log.net_estimated_profit_usd >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  ${log.net_estimated_profit_usd?.toFixed(4) ?? '—'}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  gross ${log.estimated_profit_usd?.toFixed(4) ?? '—'}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}