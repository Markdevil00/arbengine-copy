import React from 'react';
import { ExternalLink, CheckCircle, XCircle, Clock, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { getExplorerTxUrl, getExplorerBlockUrl } from '@/lib/chainConfig';
import moment from 'moment';

const STATUS_CONFIG = {
  pending: { icon: Clock, color: 'text-amber-500', bg: 'bg-amber-50 border-amber-200' },
  executing: { icon: Clock, color: 'text-blue-500', bg: 'bg-blue-50 border-blue-200' },
  success: { icon: CheckCircle, color: 'text-emerald-500', bg: 'bg-emerald-50 border-emerald-200' },
  failed: { icon: XCircle, color: 'text-red-500', bg: 'bg-red-50 border-red-200' },
  reverted: { icon: AlertTriangle, color: 'text-orange-500', bg: 'bg-orange-50 border-orange-200' }
};

export default function TradeHistory({ trades }) {
  if (!trades || trades.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <p className="text-sm">No trades executed yet</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {trades.map((trade) => {
        const statusConf = STATUS_CONFIG[trade.status] || STATUS_CONFIG.pending;
        const StatusIcon = statusConf.icon;

        return (
          <div key={trade.id} className="p-3 rounded-lg border bg-card space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <StatusIcon className={`w-4 h-4 ${statusConf.color}`} />
                <Badge variant="outline" className={`text-[10px] ${statusConf.bg}`}>
                  {trade.status}
                </Badge>
                <Badge variant="outline" className="text-[10px] capitalize">{trade.chain}</Badge>
                <span className="text-xs text-muted-foreground">{trade.hops} hops</span>
              </div>
              <span className="text-xs text-muted-foreground">
                {moment(trade.created_date).fromNow()}
              </span>
            </div>

            <div className="text-xs font-mono text-muted-foreground truncate">
              {trade.route}
            </div>

            <div className="flex items-center justify-between">
              <div className="flex gap-4">
                {trade.net_profit_usd !== undefined && trade.net_profit_usd !== null && (
                  <div className="text-sm">
                    <span className="text-muted-foreground text-xs">Net: </span>
                    <span className={`font-semibold tabular-nums ${trade.net_profit_usd >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                      ${trade.net_profit_usd?.toFixed(4)}
                    </span>
                  </div>
                )}
                {trade.gas_cost_usd !== undefined && trade.gas_cost_usd !== null && (
                  <div className="text-sm">
                    <span className="text-muted-foreground text-xs">Gas: </span>
                    <span className="font-mono tabular-nums">${trade.gas_cost_usd?.toFixed(4)}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                {trade.tx_hash && (
                  <a
                    href={getExplorerTxUrl(trade.chain, trade.tx_hash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 hover:underline"
                  >
                    <ExternalLink className="w-3 h-3" />
                    View on Explorer
                  </a>
                )}
                {trade.block_number && (
                  <a
                    href={getExplorerBlockUrl(trade.chain, trade.block_number)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Block #{trade.block_number}
                  </a>
                )}
              </div>
            </div>

            {trade.error_message && (
              <div className="text-xs text-red-600 bg-red-50 p-2 rounded">
                {trade.error_message}
              </div>
            )}

            {trade.dexes_used && (
              <div className="text-[10px] text-muted-foreground">
                DEXes: {trade.dexes_used}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}