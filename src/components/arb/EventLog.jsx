import React, { useRef, useEffect } from 'react';
import { ScrollArea } from '@/components/ui/scroll-area';

const LOG_COLORS = {
  info: 'text-blue-400',
  success: 'text-emerald-400',
  warning: 'text-amber-400',
  error: 'text-red-400',
  scan: 'text-purple-400',
  execute: 'text-cyan-400'
};

export default function EventLog({ logs }) {
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs?.length]);

  return (
    <ScrollArea className="h-64 rounded-lg border bg-zinc-950 p-3">
      <div className="font-mono text-xs space-y-0.5">
        {(!logs || logs.length === 0) && (
          <div className="text-zinc-600">Waiting for engine events...</div>
        )}
        {(logs || []).map((log, i) => (
          <div key={i} className="flex gap-2">
            <span className="text-zinc-600 flex-shrink-0 tabular-nums">{log.time}</span>
            <span className={`flex-shrink-0 ${LOG_COLORS[log.type] || 'text-zinc-400'}`}>
              [{log.type}]
            </span>
            <span className="text-zinc-300 break-all">{log.message}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </ScrollArea>
  );
}